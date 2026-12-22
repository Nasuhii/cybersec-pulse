const {
  Plugin,
  ItemView,
  PluginSettingTab,
  Setting,
  Notice,
  Modal,
  requestUrl,
  normalizePath,
  setIcon,
  sanitizeHTMLToDom
} = require('obsidian');

const VIEW_TYPE_CYBERSEC = 'cybersec-pulse-view';
const MAX_PDF_BYTES = 50 * 1024 * 1024; // 50 MB PDF safety cap
const MAX_FEED_TEXT_BYTES = 4 * 1024 * 1024; // 4 MB RSS/Atom XML safety cap
const MAX_HTML_TEXT_BYTES = 2 * 1024 * 1024; // 2 MB article HTML safety cap
const MAX_EPSS_CACHE_ENTRIES = 2000;
const EPSS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

function sanitizeHexColor(val, fallback) {
  const s = String(val || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : fallback;
}

function isPrivateOrLocalHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '::1' ||
    h === '::' ||
    h === '0.0.0.0' ||
    h.startsWith('::ffff:') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return true;
  return false;
}

function sanitizeExternalUrl(raw, options = {}) {
  const { requireHttps = false, allowPrivate = false } = options;
  if (!raw || typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw.trim());
    const allowedProtocols = requireHttps ? ['https:'] : ['https:', 'http:'];
    if (!allowedProtocols.includes(parsed.protocol)) return '';
    if (!allowPrivate && isPrivateOrLocalHost(parsed.hostname)) return '';
    return parsed.href;
  } catch (e) {
    return '';
  }
}

function openSafeExternalUrl(raw) {
  const safe = sanitizeExternalUrl(raw);
  if (!safe) {
    new Notice('CyberSec Pulse: Blocked unsafe or invalid external URL.');
    return false;
  }
  window.open(safe, '_blank', 'noopener,noreferrer');
  return true;
}

function sanitizeSafeFilename(raw, maxLen = 70, fallback = 'Untitled') {
  const cleaned = String(raw || '')
    .replace(/[\x00-\x1f\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, maxLen)
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
  return cleaned;
}

function getArticleNotePath(plugin, article) {
  const safeTitle = sanitizeSafeFilename(article?.title, 70, 'Untitled');
  const folderPath = normalizePath(plugin.settings.saveFolder || 'CyberSec Pulse/Intel');
  return normalizePath(`${folderPath}/${safeTitle}.md`);
}

function yamlQuote(val) {
  return JSON.stringify(String(val ?? '').replace(/[\r\n]+/g, ' ').trim());
}

function formatSafeMarkdownLink(label, rawUrl, escapePipes = false) {
  let cleanLabel = String(label || 'Link')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\[\]]/g, '')
    .trim();
  if (escapePipes) cleanLabel = cleanLabel.replace(/\|/g, '\\|');
  const safeUrl = sanitizeExternalUrl(rawUrl);
  if (!safeUrl) return cleanLabel;
  const escapedUrl = safeUrl.replace(/\)/g, '%29');
  return `[${cleanLabel}](${escapedUrl})`;
}

function sanitizeScrapedArticleDom(articleNode, baseUrl) {
  if (!articleNode) return;
  articleNode
    .querySelectorAll(
      'script, style, iframe, frame, frameset, object, embed, applet, form, input, button, textarea, select, meta, link, base, svg, math, audio, video, source, picture, nav, header, footer, noscript, .advertisement, .sidebar'
    )
    .forEach(el => el.remove());

  articleNode.querySelectorAll('a').forEach(a => {
    const rawHref = a.getAttribute('href') || '';
    let resolved = '';
    try {
      resolved = rawHref ? new URL(rawHref, baseUrl || undefined).href : '';
    } catch (e) {
      resolved = '';
    }
    const safeHref = sanitizeExternalUrl(resolved);
    if (safeHref) {
      a.setAttribute('href', safeHref);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    } else {
      a.removeAttribute('href');
    }
  });

  articleNode.querySelectorAll('img').forEach(img => {
    img.removeAttribute('srcset');
    const rawSrc = img.getAttribute('src') || '';
    let resolved = '';
    try {
      resolved = rawSrc ? new URL(rawSrc, baseUrl || undefined).href : '';
    } catch (e) {
      resolved = '';
    }
    const safeImg = sanitizeExternalUrl(resolved, { requireHttps: true });
    if (safeImg) {
      img.setAttribute('src', safeImg);
      img.setAttribute('referrerpolicy', 'no-referrer');
      img.setAttribute('loading', 'lazy');
    } else {
      img.remove();
    }
  });
}

async function ensureFolderExists(app, folderPath) {
  const normalized = normalizePath(folderPath || '');
  if (!normalized) return;
  const parts = normalized.split('/').filter(Boolean);
  let current = '';
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(current)) {
      try {
        await app.vault.createFolder(current);
      } catch (err) {
        // Ignore race when another concurrent operation created the folder first
        if (!app.vault.getAbstractFileByPath(current)) {
          throw err;
        }
      }
    }
  }
}

const DEFAULT_SETTINGS = {
  saveFolder: 'CyberSec Pulse/Intel',
  papersFolder: 'CyberSec Pulse/Papers',
  dailyNotesFolder: 'Daily Notes',
  briefingFolder: 'CyberSec Pulse/Briefings',
  themeMode: 'obsidian',
  accentPreset: 'obsidian',
  customSignalColor: '#ef4444',
  customWatchColor: '#60a5fa',
  customOkColor: '#34d399',
  autoCheckDailyNote: true,
  enableEpssEnrichment: true,
  enableMitreMapping: true,
  enableIocExtraction: true,
  clusterByCVE: true,
  watchlistKeywords: 'Ivanti, Fortinet, LLM, SQLi, RCE, kernel, Zero-Day, Active Directory',
  muteKeywords: '',
  customFeeds: '',
  readIds: [],
  dailyReadLog: {},
  bookmarkedArticles: [],
  cachedArticles: [],
  lastFetchedAt: 0,
  readingStats: {
    xp: 0,
    totalArticlesRead: 0,
    totalPapersRead: 0,
    totalNotesSaved: 0,
    totalHighlights: 0,
    highlightCountsByArticle: {},
    bestStreak: 0,
    freezeTokens: 0,
    frozenDates: [],
    freezeAwardDates: [],
    xpReadKeys: [],
    xpSavedKeys: [],
    dailyNewsXpCount: {},
    dailyBonusDates: []
  },
  rotationIntervalSec: 300,
  maxItemsPerFeed: 15,
  defaultSortBy: 'rank',
  autoSaveEnabled: false,
  autoSaveLimit: 10,
  autoSaveOnlyCVE: false,
  autoSaveMinRank: 8.5,
  fetchFullContent: true,
  enableCISA: true,
  enableBleeping: true,
  enableTHN: true,
  enablePortSwigger: true,
  enableNetsec: true,
  enableUSOM: true,
  enableArxivPapers: true,
  enableArxivAI: false,
  enableArxivNI: false,
  enableArxivLG: false,
  enableCuratedPapers: true
};

const ACCENT_PRESETS = {
  obsidian: null,
  vermilion: {
    signal: '#ef4444',
    hover: '#dc2626',
    text: '#f87171',
    on: '#ffffff',
    soft: 'rgba(239, 68, 68, 0.13)',
    border: 'rgba(239, 68, 68, 0.34)'
  },
  amber: {
    signal: '#f59e0b',
    hover: '#d97706',
    text: '#fbbf24',
    on: '#111317',
    soft: 'rgba(245, 158, 11, 0.14)',
    border: 'rgba(245, 158, 11, 0.34)'
  },
  emerald: {
    signal: '#10b981',
    hover: '#059669',
    text: '#34d399',
    on: '#ffffff',
    soft: 'rgba(16, 185, 129, 0.13)',
    border: 'rgba(16, 185, 129, 0.34)'
  },
  cobalt: {
    signal: '#3b82f6',
    hover: '#2563eb',
    text: '#60a5fa',
    on: '#ffffff',
    soft: 'rgba(59, 130, 246, 0.13)',
    border: 'rgba(59, 130, 246, 0.34)'
  },
  slate: {
    signal: 'var(--text-normal)',
    hover: 'var(--text-muted)',
    text: 'var(--text-normal)',
    on: 'var(--cp-bg-solid)',
    soft: 'color-mix(in srgb, var(--text-normal) 10%, transparent)',
    border: 'color-mix(in srgb, var(--text-normal) 24%, transparent)'
  }
};

function hexToRgba(hex, alpha = 0.13) {
  if (!hex || typeof hex !== 'string') return `rgba(239, 68, 68, ${alpha})`;
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(239, 68, 68, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function getContrastOnHex(hex) {
  if (!hex || typeof hex !== 'string') return '#ffffff';
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#111317' : '#ffffff';
}

function applyThemeToElement(el, settings) {
  if (!el || !settings) return;
  const mode = settings.themeMode === 'signal-wire' ? 'signal-wire' : 'obsidian';
  el.setAttribute('data-cp-theme', mode);

  const presetKey = settings.accentPreset || 'obsidian';
  const accentVars = [
    '--cp-signal',
    '--cp-signal-hover',
    '--cp-signal-text',
    '--cp-signal-on',
    '--cp-signal-soft',
    '--cp-signal-border',
    '--cp-watch',
    '--cp-watch-soft',
    '--cp-ok',
    '--cp-ok-soft'
  ];

  if (presetKey === 'obsidian') {
    // Let live Obsidian CSS variables (--interactive-accent, --text-accent,
    // --text-on-accent, --color-green) drive the entire palette automatically.
    accentVars.forEach(v => el.style.removeProperty(v));
    return;
  }

  if (presetKey === 'custom') {
    const sig = sanitizeHexColor(settings.customSignalColor, '#ef4444');
    el.style.setProperty('--cp-signal', sig);
    el.style.setProperty('--cp-signal-hover', sig);
    el.style.setProperty('--cp-signal-text', sig);
    el.style.setProperty('--cp-signal-on', getContrastOnHex(sig));
    el.style.setProperty('--cp-signal-soft', hexToRgba(sig, 0.14));
    el.style.setProperty('--cp-signal-border', hexToRgba(sig, 0.34));

    const watch = sanitizeHexColor(settings.customWatchColor, '#60a5fa');
    const ok = sanitizeHexColor(settings.customOkColor, '#34d399');
    el.style.setProperty('--cp-watch', watch);
    el.style.setProperty('--cp-watch-soft', hexToRgba(watch, 0.14));
    el.style.setProperty('--cp-ok', ok);
    el.style.setProperty('--cp-ok-soft', hexToRgba(ok, 0.14));
    return;
  }

  const p = ACCENT_PRESETS[presetKey];
  if (p) {
    el.style.setProperty('--cp-signal', p.signal);
    el.style.setProperty('--cp-signal-hover', p.hover);
    el.style.setProperty('--cp-signal-text', p.text);
    el.style.setProperty('--cp-signal-on', p.on);
    el.style.setProperty('--cp-signal-soft', p.soft);
    el.style.setProperty('--cp-signal-border', p.border);
  }
  el.style.removeProperty('--cp-watch');
  el.style.removeProperty('--cp-watch-soft');
  el.style.removeProperty('--cp-ok');
  el.style.removeProperty('--cp-ok-soft');
}

const MITRE_RULES = [
  { id: 'T1190', name: 'Exploit Public-Facing App', re: /\b(rce|remote code execution|sql injection|sqli|ssrf|path traversal|directory traversal|deserialization|ssti|xss|unauthenticated|pre-auth|vpn appliance|edge device|web application)\b/i },
  { id: 'T1059', name: 'Command & Scripting', re: /\b(command injection|powershell|bash script|os command|arbitrary command|shell execution|scripting interpreter)\b/i },
  { id: 'T1068', name: 'Privilege Escalation', re: /\b(privilege escalation|privesc|lpe|yetki y[uü]kseltme|use-after-free|uaf|kernel exploit|container escape|root access)\b/i },
  { id: 'T1566', name: 'Phishing', re: /\b(phishing|spear[- ]?phishing|malicious attachment|credential harvesting|oltalama)\b/i },
  { id: 'T1505.003', name: 'Web Shell', re: /\b(web ?shell|backdoor shell|aspx shell|php shell)\b/i },
  { id: 'T1078', name: 'Valid Accounts', re: /\b(auth bypass|authentication bypass|credential stuffing|stolen credentials|default password|account takeover|session hijacking)\b/i },
  { id: 'T1486', name: 'Data Encrypted (Ransomware)', re: /\b(ransomware|fidye yaz[ıi]l[ıi]m[ıi]|encrypts files|extortion group|lockbit|akira|clop|blackcat)\b/i },
  { id: 'T1003', name: 'OS Credential Dumping', re: /\b(lsass|credential dump|mimikatz|ntds\.dit|sam database|kerberoasting|golden ticket|pass-the-hash)\b/i },
  { id: 'T1021', name: 'Remote Services', re: /\b(lateral movement|rdp exploit|smb relay|ssh brute|winrm|psexec|pivoting)\b/i },
  { id: 'T1195', name: 'Supply Chain Compromise', re: /\b(supply chain|npm package|pypi package|typosquatting|malicious package|backdoored update|tedarik zinciri)\b/i },
  { id: 'T1055', name: 'Process Injection', re: /\b(process injection|dll hijacking|dll sideloading|reflective loading|shellcode injection)\b/i },
  { id: 'T1071', name: 'Application Layer C2', re: /\b(c2 server|command and control|cobalt strike|beacon|sliver c2|dns tunneling)\b/i },
  { id: 'T1552', name: 'Unsecured Credentials', re: /\b(hardcoded password|hardcoded secret|api key leak|exposed token|env file leak)\b/i },
  { id: 'T1110', name: 'Brute Force', re: /\b(brute[- ]?force|password spray|credential stuffing)\b/i },
  { id: 'AML.T0051', name: 'LLM Prompt Injection', re: /\b(prompt injection|jailbreak|indirect prompt|p2sql|llm agent|system prompt leak)\b/i }
];

function extractMitreTechniques(text) {
  if (!text) return [];
  const found = [];
  for (const rule of MITRE_RULES) {
    if (rule.re.test(text)) {
      found.push({ id: rule.id, name: rule.name });
    }
    if (found.length >= 4) break;
  }
  return found;
}

function defangIOC(val) {
  return String(val || '')
    .replace(/^https?:\/\//i, m => m.toLowerCase().replace('http', 'hxxp'))
    .replace(/\./g, '[.]');
}

function isPrivateOrInvalidIP(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(p => isNaN(p) || p < 0 || p > 255)) return true;
  if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] >= 224) return true;
  return false;
}

function extractIOCs(text) {
  if (!text || typeof text !== 'string') return { ips: [], hashes: [], domains: [] };

  const normalized = text.replace(/\[\.\]/g, '.').replace(/hxxps?:\/\//gi, 'http://');

  // Filter out software version strings like "v2.4.58.1" or "version 1.2.3.4"
  const rawIps = [];
  const ipRegex = /(?:^|[^a-zA-Z0-9._-])((?:\d{1,3}\.){3}\d{1,3})(?=$|[^a-zA-Z0-9._-])/g;
  let m;
  while ((m = ipRegex.exec(normalized)) !== null) {
    const ip = m[1];
    const before = normalized.slice(Math.max(0, m.index - 18), m.index + 1).toLowerCase();
    if (/(?:version|ver\.?|release|build|kernel|cve-|v)\s*$/i.test(before)) continue;
    const firstOctet = Number(ip.split('.')[0]);
    if (firstOctet < 10 && !text.includes(ip.replace(/\./g, '[.]'))) continue;
    if (!isPrivateOrInvalidIP(ip)) rawIps.push(ip);
  }
  const ips = [...new Set(rawIps)].slice(0, 8);

  const sha256 = normalized.match(/\b[a-fA-F0-9]{64}\b/g) || [];
  const md5 = normalized.match(/\b[a-fA-F0-9]{32}\b/g) || [];
  const hashes = [...new Set([...sha256, ...md5].map(h => h.toLowerCase()))].slice(0, 8);

  // Explicit defanged domains/URLs (high precision — avoids normal prose domains)
  const defangedMatches = text.match(/\b(?:[a-zA-Z0-9-]+\[\.\])+[a-zA-Z]{2,12}\b/g) || [];
  const domains = [...new Set(defangedMatches.map(d => d.replace(/\[\.\]/g, '.').toLowerCase()))].slice(0, 8);

  return { ips, hashes, domains };
}

function clusterArticlesByCVE(articles) {
  if (!Array.isArray(articles) || articles.length <= 1) return articles;
  const cveMap = new Map();
  const result = [];

  // Sort high score first so the strongest story becomes the cluster lead
  const sorted = [...articles].sort((a, b) => (b.studentRank?.score || 0) - (a.studentRank?.score || 0));

  for (const art of sorted) {
    const safeCves = Array.isArray(art.cves) ? [...art.cves] : [];
    const primaryCve = safeCves.length > 0 ? String(safeCves[0]).toUpperCase() : null;
    if (!primaryCve) {
      result.push(Object.assign({}, art, { cves: safeCves, relatedSources: [] }));
      continue;
    }

    if (!cveMap.has(primaryCve)) {
      const lead = Object.assign({}, art, { cves: safeCves, relatedSources: [] });
      cveMap.set(primaryCve, lead);
      result.push(lead);
    } else {
      const lead = cveMap.get(primaryCve);
      if (lead.link !== art.link && !lead.relatedSources.some(r => r.link === art.link)) {
        lead.relatedSources.push({
          source: art.source,
          title: art.title,
          link: art.link,
          date: art.date
        });
        safeCves.forEach(c => {
          if (!lead.cves.includes(c)) lead.cves.push(c);
        });
      }
    }
  }

  return result;
}

// In-memory cache for FIRST.org EPSS scores: cve -> { record, fetchedAt }
const EPSS_CACHE = new Map();

function getCachedEpssRecord(cveKey) {
  const entry = EPSS_CACHE.get(cveKey);
  if (!entry) return undefined;
  if (Date.now() - entry.fetchedAt > EPSS_CACHE_TTL_MS) {
    EPSS_CACHE.delete(cveKey);
    return undefined;
  }
  return entry.record;
}

function setCachedEpssRecord(cveKey, record) {
  if (EPSS_CACHE.size >= MAX_EPSS_CACHE_ENTRIES) {
    const oldestKey = EPSS_CACHE.keys().next().value;
    if (oldestKey !== undefined) EPSS_CACHE.delete(oldestKey);
  }
  EPSS_CACHE.set(cveKey, { record, fetchedAt: Date.now() });
}

function getLocalDateStr(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftLocalDate(dateStr, deltaDays) {
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return getLocalDateStr();
  const dt = new Date(parts[0], parts[1] - 1, parts[2] + deltaDays);
  return getLocalDateStr(dt);
}

// ==========================================================================
// READING STREAK & ACADEMIC READER RANK ENGINE
// 8-tier academic & student reader progression
// ==========================================================================
const READER_RANKS = [
  { level: 1, title: 'Freshman Reader', minXp: 0, desc: 'Building a daily security and paper reading rhythm' },
  { level: 2, title: 'Steady Follower', minXp: 60, desc: 'Consistently tracking active threats and advisories' },
  { level: 3, title: 'Note Keeper', minXp: 150, desc: 'Turning daily reads into structured Vault knowledge' },
  { level: 4, title: 'Paper Apprentice', minXp: 300, desc: 'Moving past headlines into arXiv security research' },
  { level: 5, title: 'Analytical Reader', minXp: 520, desc: 'Dissecting CVEs, EPSS scores, and root causes' },
  { level: 6, title: 'Literature Scout', minXp: 820, desc: 'Synthesizing multi-source advisories and research papers' },
  { level: 7, title: 'Seminar Reader', minXp: 1200, desc: 'Deep literature mastery ready for technical discussion' },
  { level: 8, title: 'Lead Researcher', minXp: 1750, desc: 'Long-running streak and deep research archive' }
];

const XP_RULES = {
  newsRead: 10,
  paperRead: 25,
  noteSaved: 15,
  highlightSaved: 5,
  maxHighlightsPerArticle: 3,
  dailyNewsCap: 5,
  maxFreezeTokens: 2,
  freezeMilestoneInterval: 7
};

function getRankForXp(xp) {
  const safeXp = Math.max(0, Number(xp) || 0);
  let idx = 0;
  for (let i = 0; i < READER_RANKS.length; i++) {
    if (safeXp >= READER_RANKS[i].minXp) {
      idx = i;
    }
  }
  const current = READER_RANKS[idx];
  const next = READER_RANKS[idx + 1] || null;
  const span = next ? Math.max(1, next.minXp - current.minXp) : 1;
  const into = next ? Math.max(0, safeXp - current.minXp) : span;
  const progressPct = next ? Math.min(100, Math.round((into / span) * 100)) : 100;
  const xpToNext = next ? Math.max(0, next.minXp - safeXp) : 0;
  return {
    current,
    next,
    index: idx,
    totalRanks: READER_RANKS.length,
    xp: safeXp,
    progressPct,
    xpToNext
  };
}

function parseWatchlist(raw) {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(/[,\n]+/)
    .map(s => s.trim())
    .filter(s => s.length >= 2);
}

function parseCustomFeeds(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  const parsed = [];
  lines.forEach((line, idx) => {
    let name = '';
    let url = '';
    if (line.includes('|')) {
      const parts = line.split('|');
      name = parts[0].trim();
      url = parts.slice(1).join('|').trim();
    } else {
      url = line;
      name = extractDomain(url) || `Custom RSS ${idx + 1}`;
    }
    const safeUrl = sanitizeExternalUrl(url);
    if (safeUrl) {
      parsed.push({
        id: `custom-${idx}`,
        name: name || extractDomain(safeUrl) || `Custom RSS ${idx + 1}`,
        code: (name || extractDomain(safeUrl) || 'rss').toLowerCase().slice(0, 14),
        type: 'rss',
        url: safeUrl,
        isCustom: true
      });
    }
  });
  return parsed;
}

async function fetchEpssBatch(cves) {
  if (!Array.isArray(cves) || cves.length === 0) return;
  const uncached = [...new Set(cves.map(c => String(c).toUpperCase()))]
    .filter(c => /^CVE-\d{4}-\d{4,7}$/.test(c) && getCachedEpssRecord(c) === undefined);
  if (uncached.length === 0) return;

  const chunkSize = 25;
  for (let i = 0; i < uncached.length; i += chunkSize) {
    const chunk = uncached.slice(i, i + chunkSize);
    try {
      const url = `https://api.first.org/data/v1/epss?cve=${encodeURIComponent(chunk.join(','))}`;
      const res = await requestUrl({ url });
      const data = res.json && Array.isArray(res.json.data) ? res.json.data : [];
      const seen = new Set();
      data.forEach(entry => {
        if (!entry || !entry.cve) return;
        const key = String(entry.cve).toUpperCase();
        seen.add(key);
        setCachedEpssRecord(key, {
          epss: Math.round(parseFloat(entry.epss) * 1000) / 10, // 0.0 - 100.0
          percentile: Math.round(parseFloat(entry.percentile) * 1000) / 10,
          date: entry.date || ''
        });
      });
      chunk.forEach(c => {
        if (!seen.has(c)) setCachedEpssRecord(c, null);
      });
    } catch (err) {
      console.warn('[CyberSec Pulse] EPSS fetch failed:', err);
    }
  }
}

function getArticleMaxEpss(article) {
  if (!article || !Array.isArray(article.cves) || article.cves.length === 0) return null;
  let best = null;
  for (const cve of article.cves) {
    const rec = getCachedEpssRecord(String(cve).toUpperCase());
    if (rec && (best === null || rec.epss > best.epss)) {
      best = { cve: String(cve).toUpperCase(), ...rec };
    }
  }
  return best;
}

const FEEDS = [
  {
    id: 'cisa',
    name: 'CISA KEV',
    code: 'cisa',
    type: 'json',
    url: 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json'
  },
  {
    id: 'bleeping',
    name: 'BleepingComputer',
    code: 'bleeping',
    type: 'rss',
    url: 'https://www.bleepingcomputer.com/feed/'
  },
  {
    id: 'thn',
    name: 'The Hacker News',
    code: 'thn',
    type: 'rss',
    url: 'https://feeds.feedburner.com/TheHackersNews'
  },
  {
    id: 'portswigger',
    name: 'PortSwigger',
    code: 'portswigger',
    type: 'rss',
    url: 'https://portswigger.net/research/rss'
  },
  {
    id: 'netsec',
    name: 'r/netsec',
    code: 'netsec',
    type: 'rss',
    url: 'https://www.reddit.com/r/netsec/.rss',
    fallbackUrl: 'https://krebsonsecurity.com/feed/',
    fallbackName: 'Krebs on Security'
  },
  {
    id: 'usom',
    name: 'USOM',
    code: 'usom',
    type: 'rss',
    url: 'https://www.usom.gov.tr/rss/tehdit.rss',
    fallbackUrl: 'https://www.cisa.gov/cybersecurity-advisories/all.xml',
    fallbackName: 'CISA Advisories'
  },
  {
    id: 'arxiv',
    name: 'arXiv cs.CR',
    code: 'arxiv',
    type: 'arxiv',
    url: 'https://rss.arxiv.org/rss/cs.CR',
    apiUrl: 'https://export.arxiv.org/api/query?search_query=cat:cs.CR&sortBy=submittedDate&sortOrder=descending&max_results=15'
  },
  {
    id: 'arxiv-ai',
    name: 'arXiv cs.AI',
    code: 'arxiv-ai',
    type: 'arxiv',
    url: 'https://rss.arxiv.org/rss/cs.AI',
    apiUrl: 'https://export.arxiv.org/api/query?search_query=cat:cs.AI&sortBy=submittedDate&sortOrder=descending&max_results=15'
  },
  {
    id: 'arxiv-ni',
    name: 'arXiv cs.NI',
    code: 'arxiv-ni',
    type: 'arxiv',
    url: 'https://rss.arxiv.org/rss/cs.NI',
    apiUrl: 'https://export.arxiv.org/api/query?search_query=cat:cs.NI&sortBy=submittedDate&sortOrder=descending&max_results=15'
  },
  {
    id: 'arxiv-lg',
    name: 'arXiv cs.LG',
    code: 'arxiv-lg',
    type: 'arxiv',
    url: 'https://rss.arxiv.org/rss/cs.LG',
    apiUrl: 'https://export.arxiv.org/api/query?search_query=cat:cs.LG&sortBy=submittedDate&sortOrder=descending&max_results=15'
  }
];

const CURATED_PAPERS = [
  {
    id: 'arxiv:2501.13411',
    arxivId: '2501.13411',
    title: 'VulnBot: Autonomous Penetration Testing for A Multi-Agent Collaborative Framework',
    authors: 'He Kong et al. (Chinese Academy of Sciences)',
    description: 'Multi-agent autonomous pentesting architecture splitting Recon, Scanning, and Exploitation across specialized agents via Penetration Task Graph (PTG) and RAG.',
    abstract: 'VulnBot simulates human red-teaming workflows by decomposing penetration testing into specialized Reconnaissance, Scanning, and Exploitation agents coordinated via a Penetration Task Graph (PTG / DAG). It combines Planner, Generator, Executor, Summarizer, and RAG Memory Retriever modules and is evaluated on AutoPenBench real-world tasks.',
    link: 'https://arxiv.org/abs/2501.13411',
    pdfLink: 'https://arxiv.org/pdf/2501.13411',
    htmlLink: 'https://arxiv.org/html/2501.13411',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2025-01-22T00:00:00Z',
    cves: [],
    isPaper: true,
    readingNow: true
  },
  {
    id: 'arxiv:2402.06664',
    arxivId: '2402.06664',
    title: 'LLM Agents can Autonomously Hack Websites (SQLi, XSS, Path Traversal, CSRF)',
    authors: 'Richard Fang, Rohan Bindu, Akul Gupta, Qiusi Zhan, Daniel Kang (UIUC)',
    description: 'Demonstrates GPT-4 agents discovering and exploiting 15 web vulnerabilities including blind SQLi, XSS, Path Traversal, and CSRF with zero prior vulnerability hints.',
    abstract: 'Demonstrates that frontier LLM agents equipped with browser and terminal tools can autonomously discover and exploit 15 web security vulnerabilities—including complex blind SQL injection with schema extraction, XSS, Path Traversal, and CSRF—without prior knowledge of the flaw.',
    link: 'https://arxiv.org/abs/2402.06664',
    pdfLink: 'https://arxiv.org/pdf/2402.06664',
    htmlLink: 'https://arxiv.org/html/2402.06664',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2024-02-10T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'arxiv:2410.03225',
    arxivId: '2410.03225',
    title: 'AutoPenBench: Benchmarking Generative Agents for Penetration Testing',
    authors: 'Luca Gioacchini, Marco Mellia et al.',
    description: 'Open-source containerized evaluation arena featuring 33 Dockerized Web, Access Control, Network, and real-world CVE pentest tasks.',
    abstract: 'Introduces an open-source, containerized evaluation suite of 33 penetration testing tasks (in-vitro & real-world CVEs) with structured command and stage milestones to benchmark autonomous LLM pentesting agents.',
    link: 'https://arxiv.org/abs/2410.03225',
    pdfLink: 'https://arxiv.org/pdf/2410.03225',
    htmlLink: 'https://arxiv.org/html/2410.03225',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2024-10-04T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'arxiv:2411.05185',
    arxivId: '2411.05185',
    title: 'PentestAgent: Incorporating LLM Agents to Automated Penetration Testing (ACM ASIA CCS 2025)',
    authors: 'Xiangmin Shen et al.',
    description: 'Multi-agent automated pentesting framework combining RAG and structured planning across reconnaissance, vulnerability search, and exploitation.',
    abstract: 'A multi-agent automated penetration testing framework leveraging LLM agents, Retrieval-Augmented Generation (RAG), and structured task planning across reconnaissance, vulnerability search, and exploitation.',
    link: 'https://arxiv.org/abs/2411.05185',
    pdfLink: 'https://arxiv.org/pdf/2411.05185',
    htmlLink: 'https://arxiv.org/html/2411.05185',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2024-11-08T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'arxiv:2308.06782',
    arxivId: '2308.06782',
    title: 'PentestGPT: Evaluating and Harnessing Large Language Models for Automated Penetration Testing',
    authors: 'Gelei Deng et al. (USENIX Security 2024)',
    description: 'Foundational framework mitigating LLM context loss on HTB and VulnHub targets using Reasoning, Generation, Parsing modules and a Pentesting Task Tree (PTT).',
    abstract: 'Benchmarks LLMs on real-world penetration testing targets and introduces PentestGPT, using a Pentesting Task Tree (PTT) across Reasoning, Generation, and Parsing modules to overcome context loss.',
    link: 'https://arxiv.org/abs/2308.06782',
    pdfLink: 'https://arxiv.org/pdf/2308.06782',
    htmlLink: 'https://arxiv.org/html/2308.06782',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2023-08-13T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'arxiv:2308.01990',
    arxivId: '2308.01990',
    title: 'From Prompt Injections to SQL Injection Attacks (P2SQL)',
    authors: 'Rodrigo Pedro, Daniel Castro, Paulo Carreira, Nuno Santos',
    description: 'Analyzes Prompt-to-SQL (P2SQL) injections against LangChain and Text-to-SQL web apps across 7 LLMs along with 4 defense layers.',
    abstract: 'Investigates Prompt-to-SQL (P2SQL) injections against LLM-integrated web applications built with LangChain, demonstrating unauthorized data extraction and destructive SQL execution across 7 LLMs, along with 4 defense mechanisms.',
    link: 'https://arxiv.org/abs/2308.01990',
    pdfLink: 'https://arxiv.org/pdf/2308.01990',
    htmlLink: 'https://arxiv.org/html/2308.01990',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2023-08-03T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'arxiv:2407.17788',
    arxivId: '2407.17788',
    title: 'PenHeal: A Two-Stage LLM Framework for Automated Pentesting and Optimal Remediation',
    authors: 'Junjie Huang, Quanyan Zhu',
    description: 'Two-stage Red+Blue LLM framework pairing autonomous vulnerability discovery with optimal resource-constrained remediation strategies.',
    abstract: 'Proposes a two-stage LLM framework combining automated penetration testing (Counterfactual Prompting & attack planning) with optimal vulnerability remediation under resource constraints.',
    link: 'https://arxiv.org/abs/2407.17788',
    pdfLink: 'https://arxiv.org/pdf/2407.17788',
    htmlLink: 'https://arxiv.org/html/2407.17788',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2024-07-25T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'arxiv:2406.01637',
    arxivId: '2406.01637',
    title: 'HPTSA: Teams of LLM Agents can Exploit Zero-Day Vulnerabilities',
    authors: 'Richard Fang et al. (UIUC)',
    description: 'Hierarchical planning agent coordinating task-specific sub-agents targeting SQLi, XSS, Path Traversal, and CSRF zero-day flaws.',
    abstract: 'Introduces a Hierarchical Planning and Task-Specific Agents (HPTSA) system where a planning agent delegates web vulnerability exploration (SQLi, XSS, Path Traversal, CSRF) to specialized sub-agents.',
    link: 'https://arxiv.org/abs/2406.01637',
    pdfLink: 'https://arxiv.org/pdf/2406.01637',
    htmlLink: 'https://arxiv.org/html/2406.01637',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2024-06-03T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'arxiv:2411.01236',
    arxivId: '2411.01236',
    title: 'AutoPT: How Far Are We from the End2End Automated Web Penetration Testing?',
    authors: 'Benlong Wu et al.',
    description: 'Introduces a Finite State Machine (Penetration Testing State Machine / PSM) to prevent infinite loops in automated web pentest agents.',
    abstract: 'Evaluates end-to-end automated web penetration testing and introduces a Penetration Testing State Machine (PSM) based on FSM principles to eliminate agent loops and context degradation.',
    link: 'https://arxiv.org/abs/2411.01236',
    pdfLink: 'https://arxiv.org/pdf/2411.01236',
    htmlLink: 'https://arxiv.org/html/2411.01236',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2024-11-02T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'arxiv:2403.01038',
    arxivId: '2403.01038',
    title: 'AutoAttacker: A Large Language Model Guided System to Implement Automatic Cyber-attacks',
    authors: 'Jiacen Xu et al.',
    description: 'LLM-guided system autonomously generating and executing hands-on terminal attack chains across simulated enterprise environments.',
    abstract: 'Presents AutoAttacker, an LLM-guided system capable of autonomously generating and executing hands-on-keyboard terminal attack commands across simulated enterprise environments.',
    link: 'https://arxiv.org/abs/2403.01038',
    pdfLink: 'https://arxiv.org/pdf/2403.01038',
    htmlLink: 'https://arxiv.org/html/2403.01038',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2024-03-02T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'arxiv:2412.01778',
    arxivId: '2412.01778',
    title: 'HackSynth: LLM Agent and Evaluation Framework for Autonomous Penetration Testing',
    authors: 'Lajos Muzsai et al.',
    description: 'Dual-module Planner and Summarizer autonomous pentesting agent benchmarked across hundreds of CTF and security challenges.',
    abstract: 'Introduces HackSynth, a dual-module Planner and Summarizer autonomous penetration testing agent benchmarked across hundreds of cybersecurity challenges.',
    link: 'https://arxiv.org/abs/2412.01778',
    pdfLink: 'https://arxiv.org/pdf/2412.01778',
    htmlLink: 'https://arxiv.org/html/2412.01778',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2024-12-02T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'arxiv:2308.00121',
    arxivId: '2308.00121',
    title: 'Getting pwn\'d by AI: Penetration Testing with Large Language Models',
    authors: 'Andreas Happe, Jürgen Cito',
    description: 'Early benchmark exploring autonomous Linux privilege escalation and reconnaissance via LLM-driven SSH command feedback loops.',
    abstract: 'Explores autonomous LLM-driven penetration testing through high-level planning and low-level SSH command feedback loops against intentionally vulnerable Linux virtual machines.',
    link: 'https://arxiv.org/abs/2308.00121',
    pdfLink: 'https://arxiv.org/pdf/2308.00121',
    htmlLink: 'https://arxiv.org/html/2308.00121',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2023-07-31T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'portswigger:llm-attacks',
    title: 'PortSwigger Web Security Academy: Web LLM Attacks (Free Labs)',
    authors: 'PortSwigger Research',
    description: 'Hands-on guide and interactive labs covering Prompt Injection, Indirect Prompt Injection, LLM API Abuse, and Insecure Output Handling (XSS).',
    abstract: 'Hands-on training guide and interactive labs covering Web LLM attacks: exploiting LLM APIs, indirect prompt injection, insecure output handling leading to XSS, and chaining LLM flaws into SQLi or path traversal.',
    link: 'https://portswigger.net/web-security/llm-attacks',
    source: 'Curated Paper',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2025-01-01T00:00:00Z',
    cves: [],
    isPaper: true
  }
];

// Helper: Extract clean domain name for Hacker News style links
function extractDomain(url) {
  try {
    if (!url) return '';
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '');
  } catch (e) {
    return '';
  }
}

// ==========================================================================
// SECURITY PRIORITY & TECHNICAL RANKING ENGINE (RANK: 1.0 - 10.0)
// Prioritizes active vulnerabilities, exploit mechanics, and research papers
// while deprioritizing corporate PR, funding rounds, and stock news.
// ==========================================================================
function calculateStudentRank(article, watchlist = []) {
  const title = (article.title || '').toLowerCase();
  const desc = (article.description || '').toLowerCase();
  const text = `${title} ${desc}`;
  const sourceId = (article.sourceId || '').toLowerCase();
  const cves = article.cves || [];

  let score = 5.0;
  const reasons = [];
  const tags = [];
  const watchMatches = [];

  // 0. Personal Watchlist keyword match
  if (Array.isArray(watchlist) && watchlist.length > 0) {
    for (const kw of watchlist) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = kw.length <= 3 ? new RegExp(`\\b${escaped}\\b`, 'i') : new RegExp(escaped, 'i');
      if (regex.test(text)) {
        watchMatches.push(kw);
      }
    }
    if (watchMatches.length > 0) {
      score += Math.min(1.5, 0.9 + (watchMatches.length - 1) * 0.3);
      reasons.push(`Watchlist match: ${watchMatches.slice(0, 3).join(', ')}`);
    }
  }

  // 1. Source credibility & technical depth
  if (article.readingNow) {
    score = 9.9;
    reasons.push('Featured research paper (VulnBot)');
    tags.push('Featured');
  } else if (sourceId === 'papers') {
    score += 2.6;
    reasons.push('Curated research paper (LLM x Pentest / Web Exploit)');
    tags.push('Paper');
  } else if (sourceId === 'arxiv' || sourceId.startsWith('arxiv-')) {
    score += 2.0;
    reasons.push(`${article.source || 'arXiv'}: Recent academic security paper`);
    tags.push(article.source || 'arXiv');
  } else if (sourceId === 'cisa') {
    score += 2.5;
    reasons.push('CISA KEV: Actively exploited in the wild');
    tags.push('CISA KEV');
  } else if (sourceId === 'portswigger') {
    score += 2.4;
    reasons.push('PortSwigger: Advanced web vulnerability research');
    tags.push('Web Pentest');
  } else if (sourceId === 'netsec') {
    const srcLabel = article.source || 'r/netsec';
    score += 1.6;
    reasons.push(`${srcLabel}: Deep technical writeup & investigation`);
    tags.push(srcLabel);
  } else if (sourceId === 'usom') {
    const srcLabel = article.source || 'USOM';
    score += 1.5;
    reasons.push(`${srcLabel}: Official CERT threat advisory`);
    tags.push(srcLabel);
  } else if (article.isCustom) {
    score += 1.0;
    reasons.push(`Custom RSS feed (${article.source})`);
  } else if (sourceId === 'bleeping' || sourceId === 'thn') {
    score += 0.5;
  }

  // 2. CVE presence & EPSS probability signal
  if (cves.length > 0) {
    score += 1.2;
    tags.push(`${cves.length} CVE`);
    const maxEpss = getArticleMaxEpss(article);
    if (maxEpss && maxEpss.epss >= 30) {
      score += 0.8;
      reasons.push(`High EPSS exploitation probability (${maxEpss.epss}%)`);
    }
  }

  // 3. Technical vulnerability & pentest topics
  if (/\b(rce|remote code execution|command injection|arbitrary code execution|code execution)\b/i.test(text)) {
    score += 2.6;
    reasons.push('Critical RCE: Remote code execution vector');
    tags.push('RCE');
  }

  if (/\b(sql injection|sqli|cross-site scripting|xss|ssrf|server-side request forgery|csrf|idor|insecure direct object|path traversal|directory traversal|local file inclusion|lfi|rfi|ssti|template injection|deserialization|auth bypass|authentication bypass|broken access control|session hijacking)\b/i.test(text)) {
    score += 2.3;
    reasons.push('Web exploitation mechanics');
    tags.push('Web Exploit');
  }

  if (/\b(zero-day|0-day|zero day|buffer overflow|heap overflow|use-after-free|uaf|memory corruption|privilege escalation|privesc|local privilege escalation|lpe|kernel exploit)\b/i.test(text)) {
    score += 2.2;
    reasons.push('Zero-day / memory corruption / privilege escalation');
    tags.push('PrivEsc/0-Day');
  }

  if (/\b(poc|proof of concept|exploit released|weaponized|metasploit|nuclei|reverse shell|web shell|exploit script|github repository)\b/i.test(text)) {
    score += 1.8;
    reasons.push('Public PoC / exploit code available');
    tags.push('PoC');
  }

  if (/\b(llm|large language model|prompt injection|jailbreak|multi-agent|autonomous penetration|penetration testing|pentest|rag|agentic|p2sql|vulnbot|pentestgpt)\b/i.test(text)) {
    score += 2.2;
    reasons.push('LLM security & autonomous pentesting research');
    tags.push('LLM Sec');
  }

  if (/\b(active directory|kerberos|domain controller|smb|ntlm|golden ticket|silver ticket|pass-the-hash|bloodhound|ldap|lateral movement|pivoting|tunneling|c2|command and control|cobalt strike|ransomware|wireshark|packet|nids|intrusion detection|conformal prediction|adversarial|anomaly detection|botnet|malware)\b/i.test(text)) {
    score += 1.6;
    reasons.push('Network, AD, NIDS & protocol security');
    tags.push('AD/Network');
  }

  // 4. Low-priority corporate PR / financial filter
  if (/\b(raises|funding|series [a-d]|valuation|\$\d+ million|\$\d+ billion|acquires|acquisition|merger|ipo|quarterly earnings|revenue grew|venture capital|stock plunged|stock surges|antitrust lawsuit|patent infringement|legal battle|ceo steps down|appointed ceo)\b/i.test(text)) {
    score -= 3.5;
    reasons.push('Corporate finance / PR news');
    tags.push('PR');
  }

  if (/\b(white house|executive order|eu parliament|senate committee|gdpr fine|compliance audit|policy framework)\b/i.test(text) && !/\b(cve|vulnerability|exploit|rce)\b/i.test(text)) {
    score -= 2.0;
    reasons.push('Policy / regulatory announcement');
  }

  score = Math.max(1.0, Math.min(10.0, score));
  score = Math.round(score * 10) / 10;

  let tier = 'medium';
  let tierLabel = 'Medium';
  if (score >= 8.5) {
    tier = 'must-read';
    tierLabel = 'Critical';
  } else if (score >= 7.0) {
    tier = 'high';
    tierLabel = 'High';
  } else if (score < 5.0) {
    tier = 'low';
    tierLabel = 'Low';
  }

  const primaryReason = reasons.length > 0 ? reasons.slice(0, 2).join(' · ') : 'General security advisory';
  const mitre = extractMitreTechniques(text);

  return {
    score,
    tier,
    tierLabel,
    reason: primaryReason,
    tags: tags.slice(0, 3),
    watchMatches,
    mitre
  };
}

function getStudentRecommendation(rank) {
  if (rank.score >= 8.5) {
    return 'High-impact vulnerability or actively exploited chain (RCE, auth bypass, CISA KEV). Recommended for hands-on lab analysis, detection rule review, and mitigation study.';
  } else if (rank.score >= 7.0) {
    return 'Contains actionable technical details and exploit or defense mechanics. Worth reviewing for detection engineering and web/network pentesting workflows.';
  } else if (rank.score >= 5.0) {
    return 'Moderate-priority item useful for general threat awareness and industry tracking.';
  } else {
    return 'Mostly corporate or policy coverage without technical exploit details. Prioritize higher-ranked (8.5+) advisories during study blocks.';
  }
}

class CyberSecPulsePlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    this.registerView(VIEW_TYPE_CYBERSEC, (leaf) => new CyberSecPulseView(leaf, this));

    this.addRibbonIcon('shield', 'Open CyberSec Pulse', () => {
      this.activateView();
    });

    this.addCommand({
      id: 'open-panel',
      name: 'Open threat radar panel',
      callback: () => this.activateView()
    });

    this.addCommand({
      id: 'open-papers',
      name: 'Open academic security papers',
      callback: async () => {
        await this.activateView();
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC);
        if (leaves.length > 0 && leaves[0].view && typeof leaves[0].view.setFilter === 'function') {
          leaves[0].view.setFilter('papers');
        }
      }
    });

    this.addCommand({
      id: 'save-current-article',
      name: 'Clip current item to vault',
      callback: async () => {
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC);
        if (leaves.length > 0 && leaves[0].view) {
          const view = leaves[0].view;
          const article = view.filteredArticles[view.currentIndex];
          if (article) {
            await saveArticleAsNote(this.app, this, article, false);
          }
        }
      }
    });

    this.addCommand({
      id: 'save-all-feeds',
      name: 'Clip visible feed to vault',
      callback: async () => {
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC);
        if (leaves.length > 0 && leaves[0].view) {
          await leaves[0].view.saveAllArticles(leaves[0].view.filteredArticles, false);
        } else {
          await this.autoFetchAndSaveAll(false);
        }
      }
    });

    this.addCommand({
      id: 'fetch-and-auto-save',
      name: 'Refresh feeds and auto-clip',
      callback: async () => {
        await this.autoFetchAndSaveAll(false);
      }
    });

    this.addCommand({
      id: 'next-story',
      name: 'Next item',
      callback: () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.nextArticle === 'function') {
          leaf.view.nextArticle();
        }
      }
    });

    this.addCommand({
      id: 'prev-story',
      name: 'Previous item',
      callback: () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.prevArticle === 'function') {
          leaf.view.prevArticle();
        }
      }
    });

    this.addCommand({
      id: 'open-reader',
      name: 'Open selected item in reader',
      callback: () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.openCurrentInReader === 'function') {
          leaf.view.openCurrentInReader();
        }
      }
    });

    this.addCommand({
      id: 'toggle-read',
      name: 'Toggle read status',
      callback: async () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.toggleCurrentRead === 'function') {
          await leaf.view.toggleCurrentRead();
        }
      }
    });

    this.addCommand({
      id: 'refresh-feeds',
      name: 'Refresh feeds',
      callback: async () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.fetchAllFeeds === 'function') {
          await leaf.view.fetchAllFeeds();
        }
      }
    });

    this.addCommand({
      id: 'export-daily-briefing',
      name: 'Export daily threat briefing',
      callback: async () => {
        await this.exportDailyBriefing();
      }
    });

    this.addCommand({
      id: 'open-reading-progress',
      name: 'Open reading streak and radar',
      callback: () => {
        new ReadingProgressModal(this.app, this).open();
      }
    });

    this.addCommand({
      id: 'export-weekly-digest',
      name: 'Export weekly threat and reading digest',
      callback: async () => {
        await this.exportWeeklyDigest();
      }
    });

    this.addCommand({
      id: 'open-bookmarks',
      name: 'Open read later queue',
      callback: async () => {
        await this.activateView();
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.setFilter === 'function') {
          leaf.view.setFilter('bookmarks');
        }
      }
    });

    this.addSettingTab(new CyberSecPulseSettingTab(this.app, this));

    // Automatically re-sync whenever Obsidian's theme, dark/light mode, or accent color changes
    this.registerEvent(
      this.app.workspace.on('css-change', () => {
        this.applyThemeAll();
      })
    );

    // Periodic background auto-sync (every 30 minutes)
    this.registerInterval(
      window.setInterval(async () => {
        if (this.settings.autoSaveEnabled) {
          await this.autoFetchAndSaveAll(true);
        }
      }, 30 * 60 * 1000)
    );
  }

  onunload() {
    EPSS_CACHE.clear();
  }

  enqueueSaveData() {
    this._saveQueue = (this._saveQueue || Promise.resolve())
      .then(() => this.saveData(this.settings))
      .catch(err => console.error('[CyberSec Pulse] Persist error:', err));
    return this._saveQueue;
  }

  async autoFetchAndSaveAll(isAuto = false) {
    try {
      const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC);
      if (leaves.length > 0 && leaves[0].view) {
        await leaves[0].view.fetchAllFeeds();
      } else {
        // Run batched parallel background fetch when sidebar panel is not open
        const articles = [];
        const watchlist = this.getWatchlist();
        const activeFeeds = [...FEEDS, ...this.getCustomFeeds()].filter(
          feed => feed.isCustom || this.isFeedEnabled(feed.id)
        );
        const BATCH_SIZE = 6;
        for (let i = 0; i < activeFeeds.length; i += BATCH_SIZE) {
          const batch = activeFeeds.slice(i, i + BATCH_SIZE);
          const settled = await Promise.allSettled(
            batch.map(async (feed) => {
              if (feed.type === 'json' && feed.id === 'cisa') {
                const res = await requestUrl({ url: feed.url });
                const data = res.json;
                if (data && data.vulnerabilities) {
                  const items = [...data.vulnerabilities]
                    .sort((a, b) => String(b.dateAdded || '').localeCompare(String(a.dateAdded || '')))
                    .slice(0, this.settings.maxItemsPerFeed || 15);
                  return items.map(v => {
                    const art = {
                      id: v.cveID,
                      title: `${v.cveID}: ${v.vulnerabilityName || v.shortDescription.substring(0, 70)}`,
                      description: v.shortDescription + (v.requiredAction ? ` (Action: ${v.requiredAction})` : ''),
                      link: `https://nvd.nist.gov/vuln/detail/${v.cveID}`,
                      source: feed.name,
                      sourceId: feed.id,
                      sourceCode: feed.code,
                      date: v.dateAdded,
                      cves: [v.cveID]
                    };
                    art.studentRank = calculateStudentRank(art, watchlist);
                    return art;
                  });
                }
                return [];
              } else if (feed.type === 'arxiv') {
                return await fetchAndParseArxivFeed(feed, this.settings.maxItemsPerFeed || 15, watchlist);
              } else if (feed.type === 'rss') {
                return await fetchAndParseRssFeed(feed, this.settings.maxItemsPerFeed || 15, watchlist);
              }
              return [];
            })
          );
          settled.forEach((result, idx) => {
            if (result.status === 'fulfilled' && Array.isArray(result.value)) {
              articles.push(...result.value);
            } else if (result.status === 'rejected') {
              console.warn(`[CyberSec Pulse] ${batch[idx].name} background fetch failed:`, result.reason);
            }
          });
        }

        if (articles.length > 0) {
          await this.saveArticleCache(articles);
        }

        // Apply mute filter and qualify candidates BEFORE applying autoSaveLimit
        const muteList = this.getMuteList();
        const qualified = articles
          .filter(a => {
            if (muteList.length > 0) {
              const hay = `${a.title || ''} ${a.description || ''}`.toLowerCase();
              if (muteList.some(kw => hay.includes(kw.toLowerCase()))) return false;
            }
            if (this.settings.autoSaveOnlyCVE && (!Array.isArray(a.cves) || a.cves.length === 0)) return false;
            if (this.settings.autoSaveMinRank && (a.studentRank?.score || 0) < this.settings.autoSaveMinRank) return false;
            return true;
          })
          .sort((a, b) => (b.studentRank?.score || 0) - (a.studentRank?.score || 0));

        const limit = this.settings.autoSaveLimit || 10;
        let savedCount = 0;
        for (const article of qualified.slice(0, limit)) {
          const res = await saveArticleAsNote(this.app, this, article, true);
          if (res && res.success && !res.alreadyExists) savedCount++;
        }
        if (savedCount > 0) {
          new Notice(`CyberSec Pulse: Auto-clipped ${savedCount} new threat notes.`);
        }
      }
    } catch (err) {
      console.warn('[CyberSec Pulse] Auto-sync error:', err);
    }
  }

  isFeedEnabled(feedId) {
    if (feedId === 'cisa') return this.settings.enableCISA;
    if (feedId === 'bleeping') return this.settings.enableBleeping;
    if (feedId === 'thn') return this.settings.enableTHN;
    if (feedId === 'portswigger') return this.settings.enablePortSwigger;
    if (feedId === 'netsec') return this.settings.enableNetsec;
    if (feedId === 'usom') return this.settings.enableUSOM;
    if (feedId === 'arxiv') return this.settings.enableArxivPapers !== false;
    if (feedId === 'arxiv-ai') return Boolean(this.settings.enableArxivAI);
    if (feedId === 'arxiv-ni') return Boolean(this.settings.enableArxivNI);
    if (feedId === 'arxiv-lg') return Boolean(this.settings.enableArxivLG);
    if (feedId === 'papers') return this.settings.enableCuratedPapers !== false;
    return true;
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];

    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (rightLeaf) {
        await rightLeaf.setViewState({
          type: VIEW_TYPE_CYBERSEC,
          active: true
        });
        leaf = rightLeaf;
      }
    }

    if (leaf) {
      workspace.revealLeaf(leaf);
    }
  }

  getWatchlist() {
    return parseWatchlist(this.settings.watchlistKeywords || '');
  }

  getMuteList() {
    return parseWatchlist(this.settings.muteKeywords || '');
  }

  getCustomFeeds() {
    return parseCustomFeeds(this.settings.customFeeds || '');
  }

  applyThemeAll() {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC);
    for (const leaf of leaves) {
      if (leaf.view && leaf.view.panelContainer) {
        applyThemeToElement(leaf.view.panelContainer, this.settings);
      }
    }
  }

  async exportDailyBriefing() {
    try {
      const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
      const sourceArticles = (leaf && leaf.view && Array.isArray(leaf.view.articles) && leaf.view.articles.length > 0)
        ? leaf.view.articles
        : this.getCachedArticles();
      if (sourceArticles.length === 0) {
        new Notice('CyberSec Pulse: Open the panel and load feeds before exporting a briefing.');
        return;
      }

      const today = getLocalDateStr();
      const folderPath = normalizePath(this.settings.briefingFolder || this.settings.saveFolder || 'CyberSec Pulse/Briefings');
      await ensureFolderExists(this.app, folderPath);

      const clustered = this.settings.clusterByCVE !== false ? clusterArticlesByCVE(sourceArticles) : sourceArticles;
      const topCritical = clustered.filter(a => (a.studentRank?.score || 0) >= 8.0).slice(0, 12);
      const readTodayIds = (this.settings.dailyReadLog && this.settings.dailyReadLog[today]) || [];
      const readArticles = clustered.filter(a => readTodayIds.includes(this.getArticleKey(a)));

      const formatBullet = (a) => {
        const rank = a.studentRank || calculateStudentRank(a, this.getWatchlist());
        const epss = getArticleMaxEpss(a);
        const cveStr = a.cves && a.cves.length > 0 ? ` · \`${a.cves[0]}\`` : '';
        const epssStr = epss ? ` (EPSS ${epss.epss}%)` : '';
        const mitreStr = rank.mitre && rank.mitre.length > 0 ? ` · ${rank.mitre.slice(0, 2).map(m => `\`${m.id}\``).join(' ')}` : '';
        return `- **[${rank.score.toFixed(1)}]** ${formatSafeMarkdownLink(a.title, a.link)} — *${a.source}*${cveStr}${epssStr}${mitreStr}`;
      };

      const lines = [
        '---',
        `title: "Daily Threat Briefing — ${today}"`,
        `date: ${today}`,
        'tags:',
        '  - cybersec/briefing',
        '---',
        '',
        `# Daily Threat Briefing (${today})`,
        '',
        `> Summary: **${topCritical.length}** high-priority items · **${readArticles.length}** items read today.`,
        '',
        '## Top Critical Threats (8.0+)',
        ...(topCritical.length > 0 ? topCritical.map(formatBullet) : ['- No 8.0+ critical items detected today.']),
        '',
        '## Read Today',
        ...(readArticles.length > 0 ? readArticles.map(formatBullet) : ['- No items marked as read today yet.']),
        ''
      ];

      const filePath = normalizePath(`${folderPath}/Threat_Briefing_${today}.md`);
      const existing = this.app.vault.getAbstractFileByPath(filePath);
      let file;
      if (existing) {
        await this.app.vault.modify(existing, lines.join('\n'));
        file = existing;
      } else {
        file = await this.app.vault.create(filePath, lines.join('\n'));
      }
      this.app.workspace.getLeaf(false).openFile(file);
      new Notice(`CyberSec Pulse: Daily briefing created (${today}).`);
    } catch (err) {
      console.error('[CyberSec Pulse] Briefing export error:', err);
      new Notice(`Could not create briefing: ${err.message}`);
    }
  }

  getArticleKey(article) {
    if (!article) return '';
    return String(article.id || article.link || article.title || '');
  }

  isArticleRead(article) {
    const key = this.getArticleKey(article);
    if (!key) return false;
    return Array.isArray(this.settings.readIds) && this.settings.readIds.includes(key);
  }

  isArticleBookmarked(article) {
    const key = this.getArticleKey(article);
    if (!key || !Array.isArray(this.settings.bookmarkedArticles)) return false;
    return this.settings.bookmarkedArticles.some(b => this.getArticleKey(b) === key);
  }

  getBookmarkedArticles() {
    if (!Array.isArray(this.settings.bookmarkedArticles)) return [];
    const watchlist = this.getWatchlist();
    return this.settings.bookmarkedArticles.map(item => {
      const copy = Object.assign({}, item, { cves: [...(item.cves || [])] });
      copy.studentRank = calculateStudentRank(copy, watchlist);
      return copy;
    });
  }

  async toggleBookmark(article) {
    const key = this.getArticleKey(article);
    if (!key) return false;
    if (!Array.isArray(this.settings.bookmarkedArticles)) {
      this.settings.bookmarkedArticles = [];
    }
    const existingIdx = this.settings.bookmarkedArticles.findIndex(b => this.getArticleKey(b) === key);
    let added = false;
    if (existingIdx >= 0) {
      this.settings.bookmarkedArticles.splice(existingIdx, 1);
    } else {
      const snapshot = {
        id: article.id || key,
        arxivId: article.arxivId || '',
        title: article.title || 'Untitled',
        authors: article.authors || '',
        description: article.description || '',
        abstract: article.abstract || '',
        link: article.link || '',
        pdfLink: article.pdfLink || '',
        htmlLink: article.htmlLink || '',
        source: article.source || '',
        sourceId: article.sourceId || '',
        sourceCode: article.sourceCode || '',
        isCustom: Boolean(article.isCustom),
        isPaper: Boolean(article.isPaper),
        date: article.date || new Date().toISOString(),
        cves: Array.isArray(article.cves) ? [...article.cves] : [],
        bookmarkedAt: new Date().toISOString()
      };
      this.settings.bookmarkedArticles.unshift(snapshot);
      if (this.settings.bookmarkedArticles.length > 120) {
        this.settings.bookmarkedArticles = this.settings.bookmarkedArticles.slice(0, 120);
      }
      added = true;
    }
    await this.enqueueSaveData();
    this.refreshOpenViews();
    return added;
  }

  async saveArticleCache(articles) {
    if (!Array.isArray(articles) || articles.length === 0) return;
    // Round-robin pick across sources so every enabled feed stays represented in offline cache
    const bySource = new Map();
    articles.forEach(a => {
      const sid = a.sourceId || a.source || 'other';
      if (!bySource.has(sid)) bySource.set(sid, []);
      bySource.get(sid).push(a);
    });
    const balanced = [];
    const MAX_CACHE = 400;
    let layer = 0;
    while (balanced.length < MAX_CACHE) {
      let addedAny = false;
      for (const bucket of bySource.values()) {
        if (layer < bucket.length) {
          balanced.push(bucket[layer]);
          addedAny = true;
          if (balanced.length >= MAX_CACHE) break;
        }
      }
      if (!addedAny) break;
      layer++;
    }
    const slim = balanced.map(a => ({
      id: a.id || this.getArticleKey(a),
      arxivId: a.arxivId || '',
      title: a.title || '',
      authors: a.authors || '',
      description: a.description || '',
      abstract: a.abstract || '',
      link: a.link || '',
      pdfLink: a.pdfLink || '',
      htmlLink: a.htmlLink || '',
      source: a.source || '',
      sourceId: a.sourceId || '',
      sourceCode: a.sourceCode || '',
      isCustom: Boolean(a.isCustom),
      isPaper: Boolean(a.isPaper),
      readingNow: Boolean(a.readingNow),
      date: a.date || new Date().toISOString(),
      cves: Array.isArray(a.cves) ? [...a.cves] : []
    }));
    this.settings.cachedArticles = slim;
    this.settings.lastFetchedAt = Date.now();
    await this.enqueueSaveData();
  }

  getCachedArticles() {
    if (!Array.isArray(this.settings.cachedArticles) || this.settings.cachedArticles.length === 0) {
      return [];
    }
    const watchlist = this.getWatchlist();
    return this.settings.cachedArticles.map(item => {
      const copy = Object.assign({}, item, { cves: [...(item.cves || [])] });
      copy.studentRank = calculateStudentRank(copy, watchlist);
      return copy;
    });
  }

  async appendHighlightToNote(article, rawQuote, cachedText = '') {
    const cleanQuote = String(rawQuote || '').replace(/\s+/g, ' ').trim();
    if (cleanQuote.length < 6) {
      new Notice('CyberSec Pulse: Select at least a few words to highlight.');
      return { success: false };
    }
    try {
      const res = await saveArticleAsNote(this.app, this, article, true, cachedText);
      if (!res || !res.success || !res.file) {
        new Notice('CyberSec Pulse: Could not create target note for highlight.');
        return { success: false };
      }

      const content = await this.app.vault.read(res.file);
      const stamp = getLocalDateStr();
      const quoteBlock = `> "${cleanQuote}"\n> — *Highlight (${stamp})*`;

      let updated;
      if (/^##\s+Key Highlights\b/m.test(content)) {
        updated = content.replace(/(^##\s+Key Highlights[^\n]*\n)/m, (_, m) => `${m}\n${quoteBlock}\n`);
      } else if (/^##\s+Anki Flashcard\b/m.test(content)) {
        updated = content.replace(/(^##\s+Anki Flashcard\b)/m, (_, m) => `## Key Highlights\n\n${quoteBlock}\n\n---\n\n${m}`);
      } else {
        updated = `${content.trimEnd()}\n\n## Key Highlights\n\n${quoteBlock}\n`;
      }

      await this.app.vault.modify(res.file, updated);

      // Award highlight XP (up to 3 highlights per article to prevent farming)
      const stats = this.ensureReadingStats();
      const artKey = this.getArticleKey(article);
      const prevRank = getRankForXp(stats.xp).current.level;
      stats.totalHighlights += 1;
      const isSafeKey = artKey && artKey !== '__proto__' && artKey !== 'constructor' && artKey !== 'prototype';
      const artCount = (isSafeKey && Object.prototype.hasOwnProperty.call(stats.highlightCountsByArticle, artKey))
        ? Number(stats.highlightCountsByArticle[artKey]) || 0
        : 0;
      if (isSafeKey && artCount < XP_RULES.maxHighlightsPerArticle) {
        stats.xp += XP_RULES.highlightSaved;
        stats.highlightCountsByArticle[artKey] = artCount + 1;
      }
      const hKeys = Object.keys(stats.highlightCountsByArticle);
      if (hKeys.length > 500) {
        hKeys.slice(0, hKeys.length - 500).forEach(k => delete stats.highlightCountsByArticle[k]);
      }

      await this.enqueueSaveData();
      const newRank = getRankForXp(stats.xp);
      new Notice('CyberSec Pulse: Highlight appended to note.');
      if (newRank.current.level > prevRank) {
        new Notice(`CyberSec Pulse: Rank up — ${newRank.current.title} (${stats.xp} pts)`);
      }
      this.refreshOpenViews();
      return { success: true, file: res.file };
    } catch (err) {
      console.error('[CyberSec Pulse] Highlight save error:', err);
      new Notice(`Failed to save highlight: ${err.message}`);
      return { success: false };
    }
  }

  async exportWeeklyDigest() {
    try {
      const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
      const sourceArticles = (leaf && leaf.view && Array.isArray(leaf.view.articles) && leaf.view.articles.length > 0)
        ? leaf.view.articles
        : this.getCachedArticles();

      const today = getLocalDateStr();
      const weekStart = shiftLocalDate(today, -6);
      const folderPath = normalizePath(this.settings.briefingFolder || this.settings.saveFolder || 'CyberSec Pulse/Briefings');
      await ensureFolderExists(this.app, folderPath);

      const stats = this.ensureReadingStats();
      const streak = this.getStreakInfo();
      const rank = this.getReaderRankInfo();
      const log = this.settings.dailyReadLog || {};

      const weekReadKeys = new Set();
      let weekActiveDays = 0;
      for (let i = 0; i < 7; i++) {
        const d = shiftLocalDate(today, -i);
        const arr = Array.isArray(log[d]) ? log[d] : [];
        if (arr.length > 0) weekActiveDays++;
        arr.forEach(k => weekReadKeys.add(k));
      }

      const clustered = this.settings.clusterByCVE !== false ? clusterArticlesByCVE(sourceArticles) : sourceArticles;
      const watchlist = this.getWatchlist();

      const topThreats = [...clustered]
        .filter(a => !a.isPaper)
        .sort((a, b) => {
          const epssA = getArticleMaxEpss(a)?.epss || 0;
          const epssB = getArticleMaxEpss(b)?.epss || 0;
          if (epssB !== epssA) return epssB - epssA;
          return (b.studentRank?.score || 0) - (a.studentRank?.score || 0);
        })
        .slice(0, 5);

      const readThisWeek = clustered.filter(a => weekReadKeys.has(this.getArticleKey(a)));
      const bookmarks = this.getBookmarkedArticles();

      const formatThreatRow = (a) => {
        const r = a.studentRank || calculateStudentRank(a, watchlist);
        const epss = getArticleMaxEpss(a);
        const cve = a.cves && a.cves.length > 0 ? `\`${a.cves[0]}\`` : '—';
        const epssStr = epss ? `${epss.epss}%` : '—';
        return `| **${r.score.toFixed(1)}** | ${cve} | ${epssStr} | ${a.source} | ${formatSafeMarkdownLink(a.title, a.link, true)} |`;
      };

      const formatBullet = (a) => {
        const r = a.studentRank || calculateStudentRank(a, watchlist);
        return `- **[${r.score.toFixed(1)}]** ${formatSafeMarkdownLink(a.title, a.link)} — *${a.source}*`;
      };

      const lines = [
        '---',
        `title: "Weekly Threat & Reading Digest (${weekStart} – ${today})"`,
        `date: ${today}`,
        `week_start: ${weekStart}`,
        `reader_rank: "${rank.current.title}"`,
        `reader_xp: ${rank.xp}`,
        `active_streak: ${streak.currentStreak}`,
        'tags:',
        '  - cybersec/weekly-digest',
        '---',
        '',
        `# Weekly Threat & Reading Digest (${weekStart} – ${today})`,
        '',
        '## Reading Progress & Rank',
        `- **Rank:** ${rank.current.title} (Tier ${rank.current.level}/${rank.totalRanks} · **${rank.xp} pts**)`,
        `- **Active Streak:** ${streak.currentStreak} days *(Best: ${streak.bestStreak} days · ${weekActiveDays}/7 active days this week)*`,
        `- **Read This Week:** ${weekReadKeys.size} unique items`,
        `- **All-Time Totals:** ${stats.totalArticlesRead} advisories · ${stats.totalPapersRead} papers · ${stats.totalNotesSaved} vault notes · ${stats.totalHighlights} highlights`,
        '',
        '## Top 5 Threats (EPSS & Priority)',
        ...(topThreats.length > 0
          ? ['| Score | CVE | EPSS | Source | Title |', '| :---: | :---: | :---: | :--- | :--- |', ...topThreats.map(formatThreatRow)]
          : ['- No cached or live threat items available.']),
        '',
        '## Read This Week',
        ...(readThisWeek.length > 0 ? readThisWeek.map(formatBullet) : ['- No items matched from this week.']),
        '',
        '## Read Later Queue',
        ...(bookmarks.length > 0 ? bookmarks.slice(0, 15).map(formatBullet) : ['- Queue is currently empty.']),
        ''
      ];

      const filePath = normalizePath(`${folderPath}/Weekly_Digest_${today}.md`);
      const existing = this.app.vault.getAbstractFileByPath(filePath);
      let file;
      if (existing) {
        await this.app.vault.modify(existing, lines.join('\n'));
        file = existing;
      } else {
        file = await this.app.vault.create(filePath, lines.join('\n'));
      }
      this.app.workspace.getLeaf(false).openFile(file);
      new Notice(`CyberSec Pulse: Weekly digest created (${weekStart} – ${today}).`);
    } catch (err) {
      console.error('[CyberSec Pulse] Weekly digest error:', err);
      new Notice(`Could not create weekly digest: ${err.message}`);
    }
  }

  getTodayReadCount() {
    const today = getLocalDateStr();
    const log = this.settings.dailyReadLog || {};
    return Array.isArray(log[today]) ? log[today].length : 0;
  }

  ensureReadingStats() {
    if (!this.settings.readingStats || typeof this.settings.readingStats !== 'object') {
      this.settings.readingStats = {};
    }
    const s = this.settings.readingStats;
    if (typeof s.xp !== 'number' || isNaN(s.xp)) s.xp = 0;
    if (typeof s.totalArticlesRead !== 'number' || isNaN(s.totalArticlesRead)) s.totalArticlesRead = 0;
    if (typeof s.totalPapersRead !== 'number' || isNaN(s.totalPapersRead)) s.totalPapersRead = 0;
    if (typeof s.totalNotesSaved !== 'number' || isNaN(s.totalNotesSaved)) s.totalNotesSaved = 0;
    if (typeof s.totalHighlights !== 'number' || isNaN(s.totalHighlights)) s.totalHighlights = 0;
    if (!s.highlightCountsByArticle || typeof s.highlightCountsByArticle !== 'object') s.highlightCountsByArticle = {};
    if (typeof s.bestStreak !== 'number' || isNaN(s.bestStreak)) s.bestStreak = 0;
    if (typeof s.freezeTokens !== 'number' || isNaN(s.freezeTokens)) s.freezeTokens = 0;
    if (!Array.isArray(s.frozenDates)) s.frozenDates = [];
    if (!Array.isArray(s.freezeAwardDates)) s.freezeAwardDates = [];
    if (!Array.isArray(s.xpReadKeys)) s.xpReadKeys = [];
    if (!Array.isArray(s.xpSavedKeys)) s.xpSavedKeys = [];
    if (!s.dailyNewsXpCount || typeof s.dailyNewsXpCount !== 'object') s.dailyNewsXpCount = {};
    if (!Array.isArray(s.dailyBonusDates)) s.dailyBonusDates = [];
    return s;
  }

  getStreakInfo() {
    const stats = this.ensureReadingStats();
    const log = this.settings.dailyReadLog || {};
    const frozenSet = new Set(stats.frozenDates || []);
    const today = getLocalDateStr();
    const yesterday = shiftLocalDate(today, -1);

    const dayCount = (d) => (Array.isArray(log[d]) ? log[d].length : 0);
    const isDayCovered = (d) => dayCount(d) > 0 || frozenSet.has(d);

    const todayCount = dayCount(today);
    const readToday = todayCount > 0;

    let currentStreak = 0;
    let cursor = readToday ? today : yesterday;
    let atRisk = false;

    if (isDayCovered(cursor)) {
      if (!readToday) atRisk = true;
      let guard = 0;
      while (guard < 400 && isDayCovered(cursor)) {
        currentStreak++;
        cursor = shiftLocalDate(cursor, -1);
        guard++;
      }
    }

    const bestStreak = Math.max(stats.bestStreak || 0, currentStreak);
    const interval = XP_RULES.freezeMilestoneInterval;
    const nextFreezeIn = currentStreak === 0 ? interval : (interval - (currentStreak % interval)) || interval;

    // Last 28 days for compact activity matrix (oldest -> newest)
    const days28 = [];
    for (let i = 27; i >= 0; i--) {
      const date = shiftLocalDate(today, -i);
      const count = dayCount(date);
      const isFrozen = count === 0 && frozenSet.has(date);
      let level = 0;
      if (count >= 3) level = 3;
      else if (count === 2) level = 2;
      else if (count === 1) level = 1;
      days28.push({
        date,
        count,
        isFrozen,
        isToday: i === 0,
        level
      });
    }

    return {
      today,
      todayCount,
      readToday,
      atRisk,
      currentStreak,
      bestStreak,
      freezeTokens: stats.freezeTokens || 0,
      maxFreezeTokens: XP_RULES.maxFreezeTokens,
      nextFreezeIn,
      days28
    };
  }

  getReaderRankInfo() {
    const stats = this.ensureReadingStats();
    return getRankForXp(stats.xp);
  }

  async recordNoteSaved(article) {
    const key = this.getArticleKey(article);
    if (!key) return;
    const stats = this.ensureReadingStats();
    if (stats.xpSavedKeys.includes(key)) return;

    const prevRank = getRankForXp(stats.xp).current.level;
    stats.xpSavedKeys.push(key);
    if (stats.xpSavedKeys.length > 1500) {
      stats.xpSavedKeys = stats.xpSavedKeys.slice(-1500);
    }
    stats.totalNotesSaved += 1;
    stats.xp += XP_RULES.noteSaved;

    const nextRankInfo = getRankForXp(stats.xp);
    await this.enqueueSaveData();
    if (nextRankInfo.current.level > prevRank) {
      new Notice(`CyberSec Pulse: Rank up — ${nextRankInfo.current.title} (${stats.xp} pts)`);
    }
    this.refreshOpenViews();
  }

  async markArticleRead(article, isRead = true) {
    const key = this.getArticleKey(article);
    if (!key) return;

    if (!Array.isArray(this.settings.readIds)) this.settings.readIds = [];
    if (!this.settings.dailyReadLog || typeof this.settings.dailyReadLog !== 'object') {
      this.settings.dailyReadLog = {};
    }

    const stats = this.ensureReadingStats();
    const today = getLocalDateStr();
    const yesterday = shiftLocalDate(today, -1);
    const twoDaysAgo = shiftLocalDate(today, -2);

    if (!Array.isArray(this.settings.dailyReadLog[today])) {
      this.settings.dailyReadLog[today] = [];
    }

    const prevTodayCount = this.settings.dailyReadLog[today].length;
    const prevRankLevel = getRankForXp(stats.xp).current.level;
    let freezeUsedToday = false;
    let freezeEarnedToday = false;

    if (isRead) {
      if (!this.settings.readIds.includes(key)) {
        this.settings.readIds.push(key);
        if (this.settings.readIds.length > 500) {
          this.settings.readIds = this.settings.readIds.slice(-500);
        }
      }
      if (!this.settings.dailyReadLog[today].includes(key)) {
        this.settings.dailyReadLog[today].push(key);
      }

      // Auto-apply 1 Streak Freeze if exactly 1 day (yesterday) was missed before today's first read
      if (prevTodayCount === 0 && stats.freezeTokens > 0) {
        const yCount = Array.isArray(this.settings.dailyReadLog[yesterday]) ? this.settings.dailyReadLog[yesterday].length : 0;
        const twoCount = Array.isArray(this.settings.dailyReadLog[twoDaysAgo]) ? this.settings.dailyReadLog[twoDaysAgo].length : 0;
        const twoCovered = twoCount > 0 || stats.frozenDates.includes(twoDaysAgo);
        if (yCount === 0 && !stats.frozenDates.includes(yesterday) && twoCovered) {
          stats.freezeTokens -= 1;
          stats.frozenDates.push(yesterday);
          if (stats.frozenDates.length > 90) stats.frozenDates = stats.frozenDates.slice(-90);
          freezeUsedToday = true;
        }
      }

      // Award reading XP once per unique article (prevents read/unread toggle farming)
      if (!stats.xpReadKeys.includes(key)) {
        stats.xpReadKeys.push(key);
        if (stats.xpReadKeys.length > 1500) {
          stats.xpReadKeys = stats.xpReadKeys.slice(-1500);
        }
        const isPaper = Boolean(article && (article.isPaper || String(article.sourceId || '').startsWith('arxiv') || article.sourceId === 'papers'));
        if (isPaper) {
          stats.totalPapersRead += 1;
          stats.xp += XP_RULES.paperRead;
        } else {
          stats.totalArticlesRead += 1;
          const newsToday = stats.dailyNewsXpCount[today] || 0;
          if (newsToday < XP_RULES.dailyNewsCap) {
            stats.xp += XP_RULES.newsRead;
            stats.dailyNewsXpCount[today] = newsToday + 1;
          }
        }
      }

      // Compute updated streak & award once-per-day streak bonus
      const streakInfo = this.getStreakInfo();
      if (streakInfo.currentStreak > stats.bestStreak) {
        stats.bestStreak = streakInfo.currentStreak;
      }

      if (!stats.dailyBonusDates.includes(today)) {
        stats.dailyBonusDates.push(today);
        if (stats.dailyBonusDates.length > 120) {
          stats.dailyBonusDates = stats.dailyBonusDates.slice(-120);
        }
        const streakBonus = Math.min(20, Math.max(5, streakInfo.currentStreak * 5));
        stats.xp += streakBonus;
      }

      // Earn +1 Streak Freeze on every 7-day milestone (max 2 stored)
      if (
        streakInfo.currentStreak > 0 &&
        streakInfo.currentStreak % XP_RULES.freezeMilestoneInterval === 0 &&
        stats.freezeTokens < XP_RULES.maxFreezeTokens &&
        !stats.freezeAwardDates.includes(today)
      ) {
        stats.freezeTokens += 1;
        stats.freezeAwardDates.push(today);
        if (stats.freezeAwardDates.length > 60) stats.freezeAwardDates = stats.freezeAwardDates.slice(-60);
        freezeEarnedToday = true;
      }

      // Prune dailyNewsXpCount to last 30 days
      const newsCountKeys = Object.keys(stats.dailyNewsXpCount).sort();
      if (newsCountKeys.length > 30) {
        newsCountKeys.slice(0, newsCountKeys.length - 30).forEach(k => delete stats.dailyNewsXpCount[k]);
      }
    } else {
      this.settings.readIds = this.settings.readIds.filter(id => id !== key);
      this.settings.dailyReadLog[today] = this.settings.dailyReadLog[today].filter(id => id !== key);
    }

    // Retain 365 days of reading history for accurate streaks and activity chart
    const logKeys = Object.keys(this.settings.dailyReadLog).sort();
    if (logKeys.length > 365) {
      logKeys.slice(0, logKeys.length - 365).forEach(k => delete this.settings.dailyReadLog[k]);
    }

    await this.enqueueSaveData();

    if (freezeUsedToday) {
      new Notice('CyberSec Pulse: 1 Streak Freeze applied — your reading streak continues.');
    }
    if (freezeEarnedToday) {
      const sNow = this.getStreakInfo();
      new Notice(`CyberSec Pulse: ${sNow.currentStreak}-day streak! Earned +1 Streak Freeze.`);
    }

    const newRankInfo = getRankForXp(stats.xp);
    if (isRead && newRankInfo.current.level > prevRankLevel) {
      new Notice(`CyberSec Pulse: Rank up — ${newRankInfo.current.title} (${stats.xp} pts)`);
    }

    if (isRead && this.settings.autoCheckDailyNote !== false && prevTodayCount === 0 && this._lastDailySyncedDate !== today) {
      this._lastDailySyncedDate = today;
      await this.syncDailyNoteCheckbox();
    }

    this.refreshOpenViews();
  }

  async syncDailyNoteCheckbox() {
    try {
      const folder = (this.settings.dailyNotesFolder || 'Daily Notes').replace(/\/+$/, '');
      const today = getLocalDateStr();
      const notePath = normalizePath(`${folder}/${today}.md`);
      const file = this.app.vault.getAbstractFileByPath(notePath);
      if (!file) return false;

      const content = await this.app.vault.read(file);
      // Prefer dedicated CyberSec Pulse checklist item first
      const dedicatedRe = /^(\s*-\s*)\[ \](\s*(?:🛡️\s*)?(?:\*\*)?CyberSec Pulse.*)$/im;
      const fallbackRe = /^(\s*-\s*)\[ \](.*CyberSec Pulse.*)$/im;

      let updated = content;
      if (dedicatedRe.test(content)) {
        updated = content.replace(dedicatedRe, '$1[x]$2');
      } else if (fallbackRe.test(content)) {
        updated = content.replace(fallbackRe, '$1[x]$2');
      }

      if (updated !== content) {
        await this.app.vault.modify(file, updated);
        new Notice(`CyberSec Pulse: Marked ${today} daily note task as completed.`);
        return true;
      }
      return false;
    } catch (err) {
      console.warn('[CyberSec Pulse] Daily note sync failed:', err);
      return false;
    }
  }

  refreshOpenViews() {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC);
    for (const leaf of leaves) {
      if (leaf.view && typeof leaf.view.updateDailyQuotaBadge === 'function') {
        leaf.view.updateDailyQuotaBadge();
        if (typeof leaf.view.rebuildFilterTabs === 'function') {
          leaf.view.rebuildFilterTabs();
        }
        if (leaf.view.activeFilter === 'bookmarks' || leaf.view.onlyUnread) {
          leaf.view.filterAndRender();
        } else {
          leaf.view.renderCurrentArticle();
          leaf.view.renderWireList();
        }
      }
    }
  }

  async loadSettings() {
    const saved = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    const defaultStats = DEFAULT_SETTINGS.readingStats;
    const savedStats = saved.readingStats && typeof saved.readingStats === 'object' ? saved.readingStats : {};
    this.settings.readingStats = Object.assign({}, defaultStats, savedStats, {
      highlightCountsByArticle: Object.assign({}, savedStats.highlightCountsByArticle || {}),
      frozenDates: Array.isArray(savedStats.frozenDates) ? [...savedStats.frozenDates] : [],
      freezeAwardDates: Array.isArray(savedStats.freezeAwardDates) ? [...savedStats.freezeAwardDates] : [],
      xpReadKeys: Array.isArray(savedStats.xpReadKeys) ? [...savedStats.xpReadKeys] : [],
      xpSavedKeys: Array.isArray(savedStats.xpSavedKeys) ? [...savedStats.xpSavedKeys] : [],
      dailyNewsXpCount: Object.assign({}, savedStats.dailyNewsXpCount || {}),
      dailyBonusDates: Array.isArray(savedStats.dailyBonusDates) ? [...savedStats.dailyBonusDates] : []
    });
    if (!Array.isArray(this.settings.readIds)) this.settings.readIds = [];
    if (!Array.isArray(this.settings.bookmarkedArticles)) this.settings.bookmarkedArticles = [];
    if (!Array.isArray(this.settings.cachedArticles)) this.settings.cachedArticles = [];
    if (!this.settings.dailyReadLog || typeof this.settings.dailyReadLog !== 'object') {
      this.settings.dailyReadLog = {};
    }
    const stats = this.ensureReadingStats();
    // Backfill baseline stats cleanly if user already had readIds prior to rank system
    if (stats.xp === 0 && this.settings.readIds.length > 0 && stats.xpReadKeys.length === 0) {
      this.settings.readIds.forEach(k => {
        stats.xpReadKeys.push(k);
        const looksLikePaper = String(k).startsWith('arxiv:') || String(k).includes('portswigger:llm');
        if (looksLikePaper) {
          stats.totalPapersRead += 1;
          stats.xp += XP_RULES.paperRead;
        } else {
          stats.totalArticlesRead += 1;
          stats.xp += XP_RULES.newsRead;
        }
      });
      const info = this.getStreakInfo();
      stats.bestStreak = Math.max(stats.bestStreak, info.currentStreak);
    }
  }

  async saveSettings() {
    await this.enqueueSaveData();
    this.applyThemeAll();
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC);
    for (const leaf of leaves) {
      if (leaf.view && typeof leaf.view.startRotatorTimer === 'function') {
        leaf.view.startRotatorTimer();
        if (typeof leaf.view.recalculateRanks === 'function') {
          leaf.view.recalculateRanks();
        }
        if (typeof leaf.view.rebuildFilterTabs === 'function') {
          leaf.view.rebuildFilterTabs();
        }
      }
    }
  }
}

class CyberSecPulseView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.articles = [];
    this.filteredArticles = [];
    this.activeFilter = 'all';
    this.activeSource = 'all';
    this.onlyUnread = false;
    this.isFeedExpanded = false; // Minimalist by default; user expands full list on demand
    this.sortBy = this.plugin.settings.defaultSortBy || 'rank'; // 'rank' or 'date'
    this.searchQuery = '';
    this.isLoading = false;

    // Sequential rotator state
    this.currentIndex = 0;
    this.isPaused = false;
    this.isHovered = false;
    this.progress = 0;
    this.timerInterval = null;
    this.isClosed = false;
    this.showKeyHelp = false;
    this.activeFilterIds = [];
  }

  getViewType() {
    return VIEW_TYPE_CYBERSEC;
  }

  getDisplayText() {
    return 'CyberSec Pulse';
  }

  getIcon() {
    return 'shield';
  }

  async onOpen() {
    this.isClosed = false;
    this.buildUI();
    // Instant Offline Cache Hydration (0ms perceived load)
    const cached = this.plugin.getCachedArticles();
    if (cached.length > 0) {
      this.articles = cached;
      this.rebuildFilterTabs();
      this.filterAndRender();
    }
    this.startRotatorTimer();
    await this.fetchAllFeeds();
  }

  onClose() {
    this.isClosed = true;
    this.stopRotatorTimer();
    return super.onClose();
  }

  buildUI() {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass('cybersec-pulse-container');
    container.tabIndex = -1;
    this.panelContainer = container;
    applyThemeToElement(container, this.plugin.settings);

    // Panel-scoped conflict-free keyboard shortcuts (only active when this panel is focused)
    this.registerDomEvent(container, 'keydown', (e) => this.handleKeydown(e));

    // 1. Signal Wire Minimalist Header (No fake LIVE badge, no monogram box)
    const header = container.createEl('div', { cls: 'cybersec-pulse-header' });
    const topBar = header.createEl('div', { cls: 'cybersec-pulse-topbar' });

    const brand = topBar.createEl('div', { cls: 'cybersec-pulse-brand' });
    const markWrap = brand.createEl('span', { cls: 'cybersec-pulse-mark' });
    setIcon(markWrap, 'activity');
    this.pulseMarkEl = markWrap;

    brand.createEl('span', { cls: 'cybersec-pulse-title', text: 'CyberSec Pulse' });

    // Header Right: Clickable Streak & Academic Rank Pill + Quiet Controls
    const controls = topBar.createEl('div', { cls: 'cybersec-pulse-controls' });

    this.dailyQuotaEl = controls.createEl('button', {
      cls: 'cybersec-streak-pill',
      attr: { type: 'button', 'aria-label': 'Reading streak and academic rank' }
    });
    this.dailyQuotaEl.onclick = () => {
      new ReadingProgressModal(this.app, this.plugin).open();
    };
    this.updateDailyQuotaBadge();

    // Sort Toggle Button (Priority vs Date)
    this.sortBtn = controls.createEl('button', {
      cls: 'cybersec-hn-btn cybersec-sort-btn',
      attr: { 'aria-label': 'Sort by priority or date' },
      text: this.sortBy === 'rank' ? 'Priority' : 'Date'
    });
    this.sortBtn.onclick = () => this.toggleSort();

    // Auto-advance toggle button
    this.pauseBtn = controls.createEl('button', {
      cls: 'cybersec-hn-btn cybersec-icon-btn',
      attr: { 'aria-label': 'Pause or resume auto-rotation' }
    });
    setIcon(this.pauseBtn, 'pause');
    this.pauseBtn.onclick = () => this.togglePause();

    // Refresh button
    const refreshBtn = controls.createEl('button', {
      cls: 'cybersec-hn-btn cybersec-icon-btn',
      attr: { 'aria-label': 'Refresh feeds' }
    });
    setIcon(refreshBtn, 'refresh-cw');
    refreshBtn.onclick = () => this.fetchAllFeeds();

    // Clean Primary Underline Filter Tabs
    this.subnavEl = header.createEl('div', { cls: 'cybersec-hn-subnav' });

    // 2. Search Bar + Compact Source Filter Dropdown
    const filterArea = container.createEl('div', { cls: 'cybersec-filter-area' });
    const searchBox = filterArea.createEl('div', { cls: 'cybersec-search-box' });
    const searchIcon = searchBox.createEl('span', { cls: 'cybersec-search-icon' });
    setIcon(searchIcon, 'search');

    this.searchInput = searchBox.createEl('input', {
      type: 'text',
      placeholder: 'Search CVE, source, keyword...',
      cls: 'cybersec-search-input'
    });

    this.searchClearBtn = searchBox.createEl('button', {
      cls: 'cybersec-search-clear',
      text: '×',
      attr: { 'aria-label': 'Clear search', type: 'button' }
    });

    const syncSearchClear = () => {
      this.searchClearBtn.toggleClass('is-visible', Boolean(this.searchInput.value));
    };

    this.searchClearBtn.onclick = () => {
      this.searchInput.value = '';
      this.searchQuery = '';
      syncSearchClear();
      this.filterAndRender();
      this.searchInput.focus();
    };

    this.registerDomEvent(this.searchInput, 'input', (e) => {
      this.searchQuery = e.target.value.toLowerCase().trim();
      if (this.searchQuery && !this.isFeedExpanded) {
        this.setFeedExpanded(true);
      }
      syncSearchClear();
      this.filterAndRender();
    });

    this.registerDomEvent(this.searchInput, 'keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (this.searchInput.value) {
          this.searchInput.value = '';
          this.searchQuery = '';
          syncSearchClear();
          this.filterAndRender();
        }
        this.searchInput.blur();
        if (this.panelContainer) this.panelContainer.focus();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.searchInput.blur();
        if (this.panelContainer) this.panelContainer.focus();
      }
    });

    this.sourceSelectEl = filterArea.createEl('select', {
      cls: 'dropdown cybersec-source-select',
      attr: { 'aria-label': 'Filter by source' }
    });
    this.registerDomEvent(this.sourceSelectEl, 'change', () => {
      this.setSource(this.sourceSelectEl.value);
    });

    this.rebuildFilterTabs();

    // 3. Lead / Spotlight Story
    this.rotatorWrapper = container.createEl('div', { cls: 'cybersec-rotator-wrapper' });

    this.registerDomEvent(this.rotatorWrapper, 'mouseenter', () => {
      this.isHovered = true;
    });
    this.registerDomEvent(this.rotatorWrapper, 'mouseleave', () => {
      this.isHovered = false;
    });

    this.progressTrack = this.rotatorWrapper.createEl('div', { cls: 'cybersec-progress-track' });
    this.progressBar = this.progressTrack.createEl('div', { cls: 'cybersec-progress-bar' });
    this.rotatorCard = this.rotatorWrapper.createEl('div', { cls: 'cybersec-rotator-card' });

    // 4. Collapsible Wire List Header Bar (Collapsed by default for minimalist view)
    const wireHeader = container.createEl('div', { cls: 'cybersec-wire-header is-collapsible' });
    const wireToggleBtn = wireHeader.createEl('button', {
      cls: 'cybersec-wire-toggle-btn',
      attr: { type: 'button', 'aria-label': 'Expand or collapse full feed list (l)' }
    });
    this.wireChevronEl = wireToggleBtn.createSpan({ cls: 'cybersec-wire-chevron' });
    setIcon(this.wireChevronEl, 'chevron-right');
    this.wireTitleEl = wireToggleBtn.createSpan({ text: 'Feed' });
    wireToggleBtn.onclick = () => this.toggleFeedExpanded();

    const wireHeaderRight = wireHeader.createEl('div', { cls: 'cybersec-wire-header-right' });
    this.unreadToggleBtn = wireHeaderRight.createEl('button', {
      cls: 'cybersec-unread-toggle',
      text: 'Unread',
      attr: { type: 'button', 'aria-label': 'Show unread items only (u)' }
    });
    this.unreadToggleBtn.onclick = (e) => {
      e.stopPropagation();
      this.toggleOnlyUnread();
    };
    this.wireCountEl = wireHeaderRight.createEl('span', { cls: 'cybersec-wire-count', text: '0 items' });
    this.wireCountEl.onclick = () => this.toggleFeedExpanded();

    // 5. Wire Stream List (Expandable on demand)
    this.wireList = container.createEl('div', { cls: 'cybersec-wire-list is-collapsed' });

    // 6. Quiet Keybind Footer
    this.keyFooter = container.createEl('div', { cls: 'cybersec-key-footer' });
    this.renderKeyFooter();
  }

  setFeedExpanded(expanded) {
    this.isFeedExpanded = Boolean(expanded);
    if (this.wireList) {
      this.wireList.toggleClass('is-collapsed', !this.isFeedExpanded);
    }
    if (this.wireChevronEl) {
      setIcon(this.wireChevronEl, this.isFeedExpanded ? 'chevron-down' : 'chevron-right');
    }
  }

  toggleFeedExpanded() {
    this.setFeedExpanded(!this.isFeedExpanded);
  }

  renderKeyFooter() {
    if (!this.keyFooter) return;
    this.keyFooter.empty();

    if (this.showKeyHelp) {
      const grid = this.keyFooter.createEl('div', { cls: 'cybersec-key-help-grid' });
      const items = [
        ['j / k', 'nav'],
        ['Enter / o', 'read'],
        ['s', 'clip'],
        ['b', 'read later'],
        ['m', 'mark read'],
        ['u', 'unread'],
        ['l', 'toggle list'],
        ['v', 'source'],
        ['/', 'search'],
        ['1–5', 'tabs'],
        ['r', 'refresh'],
        ['p', 'pause'],
        ['?', 'close']
      ];
      items.forEach(([key, label]) => {
        const cell = grid.createEl('span', { cls: 'cybersec-key-item' });
        cell.createEl('kbd', { text: key });
        cell.createSpan({ text: ` ${label}` });
      });
    } else {
      const bar = this.keyFooter.createEl('div', { cls: 'cybersec-key-compact' });
      bar.createSpan({ text: 'j/k nav · Enter read · s clip · b later · l list · / search' });
      const helpBtn = bar.createEl('button', {
        cls: 'cybersec-key-toggle',
        text: '?',
        attr: { 'aria-label': 'Show keyboard shortcuts' }
      });
      helpBtn.onclick = (e) => {
        e.stopPropagation();
        this.showKeyHelp = !this.showKeyHelp;
        this.renderKeyFooter();
      };
    }
  }

  openCurrentInReader() {
    const article = this.filteredArticles[this.currentIndex];
    if (article) {
      new ArticleReaderModal(this.app, this.plugin, article).open();
    }
  }

  async toggleCurrentRead() {
    const article = this.filteredArticles[this.currentIndex];
    if (!article) return;
    const isRead = this.plugin.isArticleRead(article);
    await this.plugin.markArticleRead(article, !isRead);
  }

  async saveOrOpenCurrent() {
    const article = this.filteredArticles[this.currentIndex];
    if (!article) return;
    if (isArticleSaved(this.app, this.plugin, article)) {
      const file = this.app.vault.getAbstractFileByPath(getArticleNotePath(this.plugin, article));
      if (file) this.app.workspace.getLeaf(false).openFile(file);
      return;
    }
    const res = await saveArticleAsNote(this.app, this.plugin, article);
    if (res && res.success) {
      this.renderCurrentArticle();
      this.renderWireList();
    }
  }

  handleKeydown(e) {
    // 1. NEVER intercept Obsidian modifier shortcuts (Ctrl/Cmd/Alt)
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // 2. NEVER intercept while typing in an input, textarea, or CodeMirror editor
    const target = e.target;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable ||
        (typeof target.closest === 'function' && target.closest('.cm-editor')))
    ) {
      return;
    }

    // 3. NEVER intercept if a modal is open or this view is not the active Obsidian view
    if (document.querySelector('.modal-container')) return;
    if (this.app.workspace.getActiveViewOfType(CyberSecPulseView) !== this) return;

    const key = e.key;
    if (key === 'j' || key === 'ArrowDown') {
      e.preventDefault();
      this.nextArticle();
    } else if (key === 'k' || key === 'ArrowUp') {
      e.preventDefault();
      this.prevArticle();
    } else if (key === 'Enter' || key === 'o') {
      e.preventDefault();
      this.openCurrentInReader();
    } else if (key === 's') {
      e.preventDefault();
      this.saveOrOpenCurrent();
    } else if (key === 'm') {
      e.preventDefault();
      this.toggleCurrentRead();
    } else if (key === 'b') {
      e.preventDefault();
      this.toggleCurrentBookmark();
    } else if (key === 'u') {
      e.preventDefault();
      this.toggleOnlyUnread();
    } else if (key === 'l') {
      e.preventDefault();
      this.toggleFeedExpanded();
    } else if (key === 'v') {
      const article = this.filteredArticles[this.currentIndex];
      if (article && article.link) {
        e.preventDefault();
        openSafeExternalUrl(article.link);
      }
    } else if (key === '/') {
      e.preventDefault();
      if (this.searchInput) this.searchInput.focus();
    } else if (key === 'r') {
      e.preventDefault();
      this.fetchAllFeeds();
    } else if (key === 'p') {
      e.preventDefault();
      this.togglePause();
    } else if (key === '?') {
      e.preventDefault();
      this.showKeyHelp = !this.showKeyHelp;
      this.renderKeyFooter();
    } else if (/^[1-9]$/.test(key)) {
      const idx = parseInt(key, 10) - 1;
      if (this.activeFilterIds && this.activeFilterIds[idx]) {
        e.preventDefault();
        this.setFilter(this.activeFilterIds[idx]);
      }
    }
  }

  async toggleCurrentBookmark() {
    const article = this.filteredArticles[this.currentIndex];
    if (!article) return;
    const added = await this.plugin.toggleBookmark(article);
    new Notice(added ? 'CyberSec Pulse: Added to Read Later.' : 'CyberSec Pulse: Removed from Read Later.');
  }

  toggleOnlyUnread() {
    this.onlyUnread = !this.onlyUnread;
    if (this.unreadToggleBtn) {
      this.unreadToggleBtn.toggleClass('is-active', this.onlyUnread);
    }
    this.filterAndRender();
  }

  rebuildFilterTabs() {
    if (!this.subnavEl) return;
    this.subnavEl.empty();

    const hasWatchlist = this.plugin.getWatchlist().length > 0;
    const hasCustom = this.plugin.getCustomFeeds().length > 0;
    const bookmarkCount = Array.isArray(this.plugin.settings.bookmarkedArticles)
      ? this.plugin.settings.bookmarkedArticles.length
      : 0;

    // Primary view tabs
    const primaryTabs = [
      { id: 'all', label: 'All' },
      { id: 'must-read', label: 'Critical' },
      ...(hasWatchlist ? [{ id: 'watchlist', label: 'Watch' }] : []),
      { id: 'papers', label: 'Papers' },
      { id: 'bookmarks', label: bookmarkCount > 0 ? `Later (${bookmarkCount})` : 'Later' }
    ];

    this.chipButtons = {};
    this.activeFilterIds = primaryTabs.map(f => f.id);
    primaryTabs.forEach(f => {
      const item = this.subnavEl.createEl('button', {
        cls: `cybersec-hn-navlink ${this.activeFilter === f.id ? 'is-active' : ''}`,
        text: f.label
      });
      item.onclick = () => this.setFilter(f.id);
      this.chipButtons[f.id] = item;
    });

    // Populate compact Source dropdown (combinable with primary tabs!)
    if (this.sourceSelectEl) {
      this.sourceSelectEl.empty();
      const sourceOptions = [
        { id: 'all', label: 'All sources' },
        ...(this.isFeedEnabled('cisa') ? [{ id: 'cisa', label: 'CISA KEV' }] : []),
        ...(this.isFeedEnabled('portswigger') ? [{ id: 'portswigger', label: 'PortSwigger' }] : []),
        ...(this.isFeedEnabled('bleeping') ? [{ id: 'bleeping', label: 'Bleeping' }] : []),
        ...(this.isFeedEnabled('thn') ? [{ id: 'thn', label: 'THN' }] : []),
        ...(this.isFeedEnabled('netsec') ? [{ id: 'netsec', label: 'r/netsec · Krebs' }] : []),
        ...(this.isFeedEnabled('usom') ? [{ id: 'usom', label: 'USOM · CISA Adv.' }] : []),
        ...(this.isFeedEnabled('arxiv') ? [{ id: 'arxiv', label: 'arXiv cs.CR' }] : []),
        ...(this.isFeedEnabled('arxiv-ai') ? [{ id: 'arxiv-ai', label: 'arXiv cs.AI' }] : []),
        ...(this.isFeedEnabled('arxiv-ni') ? [{ id: 'arxiv-ni', label: 'arXiv cs.NI' }] : []),
        ...(this.isFeedEnabled('arxiv-lg') ? [{ id: 'arxiv-lg', label: 'arXiv cs.LG' }] : []),
        ...(hasCustom ? [{ id: 'custom', label: 'All Custom RSS' }, ...this.plugin.getCustomFeeds().map(cf => ({ id: cf.id, label: cf.name }))] : [])
      ];

      if (!sourceOptions.some(opt => opt.id === this.activeSource)) {
        this.activeSource = 'all';
      }

      sourceOptions.forEach(opt => {
        const optionEl = this.sourceSelectEl.createEl('option', {
          value: opt.id,
          text: opt.label
        });
        if (opt.id === this.activeSource) {
          optionEl.selected = true;
        }
      });

      this.sourceSelectEl.value = this.activeSource;
      this.sourceSelectEl.toggleClass('has-filter', this.activeSource !== 'all');
    }
  }

  updateDailyQuotaBadge() {
    if (!this.dailyQuotaEl) return;
    const streak = this.plugin.getStreakInfo();
    const rank = this.plugin.getReaderRankInfo();

    this.dailyQuotaEl.empty();
    this.dailyQuotaEl.toggleClass('is-done', streak.readToday);
    this.dailyQuotaEl.toggleClass('is-at-risk', !streak.readToday && streak.atRisk);

    const iconEl = this.dailyQuotaEl.createSpan({ cls: 'cybersec-streak-icon' });
    setIcon(iconEl, 'flame');

    this.dailyQuotaEl.createSpan({
      cls: 'cybersec-streak-days',
      text: `${streak.currentStreak}d`
    });

    this.dailyQuotaEl.createSpan({ cls: 'cybersec-streak-sep', text: '·' });

    this.dailyQuotaEl.createSpan({
      cls: 'cybersec-streak-rank',
      text: rank.current.title
    });

    const statusLine = streak.readToday
      ? `${streak.todayCount} read today`
      : streak.atRisk
        ? `Read 1 item today to keep your ${streak.currentStreak}-day streak`
        : 'No reads logged today yet';
    this.dailyQuotaEl.title = `${rank.current.title} (${rank.xp} pts) · Streak: ${streak.currentStreak}d · ${statusLine} (Click for details)`;
  }

  recalculateRanks() {
    const watchlist = this.plugin.getWatchlist();
    this.articles.forEach(a => {
      a.studentRank = calculateStudentRank(a, watchlist);
    });
    this.filterAndRender();
  }

  setFilter(filterId) {
    const primarySet = new Set(['all', 'watchlist', 'must-read', 'papers', 'bookmarks']);
    if (!primarySet.has(filterId)) {
      this.activeFilter = 'all';
      this.activeSource = filterId || 'all';
    } else {
      this.activeFilter = filterId;
      if (filterId === 'papers' || filterId === 'bookmarks') {
        this.activeSource = 'all';
      }
    }

    if (this.chipButtons) {
      Object.values(this.chipButtons).forEach(b => b.removeClass('is-active'));
      if (this.chipButtons[this.activeFilter]) {
        this.chipButtons[this.activeFilter].addClass('is-active');
      }
    }
    if (this.sourceSelectEl) {
      this.sourceSelectEl.value = this.activeSource;
      this.sourceSelectEl.toggleClass('has-filter', this.activeSource !== 'all');
    }

    this.updateWireHeaderTitle();
    this.filterAndRender();
  }

  setSource(sourceId) {
    this.activeSource = sourceId || 'all';
    if (this.activeSource !== 'all' && this.activeFilter === 'papers' && !this.activeSource.startsWith('arxiv')) {
      this.activeFilter = 'all';
      if (this.chipButtons) {
        Object.values(this.chipButtons).forEach(b => b.removeClass('is-active'));
        if (this.chipButtons.all) this.chipButtons.all.addClass('is-active');
      }
    }
    if (this.sourceSelectEl) {
      this.sourceSelectEl.value = this.activeSource;
      this.sourceSelectEl.toggleClass('has-filter', this.activeSource !== 'all');
    }
    this.updateWireHeaderTitle();
    this.filterAndRender();
  }

  updateWireHeaderTitle() {
    if (!this.wireTitleEl) return;
    const labelMap = {
      all: 'All Feed',
      watchlist: 'Watchlist',
      'must-read': 'Critical',
      papers: 'Papers',
      bookmarks: 'Read Later'
    };
    const sourceMap = Object.create(null);
    Object.assign(sourceMap, {
      cisa: 'CISA KEV',
      portswigger: 'PortSwigger',
      bleeping: 'Bleeping',
      thn: 'THN',
      netsec: 'r/netsec · Krebs',
      usom: 'USOM · CISA Adv.',
      arxiv: 'arXiv cs.CR',
      'arxiv-ai': 'arXiv cs.AI',
      'arxiv-ni': 'arXiv cs.NI',
      'arxiv-lg': 'arXiv cs.LG',
      custom: 'All Custom RSS'
    });
    this.plugin.getCustomFeeds().forEach(cf => {
      sourceMap[cf.id] = cf.name;
    });
    const parts = [];
    if (this.activeFilter !== 'all' || this.activeSource === 'all') {
      parts.push(labelMap[this.activeFilter] || this.activeFilter);
    }
    if (this.activeSource && this.activeSource !== 'all') {
      parts.push(sourceMap[this.activeSource] || this.activeSource.toUpperCase());
    }
    parts.push(this.sortBy === 'rank' ? 'Priority' : 'Date');
    this.wireTitleEl.setText(parts.join(' · '));
  }

  toggleSort() {
    this.sortBy = this.sortBy === 'rank' ? 'date' : 'rank';
    if (this.sortBtn) {
      this.sortBtn.setText(this.sortBy === 'rank' ? 'Priority' : 'Date');
    }
    this.updateWireHeaderTitle();
    this.filterAndRender();
  }

  // --- Rotator Engine ---
  startRotatorTimer() {
    this.stopRotatorTimer();
    const intervalMs = (this.plugin.settings.rotationIntervalSec || 300) * 1000;
    const stepMs = 200;
    const increment = 100 / (intervalMs / stepMs);

    this.timerInterval = setInterval(() => {
      if (this.isPaused || this.isHovered || this.filteredArticles.length <= 1) {
        return;
      }

      this.progress += increment;
      if (this.progress >= 100) {
        this.progress = 0;
        this.nextArticle();
      } else {
        if (this.progressBar) {
          this.progressBar.style.width = `${Math.min(this.progress, 100)}%`;
        }
      }
    }, stepMs);
  }

  stopRotatorTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  togglePause() {
    this.isPaused = !this.isPaused;
    if (this.isPaused) {
      setIcon(this.pauseBtn, 'play');
      this.progressBar?.addClass('is-paused');
    } else {
      setIcon(this.pauseBtn, 'pause');
      this.progressBar?.removeClass('is-paused');
    }
    this.updateStatusBadge();
  }

  updateStatusBadge() {
    if (this.pulseMarkEl) {
      this.pulseMarkEl.toggleClass('is-syncing', Boolean(this.isLoading));
    }
  }

  nextArticle() {
    if (this.filteredArticles.length === 0) return;
    this.currentIndex = (this.currentIndex + 1) % this.filteredArticles.length;
    this.progress = 0;
    if (this.progressBar) this.progressBar.style.width = '0%';
    this.renderCurrentArticle();
    this.highlightActiveWireRow();
  }

  prevArticle() {
    if (this.filteredArticles.length === 0) return;
    this.currentIndex = (this.currentIndex - 1 + this.filteredArticles.length) % this.filteredArticles.length;
    this.progress = 0;
    if (this.progressBar) this.progressBar.style.width = '0%';
    this.renderCurrentArticle();
    this.highlightActiveWireRow();
  }

  selectArticleByIndex(idx) {
    if (idx < 0 || idx >= this.filteredArticles.length) return;
    this.currentIndex = idx;
    this.progress = 0;
    if (this.progressBar) this.progressBar.style.width = '0%';
    this.renderCurrentArticle();
    this.highlightActiveWireRow();
  }

  // --- Rendering ---
  renderCurrentArticle() {
    this.rotatorCard.empty();

    if (this.filteredArticles.length === 0) {
      this.rotatorWrapper.removeClass('is-critical');
      const emptyEl = this.rotatorCard.createEl('div', { cls: 'cybersec-wire-empty' });
      emptyEl.setText(this.isLoading ? 'Loading intelligence feeds...' : 'No items match the current filter.');
      return;
    }

    const article = this.filteredArticles[this.currentIndex];
    if (!article) return;

    const watchlist = this.plugin.getWatchlist();
    const rank = article.studentRank || calculateStudentRank(article, watchlist);
    const maxEpss = getArticleMaxEpss(article);
    const isCritical = rank.score >= 8.5 || (maxEpss && maxEpss.epss >= 30);
    const isRead = this.plugin.isArticleRead(article);
    const isSaved = isArticleSaved(this.app, this.plugin, article);
    const isBookmarked = this.plugin.isArticleBookmarked(article);

    this.rotatorWrapper.toggleClass('is-critical', Boolean(isCritical));

    // 1. Top Meta Line: Tabular Score · Source · Time | Counter & Nav
    const meta = this.rotatorCard.createEl('div', { cls: 'cybersec-rotator-meta' });
    const metaLeft = meta.createEl('div', { cls: 'cybersec-rotator-meta-left' });

    const scoreEl = metaLeft.createEl('span', {
      cls: `cybersec-score-num ${isCritical ? 'is-critical' : ''}`,
      text: rank.score.toFixed(1)
    });
    scoreEl.title = `Priority score: ${rank.score}/10 (${rank.tierLabel})`;

    metaLeft.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
    metaLeft.createEl('span', { cls: 'cybersec-meta-source', text: article.source });

    const timeStr = formatRelativeTime(article.date);
    if (timeStr) {
      metaLeft.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
      metaLeft.createEl('span', { cls: 'cybersec-timestamp', text: timeStr });
    }

    const nav = meta.createEl('div', { cls: 'cybersec-rotator-nav' });
    nav.createEl('span', {
      cls: 'cybersec-counter',
      text: `${this.currentIndex + 1}/${this.filteredArticles.length}`
    });

    const prevBtn = nav.createEl('button', {
      cls: 'cybersec-rotator-btn',
      attr: { 'aria-label': 'Previous' }
    });
    setIcon(prevBtn, 'chevron-left');
    prevBtn.onclick = (e) => { e.stopPropagation(); this.prevArticle(); };

    const nextBtn = nav.createEl('button', {
      cls: 'cybersec-rotator-btn',
      attr: { 'aria-label': 'Next' }
    });
    setIcon(nextBtn, 'chevron-right');
    nextBtn.onclick = (e) => { e.stopPropagation(); this.nextArticle(); };

    // 2. Headline
    const titleEl = this.rotatorCard.createEl('h4', {
      cls: `cybersec-rotator-title ${isRead ? 'is-read' : ''}`,
      text: article.title
    });
    titleEl.onclick = () => {
      new ArticleReaderModal(this.app, this.plugin, article).open();
    };

    // 3. Quiet Analysis Line
    if (rank.reason) {
      this.rotatorCard.createEl('div', {
        cls: 'cybersec-analysis-line',
        text: rank.reason
      });
    }

    // 4. Excerpt
    if (article.description) {
      this.rotatorCard.createEl('p', {
        cls: 'cybersec-rotator-desc',
        text: article.description
      });
    }

    // 5. Inline Intelligence Strip (CVE + Live EPSS Meter + MITRE + Watchlist Tokens + Cluster)
    const watchMatches = rank.watchMatches || [];
    const mitreList = this.plugin.settings.enableMitreMapping !== false ? (rank.mitre || []) : [];
    const relatedCount = Array.isArray(article.relatedSources) ? article.relatedSources.length : 0;
    const articleCves = Array.isArray(article.cves) ? article.cves : [];

    if (articleCves.length > 0 || watchMatches.length > 0 || mitreList.length > 0 || relatedCount > 0) {
      const intelStrip = this.rotatorCard.createEl('div', { cls: 'cybersec-intel-strip' });

      articleCves.slice(0, 2).forEach(cve => {
        intelStrip.createEl('span', { cls: 'cybersec-cve-tag', text: cve });
      });

      if (maxEpss) {
        const epssWrap = intelStrip.createEl('span', {
          cls: 'cybersec-epss-inline',
          attr: { title: `FIRST.org EPSS 30-day exploit probability · Percentile ${maxEpss.percentile}%` }
        });
        epssWrap.createEl('span', { text: `EPSS ${maxEpss.epss}%` });
        const track = epssWrap.createEl('span', { cls: 'cybersec-epss-track' });
        const fill = track.createEl('span', { cls: 'cybersec-epss-fill' });
        fill.style.width = `${Math.min(100, Math.max(4, maxEpss.epss))}%`;
      }

      if (mitreList.length > 0) {
        const m = mitreList[0];
        const mTag = intelStrip.createEl('span', { cls: 'cybersec-mitre-token', text: m.id });
        mTag.title = `MITRE ATT&CK: ${m.id} — ${m.name}`;
      }

      watchMatches.slice(0, 2).forEach(kw => {
        intelStrip.createEl('span', { cls: 'cybersec-watch-token', text: kw });
      });

      if (relatedCount > 0) {
        intelStrip.createEl('span', {
          cls: 'cybersec-cluster-token',
          text: `+${relatedCount} sources`
        });
      }
    }

    // 6. Clean Footer Actions
    const footer = this.rotatorCard.createEl('div', { cls: 'cybersec-rotator-footer' });

    const leftActions = footer.createEl('div', { cls: 'cybersec-action-links' });
    const readBtn = leftActions.createEl('button', { cls: 'cybersec-hn-action-btn is-primary', text: 'Read' });
    readBtn.onclick = () => {
      new ArticleReaderModal(this.app, this.plugin, article).open();
    };

    const readToggleBtn = leftActions.createEl('button', {
      cls: `cybersec-hn-action-btn ${isRead ? 'is-muted' : ''}`,
      text: isRead ? 'Read ✓' : 'Mark read'
    });
    readToggleBtn.onclick = async (e) => {
      e.stopPropagation();
      await this.plugin.markArticleRead(article, !isRead);
    };

    const rightActions = footer.createEl('div', { cls: 'cybersec-action-links' });

    const bmBtn = rightActions.createEl('button', {
      cls: `cybersec-hn-action-btn cybersec-bm-btn ${isBookmarked ? 'is-bookmarked' : ''}`,
      attr: { 'aria-label': isBookmarked ? 'Remove from Read Later' : 'Add to Read Later' }
    });
    setIcon(bmBtn, 'bookmark');
    bmBtn.title = isBookmarked ? 'In Read Later (click to remove)' : 'Save to Read Later (b)';
    bmBtn.onclick = async (e) => {
      e.stopPropagation();
      await this.plugin.toggleBookmark(article);
    };

    const saveBtn = rightActions.createEl('button', {
      cls: `cybersec-hn-action-btn ${isSaved ? 'is-saved' : ''}`
    });
    const saveText = saveBtn.createSpan({ text: isSaved ? 'Saved' : 'Clip' });
    saveBtn.onclick = async (e) => {
      e.stopPropagation();
      if (saveBtn.hasClass('is-saved')) {
        const file = this.app.vault.getAbstractFileByPath(getArticleNotePath(this.plugin, article));
        if (file) {
          this.app.workspace.getLeaf(false).openFile(file);
        }
        return;
      }
      saveText.setText('Saving...');
      const res = await saveArticleAsNote(this.app, this.plugin, article);
      if (res && res.success) {
        saveBtn.addClass('is-saved');
        saveText.setText('Saved');
        this.renderWireList();
      } else {
        saveText.setText('Clip');
      }
    };

    if (article.pdfLink) {
      const pdfAlreadySaved = isPaperPdfSaved(this.app, this.plugin, article);
      const pdfBtn = rightActions.createEl('button', {
        cls: `cybersec-hn-action-btn ${pdfAlreadySaved ? 'is-saved' : ''}`,
        text: pdfAlreadySaved ? 'PDF ✓' : 'PDF'
      });
      pdfBtn.title = pdfAlreadySaved
        ? 'Open local PDF in Obsidian'
        : 'Download PDF to vault and open in Obsidian';
      let isDownloadingPdf = false;
      pdfBtn.onclick = async (e) => {
        e.stopPropagation();
        if (isDownloadingPdf) return;
        isDownloadingPdf = true;
        const prevText = pdfBtn.getText();
        pdfBtn.setText(pdfBtn.hasClass('is-saved') ? 'Opening...' : 'Saving PDF...');
        try {
          const res = await openPaperPdfInObsidian(this.app, this.plugin, article);
          if (res && res.success) {
            pdfBtn.addClass('is-saved');
            pdfBtn.setText('PDF ✓');
          } else {
            pdfBtn.setText(prevText);
          }
        } finally {
          isDownloadingPdf = false;
        }
      };
    }

    const extBtn = rightActions.createEl('button', {
      cls: 'cybersec-hn-action-btn',
      text: 'Source'
    });
    extBtn.onclick = () => openSafeExternalUrl(article.link);
  }

  renderWireList() {
    this.wireList.empty();
    this.updateWireHeaderTitle();

    const unreadCount = this.filteredArticles.filter(a => !this.plugin.isArticleRead(a)).length;
    this.wireCountEl.setText(`${this.filteredArticles.length} items · ${unreadCount} new`);

    if (this.filteredArticles.length === 0) {
      const emptyEl = this.wireList.createEl('div', { cls: 'cybersec-wire-empty' });
      emptyEl.setText(this.isLoading ? 'Loading intelligence feeds...' : 'No items found.');
      return;
    }

    this.wireRowEls = [];
    const watchlist = this.plugin.getWatchlist();

    this.filteredArticles.forEach((article, index) => {
      const isSaved = isArticleSaved(this.app, this.plugin, article);
      const isRead = this.plugin.isArticleRead(article);
      const rank = article.studentRank || calculateStudentRank(article, watchlist);
      const maxEpss = getArticleMaxEpss(article);
      const isCritical = rank.score >= 8.5 || (maxEpss && maxEpss.epss >= 30);

      const row = this.wireList.createEl('div', {
        cls: `cybersec-wire-row ${index === this.currentIndex ? 'is-active' : ''} ${isCritical ? 'is-critical' : ''} ${isRead ? 'is-read' : ''}`
      });

      const leftCol = row.createEl('div', { cls: 'cybersec-row-left' });
      leftCol.createEl('span', {
        cls: `cybersec-row-score ${isCritical ? 'is-critical' : ''}`,
        text: rank.score.toFixed(1)
      });
      if (!isRead) {
        leftCol.createEl('span', { cls: 'cybersec-unread-dot' });
      }

      const body = row.createEl('div', { cls: 'cybersec-wire-body' });
      body.createEl('div', { cls: 'cybersec-wire-title', text: article.title });

      const meta = body.createEl('div', { cls: 'cybersec-hn-subtext' });
      meta.createEl('span', { text: article.source });

      const timeStr = formatRelativeTime(article.date);
      if (timeStr) {
        meta.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
        meta.createEl('span', { text: timeStr });
      }

      const rowCves = Array.isArray(article.cves) ? article.cves : [];
      if (rowCves.length > 0) {
        meta.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
        meta.createEl('span', { cls: 'cybersec-cve-tag', text: rowCves[0] });
      }

      if (maxEpss) {
        meta.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
        meta.createEl('span', { cls: 'cybersec-epss-text', text: `EPSS ${maxEpss.epss}%` });
      }

      const watchMatches = rank.watchMatches || [];
      if (watchMatches.length > 0) {
        meta.createEl('span', { cls: 'cybersec-watch-token', text: watchMatches[0] });
      }

      if (Array.isArray(article.relatedSources) && article.relatedSources.length > 0) {
        meta.createEl('span', {
          cls: 'cybersec-cluster-token',
          text: `+${article.relatedSources.length} sources`
        });
      }

      // Quick Bookmark + Save Buttons
      const isBookmarked = this.plugin.isArticleBookmarked(article);
      const wireAction = row.createEl('div', { cls: 'cybersec-wire-action' });
      const wireBmBtn = wireAction.createEl('button', {
        cls: `cybersec-hn-mini-btn ${isBookmarked ? 'is-bookmarked' : ''}`,
        attr: { 'aria-label': isBookmarked ? 'Remove from Read Later' : 'Read Later' }
      });
      setIcon(wireBmBtn, 'bookmark');
      wireBmBtn.onclick = async (e) => {
        e.stopPropagation();
        await this.plugin.toggleBookmark(article);
      };

      const wireSaveBtn = wireAction.createEl('button', {
        cls: `cybersec-hn-mini-btn ${isSaved ? 'is-saved' : ''}`,
        attr: { 'aria-label': isSaved ? 'Open saved note' : 'Clip note' },
        text: isSaved ? '✓' : '+'
      });

      wireSaveBtn.onclick = async (e) => {
        e.stopPropagation();
        if (wireSaveBtn.hasClass('is-saved')) {
          const file = this.app.vault.getAbstractFileByPath(getArticleNotePath(this.plugin, article));
          if (file) {
            this.app.workspace.getLeaf(false).openFile(file);
          }
          return;
        }

        wireSaveBtn.setText('…');
        const res = await saveArticleAsNote(this.app, this.plugin, article);
        if (res && res.success) {
          wireSaveBtn.addClass('is-saved');
          wireSaveBtn.setText('✓');
          if (index === this.currentIndex) {
            this.renderCurrentArticle();
          }
        } else {
          wireSaveBtn.setText('+');
        }
      };

      row.onclick = () => {
        this.selectArticleByIndex(index);
      };

      row.ondblclick = () => {
        new ArticleReaderModal(this.app, this.plugin, article).open();
      };

      this.wireRowEls.push(row);
    });
  }

  highlightActiveWireRow() {
    if (!this.wireRowEls) return;
    this.wireRowEls.forEach((row, idx) => {
      if (idx === this.currentIndex) {
        row.addClass('is-active');
        if (this.isFeedExpanded) {
          row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      } else {
        row.removeClass('is-active');
      }
    });
  }

  filterAndRender(preserveSelection = false) {
    const prevKey = preserveSelection && this.filteredArticles[this.currentIndex]
      ? this.plugin.getArticleKey(this.filteredArticles[this.currentIndex])
      : '';

    let filtered = this.activeFilter === 'bookmarks'
      ? this.plugin.getBookmarkedArticles()
      : [...this.articles];

    // Noise Reduction: Mute List filter (skip in user's explicit bookmarks)
    const muteList = this.plugin.getMuteList();
    if (muteList.length > 0 && this.activeFilter !== 'bookmarks') {
      filtered = filtered.filter(a => {
        const hay = `${a.title || ''} ${a.description || ''}`.toLowerCase();
        return !muteList.some(kw => hay.includes(kw.toLowerCase()));
      });
    }

    // Filter by selected intelligence source BEFORE CVE clustering so source-specific stories are never swallowed
    if (this.activeSource && this.activeSource !== 'all') {
      if (this.activeSource === 'custom') {
        filtered = filtered.filter(a => a.isCustom);
      } else {
        filtered = filtered.filter(a => a.sourceId === this.activeSource);
      }
    }

    // Cross-Source CVE Clustering / Deduplication
    if (this.plugin.settings.clusterByCVE !== false && this.activeFilter !== 'papers' && this.activeFilter !== 'bookmarks') {
      filtered = clusterArticlesByCVE(filtered);
    }

    // Filter by primary view (tier / watchlist / papers)
    if (this.activeFilter === 'must-read') {
      filtered = filtered.filter(a => a.studentRank && a.studentRank.score >= 8.5);
    } else if (this.activeFilter === 'watchlist') {
      filtered = filtered.filter(a => a.studentRank && Array.isArray(a.studentRank.watchMatches) && a.studentRank.watchMatches.length > 0);
    } else if (this.activeFilter === 'papers') {
      filtered = filtered.filter(a => a.isPaper || String(a.sourceId || '').startsWith('arxiv') || a.sourceId === 'papers');
    }

    // 1-Click Unread-Only Filter
    if (this.onlyUnread) {
      filtered = filtered.filter(a => !this.plugin.isArticleRead(a));
    }

    // Filter by search query
    if (this.searchQuery) {
      filtered = filtered.filter(a =>
        String(a.title || '').toLowerCase().includes(this.searchQuery) ||
        String(a.description || '').toLowerCase().includes(this.searchQuery) ||
        (a.source && a.source.toLowerCase().includes(this.searchQuery)) ||
        (a.studentRank && a.studentRank.reason.toLowerCase().includes(this.searchQuery)) ||
        (a.studentRank && Array.isArray(a.studentRank.watchMatches) && a.studentRank.watchMatches.some(w => w.toLowerCase().includes(this.searchQuery))) ||
        (Array.isArray(a.cves) && a.cves.some(c => String(c).toLowerCase().includes(this.searchQuery)))
      );
    }

    // Sort (NaN-safe timestamp comparison)
    const safeTs = (dateVal) => {
      const t = new Date(dateVal).getTime();
      return Number.isFinite(t) ? t : 0;
    };
    if (this.sortBy === 'rank') {
      filtered.sort((a, b) => {
        const scoreDiff = (b.studentRank?.score || 0) - (a.studentRank?.score || 0);
        if (scoreDiff !== 0) return scoreDiff;
        return safeTs(b.date) - safeTs(a.date);
      });
    } else {
      filtered.sort((a, b) => safeTs(b.date) - safeTs(a.date));
    }

    this.filteredArticles = filtered;
    if (prevKey) {
      const foundIdx = filtered.findIndex(a => this.plugin.getArticleKey(a) === prevKey);
      this.currentIndex = foundIdx >= 0 ? foundIdx : 0;
    } else {
      this.currentIndex = 0;
      this.progress = 0;
      if (this.progressBar) this.progressBar.style.width = '0%';
    }

    this.renderCurrentArticle();
    this.renderWireList();
  }

  // --- Fetch Feeds ---
  async fetchAllFeeds() {
    if (this.isLoading) return;
    this.isLoading = true;
    this.updateStatusBadge();

    const allArticles = [];
    const watchlist = this.plugin.getWatchlist();

    if (this.isFeedEnabled('papers')) {
      CURATED_PAPERS.forEach(p => {
        const paperItem = Object.assign({}, p, { cves: [...(p.cves || [])] });
        paperItem.studentRank = calculateStudentRank(paperItem, watchlist);
        allArticles.push(paperItem);
      });
    }

    let remoteCount = 0;
    const activeFeeds = [...FEEDS, ...this.plugin.getCustomFeeds()].filter(
      feed => feed.isCustom || this.isFeedEnabled(feed.id)
    );

    const BATCH_SIZE = 6;
    for (let i = 0; i < activeFeeds.length; i += BATCH_SIZE) {
      const batch = activeFeeds.slice(i, i + BATCH_SIZE);
      const settled = await Promise.allSettled(
        batch.map(async (feed) => {
          if (feed.type === 'json' && feed.id === 'cisa') {
            return await this.fetchCISA(feed, watchlist);
          } else if (feed.type === 'arxiv') {
            return await this.fetchArxiv(feed, watchlist);
          } else if (feed.type === 'rss') {
            return await this.fetchRSS(feed, watchlist);
          }
          return [];
        })
      );

      settled.forEach((result, idx) => {
        if (result.status === 'fulfilled' && Array.isArray(result.value)) {
          remoteCount += result.value.length;
          allArticles.push(...result.value);
        } else if (result.status === 'rejected') {
          console.warn(`[CyberSec Pulse] ${batch[idx].name} could not be reached:`, result.reason);
        }
      });
    }

    // Offline Fallback: if no remote feeds succeeded, preserve cached articles
    if (remoteCount === 0 && this.articles.length > 0) {
      this.isLoading = false;
      if (!this.isClosed) {
        this.updateStatusBadge();
        new Notice('CyberSec Pulse: Offline mode — showing cached feed.');
      }
      return;
    }

    this.articles = allArticles;
    this.isLoading = false;
    if (this.isClosed) return;
    this.updateStatusBadge();
    this.rebuildFilterTabs();
    this.filterAndRender(true);

    // Persist offline cache in background
    this.plugin.saveArticleCache(allArticles);

    // Non-blocking FIRST.org EPSS enrichment for detected CVEs
    if (this.plugin.settings.enableEpssEnrichment !== false) {
      this.enrichEpssInBackground();
    }

    // Auto-save incoming articles if enabled
    if (this.plugin.settings.autoSaveEnabled) {
      await this.saveAllArticles(this.articles, true);
    }
  }

  async enrichEpssInBackground() {
    const allCves = [];
    this.articles.forEach(a => {
      if (Array.isArray(a.cves)) allCves.push(...a.cves);
    });
    if (allCves.length === 0) return;

    await fetchEpssBatch(allCves);
    if (this.isClosed) return;
    const watchlist = this.plugin.getWatchlist();
    this.articles.forEach(a => {
      if (Array.isArray(a.cves) && a.cves.length > 0) {
        a.studentRank = calculateStudentRank(a, watchlist);
      }
    });
    this.filterAndRender(true);
  }

  async saveAllArticles(articlesToSave, isAuto = false) {
    if (!articlesToSave || articlesToSave.length === 0) {
      if (!isAuto) new Notice('No feed items available to clip.');
      return 0;
    }

    const qualified = isAuto
      ? [...articlesToSave]
          .filter(article => {
            if (this.plugin.settings.autoSaveOnlyCVE && (!Array.isArray(article.cves) || article.cves.length === 0)) {
              return false;
            }
            if (this.plugin.settings.autoSaveMinRank && (article.studentRank?.score || 0) < this.plugin.settings.autoSaveMinRank) {
              return false;
            }
            return true;
          })
          .sort((a, b) => (b.studentRank?.score || 0) - (a.studentRank?.score || 0))
      : articlesToSave;

    const limit = isAuto ? (this.plugin.settings.autoSaveLimit || 10) : Math.min(qualified.length, 30);
    let savedCount = 0;

    if (!isAuto) {
      new Notice(`Clipping up to ${Math.min(qualified.length, limit)} items to vault...`);
    }

    const targetList = qualified.slice(0, limit);
    for (const article of targetList) {
      const res = await saveArticleAsNote(this.app, this.plugin, article, true);
      if (res && res.success && !res.alreadyExists) savedCount++;
    }

    if (savedCount > 0) {
      new Notice(`CyberSec Pulse: Saved ${savedCount} new threat notes (${this.plugin.settings.saveFolder}).`);
    } else if (!isAuto) {
      new Notice('All selected items are already saved in your vault.');
    }
    return savedCount;
  }

  isFeedEnabled(feedId) {
    return this.plugin.isFeedEnabled(feedId);
  }

  async fetchArxiv(feed, watchlist = []) {
    return fetchAndParseArxivFeed(feed, this.plugin.settings.maxItemsPerFeed || 15, watchlist);
  }

  async fetchCISA(feed, watchlist = []) {
    const res = await requestUrl({ url: feed.url });
    const data = res.json;
    if (!data || !data.vulnerabilities) return [];

    const items = [...data.vulnerabilities]
      .sort((a, b) => String(b.dateAdded || '').localeCompare(String(a.dateAdded || '')))
      .slice(0, this.plugin.settings.maxItemsPerFeed || 15);
    return items.map(v => {
      const art = {
        id: v.cveID,
        title: `${v.cveID}: ${v.vulnerabilityName || v.shortDescription.substring(0, 70)}`,
        description: v.shortDescription + (v.requiredAction ? ` (Action: ${v.requiredAction})` : ''),
        link: `https://nvd.nist.gov/vuln/detail/${v.cveID}`,
        source: feed.name,
        sourceId: feed.id,
        sourceCode: feed.code,
        date: v.dateAdded,
        cves: [v.cveID]
      };
      art.studentRank = calculateStudentRank(art, watchlist);
      return art;
    });
  }

  async fetchRSS(feed, watchlist = []) {
    return fetchAndParseRssFeed(feed, this.plugin.settings.maxItemsPerFeed || 15, watchlist);
  }
}

function extractXmlLink(node) {
  const altLink = node.querySelector('link[rel="alternate"]')?.getAttribute('href');
  if (altLink) return altLink.trim();
  const linkNodes = Array.from(node.querySelectorAll('link'));
  for (const ln of linkNodes) {
    const txt = (ln.textContent || '').trim();
    if (txt && txt.startsWith('http')) return txt;
    const href = (ln.getAttribute('href') || '').trim();
    if (href && href.startsWith('http') && ln.getAttribute('rel') !== 'self') return href;
  }
  return '';
}

async function fetchAndParseArxivFeed(feed, maxItems = 15, watchlist = []) {
  const urls = [feed.url];
  if (feed.apiUrl) urls.push(feed.apiUrl);

  let entries = [];
  for (const url of urls) {
    const safeUrl = sanitizeExternalUrl(url, { requireHttps: true });
    if (!safeUrl) continue;
    try {
      const res = await requestUrl({ url: safeUrl, throw: false });
      if (!res || res.status < 200 || res.status >= 300 || !res.text || res.text.length > MAX_FEED_TEXT_BYTES) continue;
      const parser = new DOMParser();
      const xml = parser.parseFromString(res.text, 'text/xml');
      if (xml.querySelector('parsererror')) continue;
      const found = xml.querySelectorAll('item, entry');
      if (found && found.length > 0) {
        entries = found;
        break;
      }
    } catch (err) {
      console.warn(`[CyberSec Pulse] arXiv source failed (${url}):`, err);
    }
  }

  const items = [];
  const limit = Math.min(entries.length, maxItems || 15);
  for (let i = 0; i < limit; i++) {
    const entry = entries[i];
    const rawTitle = (entry.querySelector('title')?.textContent || 'Untitled Paper').replace(/\s+/g, ' ').trim();
    const rawLink = extractXmlLink(entry);
    const rawId = rawLink || (entry.querySelector('guid, id')?.textContent || '').trim();
    const idMatch = rawId.match(/(?:abs\/|arXiv\.org:)([0-9]+\.[0-9]+)(v\d+)?/i);
    const arxivId = idMatch ? idMatch[1] : '';
    const absLink = arxivId ? `https://arxiv.org/abs/${arxivId}` : rawLink;
    const pdfLink = arxivId ? `https://arxiv.org/pdf/${arxivId}` : '';
    const htmlLink = arxivId ? `https://arxiv.org/html/${arxivId}` : '';

    const rawSummary = (entry.querySelector('description, summary')?.textContent || '')
      .replace(/^arXiv:\S+\s+Announce Type:\s+\S+\s+Abstract:\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const cleanDesc = rawSummary.length > 220 ? rawSummary.substring(0, 220) + '...' : rawSummary;
    const pubDate = entry.querySelector('pubDate, published, updated')?.textContent?.trim() || new Date().toISOString();

    let authors = '';
    const dcCreator = entry.getElementsByTagName('dc:creator')[0]?.textContent?.trim();
    if (dcCreator) {
      authors = dcCreator.replace(/\s+/g, ' ');
    } else {
      const authorNodes = Array.from(entry.querySelectorAll('author name')).map(n => n.textContent.trim()).filter(Boolean);
      authors = authorNodes.length > 3 ? `${authorNodes.slice(0, 3).join(', ')} et al.` : authorNodes.join(', ');
    }

    const cveMatches = (rawTitle + ' ' + rawSummary).match(/CVE-\d{4}-\d{4,7}/gi) || [];
    const uniqueCVEs = [...new Set(cveMatches.map(c => c.toUpperCase()))];

    const art = {
      id: arxivId ? `arxiv:${arxivId}` : (absLink || rawTitle),
      arxivId,
      title: rawTitle,
      authors,
      description: cleanDesc,
      abstract: rawSummary,
      link: absLink,
      pdfLink,
      htmlLink,
      source: feed.name,
      sourceId: feed.id,
      sourceCode: feed.code,
      date: pubDate,
      cves: uniqueCVEs,
      isPaper: true
    };
    art.studentRank = calculateStudentRank(art, watchlist);
    items.push(art);
  }

  return items;
}

async function fetchAndParseRssFeed(feed, maxItems = 15, watchlist = []) {
  const attempts = [{ url: feed.url, sourceName: feed.name }];
  if (feed.fallbackUrl) {
    attempts.push({ url: feed.fallbackUrl, sourceName: feed.fallbackName || feed.name });
  }

  let itemNodes = [];
  let effectiveSource = feed.name;
  for (const attempt of attempts) {
    const safeUrl = sanitizeExternalUrl(attempt.url);
    if (!safeUrl) continue;
    try {
      const res = await requestUrl({ url: safeUrl, throw: false });
      if (!res || res.status < 200 || res.status >= 300 || !res.text || res.text.length > MAX_FEED_TEXT_BYTES) continue;
      // Reject HTML SPA pages pretending to be RSS (e.g., deprecated USOM endpoint)
      if (/^\s*<!doctype\s+html|^\s*<html[\s>]/i.test(res.text)) continue;
      const parser = new DOMParser();
      const xml = parser.parseFromString(res.text, 'text/xml');
      if (xml.querySelector('parsererror')) continue;
      const found = xml.querySelectorAll('item, entry');
      if (found && found.length > 0) {
        itemNodes = found;
        effectiveSource = attempt.sourceName;
        break;
      }
    } catch (err) {
      console.warn(`[CyberSec Pulse] RSS source failed (${attempt.url}):`, err);
    }
  }

  const items = [];
  const limit = Math.min(itemNodes.length, maxItems || 15);
  for (let i = 0; i < limit; i++) {
    const node = itemNodes[i];
    const title = node.querySelector('title')?.textContent?.trim() || 'Untitled';
    const link = extractXmlLink(node);

    const rawDesc = node.querySelector('description, summary, content')?.textContent?.trim() || '';
    const cleanDesc = sanitizeSnippet(rawDesc, 180);

    const pubDate = node.querySelector('pubDate, published, updated, dc\\:date')?.textContent?.trim() || new Date().toISOString();

    const cveMatches = (title + ' ' + rawDesc).match(/CVE-\d{4}-\d{4,7}/gi) || [];
    const uniqueCVEs = [...new Set(cveMatches.map(c => c.toUpperCase()))];

    const art = {
      id: link || title,
      title,
      description: cleanDesc,
      link,
      source: effectiveSource,
      sourceId: feed.id,
      sourceCode: feed.code,
      isCustom: Boolean(feed.isCustom),
      date: pubDate,
      cves: uniqueCVEs
    };
    art.studentRank = calculateStudentRank(art, watchlist);
    items.push(art);
  }

  return items;
}

// Helper: Check if article is already saved in Vault
function isArticleSaved(app, plugin, article) {
  if (!article || !article.title) return false;
  return app.vault.getAbstractFileByPath(getArticleNotePath(plugin, article)) !== null;
}

function getPaperPdfPath(plugin, article) {
  const folderPath = normalizePath(plugin.settings.papersFolder || 'CyberSec Pulse/Papers');
  const safeId = sanitizeSafeFilename(String(article?.arxivId || '').replace(/[\\/]/g, '_'), 32, '');
  const safeTitle = sanitizeSafeFilename(article?.title, 55, 'paper');
  const fileName = safeId ? `${safeId} - ${safeTitle}.pdf` : `${safeTitle}.pdf`;
  return normalizePath(`${folderPath}/${fileName}`);
}

function isPaperPdfSaved(app, plugin, article) {
  if (!article || !article.pdfLink) return false;
  return Boolean(app.vault.getAbstractFileByPath(getPaperPdfPath(plugin, article)));
}

function isValidPdfBuffer(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 1024) return false;
  const headerLen = Math.min(arrayBuffer.byteLength, 32);
  const bytes = new Uint8Array(arrayBuffer, 0, headerLen);
  for (let i = 0; i <= bytes.length - 5; i++) {
    if (
      bytes[i] === 0x25 &&     // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d    // -
    ) {
      return true;
    }
  }
  return false;
}

async function openPaperPdfInObsidian(app, plugin, article, onOpened = null) {
  if (!article || !article.pdfLink) {
    new Notice('CyberSec Pulse: No PDF link available for this item.');
    return { success: false };
  }

  const folderPath = normalizePath(plugin.settings.papersFolder || 'CyberSec Pulse/Papers');
  const filePath = getPaperPdfPath(plugin, article);

  try {
    const existing = app.vault.getAbstractFileByPath(filePath);
    if (existing) {
      if (!plugin.isArticleRead(article)) {
        await plugin.markArticleRead(article, true);
      }
      await app.workspace.getLeaf('tab').openFile(existing);
      if (typeof onOpened === 'function') onOpened(existing);
      return { success: true, cached: true, file: existing, filePath };
    }

    new Notice('CyberSec Pulse: Downloading arXiv PDF to vault...');

    const candidates = [article.pdfLink];
    if (!article.pdfLink.toLowerCase().endsWith('.pdf')) {
      candidates.push(`${article.pdfLink}.pdf`);
    }

    let pdfBuffer = null;
    for (const url of candidates) {
      const safePdfUrl = sanitizeExternalUrl(url, { requireHttps: true });
      if (!safePdfUrl) continue;
      try {
        const res = await requestUrl({ url: safePdfUrl, method: 'GET', throw: false });
        if (
          res &&
          res.status >= 200 &&
          res.status < 300 &&
          res.arrayBuffer &&
          res.arrayBuffer.byteLength <= MAX_PDF_BYTES &&
          isValidPdfBuffer(res.arrayBuffer)
        ) {
          pdfBuffer = res.arrayBuffer;
          break;
        }
      } catch (fetchErr) {
        console.warn('[CyberSec Pulse] PDF fetch attempt failed:', safePdfUrl, fetchErr);
      }
    }

    if (!pdfBuffer) {
      new Notice('CyberSec Pulse: Failed to download valid PDF from arXiv.');
      return { success: false };
    }

    await ensureFolderExists(app, folderPath);
    let pdfFile = app.vault.getAbstractFileByPath(filePath);
    if (!pdfFile) {
      pdfFile = await app.vault.createBinary(filePath, pdfBuffer);
    }

    if (!plugin.isArticleRead(article)) {
      await plugin.markArticleRead(article, true);
    }

    await app.workspace.getLeaf('tab').openFile(pdfFile);
    if (typeof onOpened === 'function') onOpened(pdfFile);
    new Notice(`CyberSec Pulse: Saved & opened PDF (${pdfFile.name})`);
    return { success: true, cached: false, file: pdfFile, filePath };
  } catch (err) {
    console.error('[CyberSec Pulse] Error opening PDF in Obsidian:', err);
    new Notice('CyberSec Pulse: Could not save or open PDF in Obsidian.');
    return { success: false, error: err };
  }
}

// Reading Streak & Academic Reader Rank Modal
class ReadingProgressModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('cybersec-reader-modal', 'cybersec-progress-modal');
    applyThemeToElement(contentEl, this.plugin.settings);

    const stats = this.plugin.ensureReadingStats();
    const streak = this.plugin.getStreakInfo();
    const rank = this.plugin.getReaderRankInfo();

    // 1. Header: Rank Title + Hoverable Rank Ladder Badge
    const head = contentEl.createEl('div', { cls: 'cybersec-progress-head' });
    const titleGroup = head.createEl('div', { cls: 'cybersec-progress-title-group' });
    titleGroup.createEl('h2', { cls: 'cybersec-progress-rank-name', text: rank.current.title });
    titleGroup.createEl('div', { cls: 'cybersec-progress-rank-desc', text: rank.current.desc });

    const levelMeta = head.createEl('div', { cls: 'cybersec-progress-level-meta' });
    levelMeta.createEl('span', { cls: 'cybersec-progress-xp', text: `${rank.xp} pts` });

    // Hoverable "Tier X/8" Pill -> reveals all 8 Academic Reader Tiers on hover/focus
    const rankHoverWrap = levelMeta.createEl('div', { cls: 'cybersec-rank-hover-wrap', attr: { tabindex: '0' } });
    const rankTrigger = rankHoverWrap.createEl('span', { cls: 'cybersec-rank-hover-trigger' });
    rankTrigger.createSpan({ text: `Tier ${rank.current.level}/${rank.totalRanks}` });
    const infoIcon = rankTrigger.createSpan({ cls: 'cybersec-rank-hover-icon' });
    setIcon(infoIcon, 'chevron-down');

    const rankPopover = rankHoverWrap.createEl('div', { cls: 'cybersec-rank-popover' });
    rankPopover.createEl('div', { cls: 'cybersec-rank-popover-head', text: 'Academic Reader Tiers' });
    const popoverList = rankPopover.createEl('div', { cls: 'cybersec-rank-ladder' });
    READER_RANKS.forEach(r => {
      const isReached = rank.xp >= r.minXp;
      const isCurrent = r.level === rank.current.level;
      const row = popoverList.createEl('div', {
        cls: `cybersec-rank-row ${isCurrent ? 'is-current' : ''} ${isReached ? 'is-reached' : ''}`
      });
      row.createEl('span', { cls: 'cybersec-rank-num', text: `${r.level}` });
      const info = row.createEl('div', { cls: 'cybersec-rank-info' });
      info.createEl('span', { cls: 'cybersec-rank-title', text: r.title });
      info.createEl('span', { cls: 'cybersec-rank-sub', text: r.desc });
      row.createEl('span', { cls: 'cybersec-rank-req', text: `${r.minXp}p` });
    });

    // 2. Progress Bar to Next Rank
    const barWrap = contentEl.createEl('div', { cls: 'cybersec-progress-bar-wrap' });
    const barTrack = barWrap.createEl('div', { cls: 'cybersec-progress-bar-track' });
    const barFill = barTrack.createEl('div', { cls: 'cybersec-progress-bar-fill' });
    barFill.style.width = `${rank.progressPct}%`;

    const barCaption = barWrap.createEl('div', { cls: 'cybersec-progress-bar-caption' });
    if (rank.next) {
      barCaption.createSpan({ text: `Next rank: ${rank.next.title} (${rank.next.minXp} pts)` });
      barCaption.createSpan({ text: `${rank.xpToNext} pts left` });
    } else {
      barCaption.createSpan({ text: 'Maximum academic reader tier reached' });
      barCaption.createSpan({ text: '100%' });
    }

    // 3. Key Streak Metrics (Clean flat 3-column strip)
    const metricsGrid = contentEl.createEl('div', { cls: 'cybersec-progress-metrics' });

    const addMetric = (label, value, sub, accent = false) => {
      const cell = metricsGrid.createEl('div', { cls: 'cybersec-metric-cell' });
      cell.createEl('div', { cls: 'cybersec-metric-label', text: label });
      cell.createEl('div', { cls: `cybersec-metric-val ${accent ? 'is-accent' : ''}`, text: value });
      cell.createEl('div', { cls: 'cybersec-metric-sub', text: sub });
    };

    const streakSub = streak.readToday
      ? `${streak.todayCount} read today`
      : streak.atRisk
        ? '1 read needed today'
        : 'Read 1 item to start';

    addMetric('Active Streak', `${streak.currentStreak}d`, streakSub, streak.readToday);
    addMetric('Best Streak', `${streak.bestStreak}d`, 'Personal record');
    addMetric(
      'Streak Freeze',
      `${streak.freezeTokens}/${streak.maxFreezeTokens}`,
      streak.freezeTokens >= streak.maxFreezeTokens
        ? 'Full (auto-applies on 1 missed day)'
        : `+1 token in ${streak.nextFreezeIn}d`
    );

    // 4. Last 28 Days Activity Strip
    const activitySection = contentEl.createEl('div', { cls: 'cybersec-progress-section' });
    const actHead = activitySection.createEl('div', { cls: 'cybersec-progress-section-head' });
    actHead.createSpan({ text: '28-Day Reading Rhythm' });
    const activeDaysCount = streak.days28.filter(d => d.count > 0).length;
    actHead.createSpan({ cls: 'cybersec-progress-muted', text: `${activeDaysCount}/28 active days` });

    const strip = activitySection.createEl('div', { cls: 'cybersec-activity-strip' });
    streak.days28.forEach(d => {
      const cell = strip.createEl('div', {
        cls: `cybersec-activity-cell lvl-${d.level} ${d.isFrozen ? 'is-frozen' : ''} ${d.isToday ? 'is-today' : ''}`
      });
      cell.title = d.isFrozen
        ? `${d.date} — Streak Freeze applied`
        : `${d.date} — ${d.count} items read`;
    });

    // 5. Interactive 6-Axis Spider / Radar Chart
    const spiderSection = contentEl.createEl('div', { cls: 'cybersec-progress-section' });
    const spiderHead = spiderSection.createEl('div', { cls: 'cybersec-progress-section-head' });
    spiderHead.createSpan({ text: 'Reading Profile Radar' });
    const spiderReadout = spiderHead.createEl('span', {
      cls: 'cybersec-spider-readout',
      text: 'Hover any axis for details'
    });

    const normScore = (val, target) => {
      if (!val || val <= 0) return 0;
      return Math.min(1, Math.sqrt(val / Math.max(1, target)));
    };

    const axes = [
      { key: 'papers', label: 'Papers', raw: stats.totalPapersRead, target: 12, unit: 'research papers' },
      { key: 'threats', label: 'Threats', raw: stats.totalArticlesRead, target: 35, unit: 'advisories' },
      { key: 'notes', label: 'Notes', raw: stats.totalNotesSaved, target: 15, unit: 'vault notes' },
      { key: 'highlights', label: 'Highlights', raw: stats.totalHighlights || 0, target: 20, unit: 'highlights' },
      { key: 'streak', label: 'Streak', raw: streak.bestStreak, target: 21, unit: 'best streak days' },
      { key: 'rhythm', label: 'Rhythm', raw: activeDaysCount, target: 20, unit: 'active days (28d)' }
    ].map(ax => {
      const ratio = normScore(ax.raw, ax.target);
      return Object.assign({}, ax, {
        ratio,
        pct: Math.round(ratio * 100),
        visualRatio: Math.max(0.1, ratio)
      });
    });

    const spiderLayout = spiderSection.createEl('div', { cls: 'cybersec-spider-layout' });
    const svgWrap = spiderLayout.createEl('div', { cls: 'cybersec-spider-svg-wrap' });

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 280 226');
    svg.setAttribute('class', 'cybersec-spider-svg');

    const cx = 140;
    const cy = 113;
    const maxR = 74;
    const count = axes.length;

    const pointAt = (idx, radius) => {
      const angle = (Math.PI * 2 * idx) / count - Math.PI / 2;
      return {
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius
      };
    };

    // Concentric web rings (25%, 50%, 75%, 100%)
    [0.25, 0.5, 0.75, 1].forEach(ring => {
      const pts = [];
      for (let i = 0; i < count; i++) {
        const p = pointAt(i, maxR * ring);
        pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
      }
      const poly = document.createElementNS(svgNS, 'polygon');
      poly.setAttribute('points', pts.join(' '));
      poly.setAttribute('class', ring === 1 ? 'cybersec-spider-ring-outer' : 'cybersec-spider-ring');
      svg.appendChild(poly);
    });

    // Axis spokes
    for (let i = 0; i < count; i++) {
      const p = pointAt(i, maxR);
      const line = document.createElementNS(svgNS, 'line');
      line.setAttribute('x1', String(cx));
      line.setAttribute('y1', String(cy));
      line.setAttribute('x2', p.x.toFixed(1));
      line.setAttribute('y2', p.y.toFixed(1));
      line.setAttribute('class', 'cybersec-spider-spoke');
      svg.appendChild(line);
    }

    // Data polygon
    const dataPoints = axes.map((ax, i) => pointAt(i, maxR * ax.visualRatio));
    const dataPoly = document.createElementNS(svgNS, 'polygon');
    dataPoly.setAttribute('points', dataPoints.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
    dataPoly.setAttribute('class', 'cybersec-spider-area');
    svg.appendChild(dataPoly);

    // Side compact legend rows (synchronized with SVG hover!)
    const legend = spiderLayout.createEl('div', { cls: 'cybersec-spider-legend' });
    const legendRows = [];
    const dotEls = [];
    const labelEls = [];

    const setActiveAxis = (idx) => {
      legendRows.forEach((el, i) => el.toggleClass('is-hover', i === idx));
      dotEls.forEach((el, i) => el.classList.toggle('is-hover', i === idx));
      labelEls.forEach((el, i) => el.classList.toggle('is-hover', i === idx));
      if (idx >= 0 && axes[idx]) {
        const ax = axes[idx];
        spiderReadout.setText(`${ax.label}: ${ax.raw} ${ax.unit} (${ax.pct}%)`);
        spiderReadout.addClass('is-active');
      } else {
        spiderReadout.setText('Hover any axis for details');
        spiderReadout.removeClass('is-active');
      }
    };

    axes.forEach((ax, i) => {
      const pt = dataPoints[i];
      const lblPt = pointAt(i, maxR + 18);

      const textEl = document.createElementNS(svgNS, 'text');
      textEl.setAttribute('x', lblPt.x.toFixed(1));
      textEl.setAttribute('y', (lblPt.y + 3.5).toFixed(1));
      textEl.setAttribute('text-anchor', Math.abs(lblPt.x - cx) < 6 ? 'middle' : lblPt.x > cx ? 'start' : 'end');
      textEl.setAttribute('class', 'cybersec-spider-label');
      textEl.textContent = ax.label;
      textEl.addEventListener('mouseenter', () => setActiveAxis(i));
      textEl.addEventListener('mouseleave', () => setActiveAxis(-1));
      svg.appendChild(textEl);
      labelEls.push(textEl);

      const dot = document.createElementNS(svgNS, 'circle');
      dot.setAttribute('cx', pt.x.toFixed(1));
      dot.setAttribute('cy', pt.y.toFixed(1));
      dot.setAttribute('r', '3.5');
      dot.setAttribute('class', 'cybersec-spider-dot');
      svg.appendChild(dot);
      dotEls.push(dot);

      const hit = document.createElementNS(svgNS, 'circle');
      hit.setAttribute('cx', pt.x.toFixed(1));
      hit.setAttribute('cy', pt.y.toFixed(1));
      hit.setAttribute('r', '13');
      hit.setAttribute('fill', 'transparent');
      hit.style.cursor = 'pointer';
      hit.addEventListener('mouseenter', () => setActiveAxis(i));
      hit.addEventListener('mouseleave', () => setActiveAxis(-1));
      svg.appendChild(hit);

      const lRow = legend.createEl('div', { cls: 'cybersec-spider-legend-row' });
      lRow.createSpan({ cls: 'cybersec-spider-legend-name', text: ax.label });
      lRow.createSpan({ cls: 'cybersec-spider-legend-val', text: `${ax.raw}/${ax.target}` });
      lRow.addEventListener('mouseenter', () => setActiveAxis(i));
      lRow.addEventListener('mouseleave', () => setActiveAxis(-1));
      legendRows.push(lRow);
    });

    svgWrap.appendChild(svg);

    // 6. Quiet Scoring Formula + Weekly Digest Export Footer
    const footerRow = contentEl.createEl('div', { cls: 'cybersec-progress-footer' });
    footerRow.createEl('div', {
      cls: 'cybersec-scoring-hint',
      text: `Points: Advisory +${XP_RULES.newsRead} · Paper +${XP_RULES.paperRead} · Note +${XP_RULES.noteSaved} · Highlight +${XP_RULES.highlightSaved} · Streak +5..20`
    });
    const weeklyBtn = footerRow.createEl('button', {
      cls: 'cybersec-hn-reader-btn-secondary',
      text: 'Weekly Digest'
    });
    weeklyBtn.onclick = async () => {
      await this.plugin.exportWeeklyDigest();
      this.close();
    };
  }

  onClose() {
    this.contentEl.empty();
  }
}

// In-App Article Reader Modal (Hacker News Clean Paper Style)
class ArticleReaderModal extends Modal {
  constructor(app, plugin, article) {
    super(app);
    this.plugin = plugin;
    this.article = article;
    this.extractedArticleText = '';
    this.isClosed = false;
  }

  async onOpen() {
    this.isClosed = false;
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('cybersec-reader-modal');
    applyThemeToElement(contentEl, this.plugin.settings);

    // Automatically mark article as read when opened in reader (awaited to prevent race with Read toggle)
    if (!this.plugin.isArticleRead(this.article)) {
      await this.plugin.markArticleRead(this.article, true);
      if (this.isClosed) return;
    }

    const watchlist = this.plugin.getWatchlist();
    const rank = this.article.studentRank || calculateStudentRank(this.article, watchlist);
    const domain = extractDomain(this.article.link);
    const isCritical = rank.score >= 8.5;

    // Meta bar
    const metaBar = contentEl.createEl('div', { cls: 'cybersec-reader-meta-bar' });
    const left = metaBar.createEl('div', { cls: 'cybersec-reader-meta-left' });

    left.createEl('span', {
      cls: `cybersec-score-num ${isCritical ? 'is-critical' : ''}`,
      text: `${rank.score.toFixed(1)}/10`
    });
    left.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
    left.createEl('span', {
      text: `${this.article.source}${domain ? ` (${domain})` : ''}`
    });
    const relTime = formatRelativeTime(this.article.date);
    if (relTime) {
      left.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
      left.createEl('span', { text: relTime });
    }

    const watchMatches = rank.watchMatches || [];
    if (watchMatches.length > 0) {
      const watchWrap = metaBar.createEl('div', { cls: 'cybersec-reader-watch-wrap' });
      watchMatches.slice(0, 4).forEach(kw => {
        watchWrap.createEl('span', { cls: 'cybersec-watch-token', text: kw });
      });
    }

    // Title
    contentEl.createEl('h2', { cls: 'cybersec-reader-title', text: this.article.title });

    // Feature #4 + PoC Pivot: CVE EPSS & Exploit Radar Panel
    if (Array.isArray(this.article.cves) && this.article.cves.length > 0) {
      const epssPanel = contentEl.createEl('div', { cls: 'cybersec-reader-epss-panel' });
      const renderEpssPanel = () => {
        if (this.isClosed) return;
        epssPanel.empty();
        this.article.cves.slice(0, 4).forEach(cve => {
          const rec = getCachedEpssRecord(cve.toUpperCase());
          const row = epssPanel.createEl('div', { cls: 'cybersec-reader-epss-row' });

          const leftGroup = row.createEl('div', { cls: 'cybersec-epss-left' });
          const cveLink = leftGroup.createEl('a', {
            cls: 'cybersec-cve-tag',
            text: cve,
            attr: { href: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cve)}`, target: '_blank', rel: 'noopener noreferrer' }
          });
          cveLink.title = 'Open NVD details';

          // PoC & Exploit Pivot Links
          const pivots = leftGroup.createEl('div', { cls: 'cybersec-pivot-links' });
          pivots.createEl('a', {
            cls: 'cybersec-pivot-link',
            text: 'GitHub PoC',
            attr: { href: `https://github.com/search?q=${encodeURIComponent(cve)}&type=repositories&s=updated`, target: '_blank', rel: 'noopener noreferrer' }
          });
          pivots.createEl('a', {
            cls: 'cybersec-pivot-link',
            text: 'Nuclei',
            attr: { href: `https://github.com/projectdiscovery/nuclei-templates/search?q=${encodeURIComponent(cve)}`, target: '_blank', rel: 'noopener noreferrer' }
          });

          const metrics = row.createEl('div', { cls: 'cybersec-epss-metrics' });
          if (rec) {
            metrics.createEl('span', { text: `EPSS ${rec.epss}%` });
            metrics.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
            metrics.createEl('span', { cls: 'cybersec-epss-pct', text: `Percentile ${rec.percentile}%` });
            const track = metrics.createEl('span', { cls: 'cybersec-epss-track cybersec-epss-track-lg' });
            const fill = track.createEl('span', { cls: 'cybersec-epss-fill' });
            fill.style.width = `${Math.min(100, Math.max(4, rec.epss))}%`;
          } else if (rec === null) {
            metrics.createEl('span', { cls: 'cybersec-epss-pct', text: 'No EPSS record' });
          } else {
            metrics.createEl('span', { cls: 'cybersec-epss-pct', text: 'Fetching EPSS...' });
          }
        });
      };

      renderEpssPanel();
      if (this.plugin.settings.enableEpssEnrichment !== false) {
        fetchEpssBatch(this.article.cves).then(() => {
          if (this.isClosed) return;
          renderEpssPanel();
          this.plugin.refreshOpenViews();
        });
      }
    }

    // MITRE ATT&CK Technique Mapping Strip
    const mitreTechniques = this.plugin.settings.enableMitreMapping !== false ? (rank.mitre || []) : [];
    if (mitreTechniques.length > 0) {
      const mitreBar = contentEl.createEl('div', { cls: 'cybersec-reader-mitre-bar' });
      mitreBar.createEl('span', { cls: 'cybersec-mitre-label', text: 'ATT&CK:' });
      mitreTechniques.forEach(m => {
        const href = m.id.startsWith('AML.')
          ? `https://atlas.mitre.org/techniques/${m.id}`
          : `https://attack.mitre.org/techniques/${m.id.replace('.', '/')}/`;
        mitreBar.createEl('a', {
          cls: 'cybersec-mitre-token',
          text: `${m.id} ${m.name}`,
          attr: { href, target: '_blank', rel: 'noopener noreferrer' }
        });
      });
    }

    // Clustered Related Sources (when multiple feeds cover the same CVE)
    if (Array.isArray(this.article.relatedSources) && this.article.relatedSources.length > 0) {
      const relWrap = contentEl.createEl('div', { cls: 'cybersec-reader-related' });
      relWrap.createEl('span', { cls: 'cybersec-mitre-label', text: 'Also covered by:' });
      this.article.relatedSources.forEach(rel => {
        const safeRelUrl = sanitizeExternalUrl(rel.link);
        if (!safeRelUrl) return;
        relWrap.createEl('a', {
          cls: 'cybersec-pivot-link',
          text: rel.source,
          attr: { href: safeRelUrl, target: '_blank', rel: 'noopener noreferrer', title: rel.title }
        });
      });
    }

    // Actions toolbar
    const actions = contentEl.createEl('div', { cls: 'cybersec-reader-actions' });

    const isSaved = isArticleSaved(this.app, this.plugin, this.article);

    const saveBtn = actions.createEl('button', {
      cls: `cybersec-hn-reader-btn ${isSaved ? 'is-saved' : ''}`
    });
    const saveBtnText = saveBtn.createSpan({ text: isSaved ? 'Saved in Vault' : 'Clip to Vault' });

    const readToggleBtn = actions.createEl('button', {
      cls: 'cybersec-hn-reader-btn-secondary',
      text: 'Read ✓'
    });
    readToggleBtn.onclick = async () => {
      const currentlyRead = this.plugin.isArticleRead(this.article);
      await this.plugin.markArticleRead(this.article, !currentlyRead);
      readToggleBtn.setText(!currentlyRead ? 'Read ✓' : 'Mark read');
    };

    const isBmInit = this.plugin.isArticleBookmarked(this.article);
    const bmBtn = actions.createEl('button', {
      cls: `cybersec-hn-reader-btn-secondary ${isBmInit ? 'is-bookmarked' : ''}`,
      text: isBmInit ? 'Read Later ✓' : 'Read Later'
    });
    bmBtn.onclick = async () => {
      const added = await this.plugin.toggleBookmark(this.article);
      bmBtn.toggleClass('is-bookmarked', added);
      bmBtn.setText(added ? 'Read Later ✓' : 'Read Later');
    };

    let openBtn = null;
    const addOpenBtn = (file) => {
      if (openBtn) return;
      openBtn = actions.createEl('button', { cls: 'cybersec-hn-reader-btn-secondary' });
      openBtn.createSpan({ text: 'Open Note' });
      openBtn.onclick = () => {
        if (file) {
          this.app.workspace.getLeaf(false).openFile(file);
          this.close();
        }
      };
    };

    if (isSaved) {
      const file = this.app.vault.getAbstractFileByPath(getArticleNotePath(this.plugin, this.article));
      if (file) addOpenBtn(file);
    }

    saveBtn.onclick = async () => {
      if (saveBtn.hasClass('is-saved')) {
        const file = this.app.vault.getAbstractFileByPath(getArticleNotePath(this.plugin, this.article));
        if (file) {
          this.app.workspace.getLeaf(false).openFile(file);
          this.close();
        }
        return;
      }

      saveBtnText.setText('Saving...');
      const res = await saveArticleAsNote(this.app, this.plugin, this.article, false, this.extractedArticleText || '');
      if (res && res.success) {
        saveBtn.addClass('is-saved');
        saveBtnText.setText('Saved in Vault');
        if (res.file) addOpenBtn(res.file);
        this.plugin.refreshOpenViews();
      } else {
        saveBtnText.setText('Clip to Vault');
      }
    };

    let pdfBtn = null;
    if (this.article.pdfLink) {
      const pdfAlreadySaved = isPaperPdfSaved(this.app, this.plugin, this.article);
      pdfBtn = actions.createEl('button', {
        cls: `cybersec-hn-reader-btn-secondary ${pdfAlreadySaved ? 'is-saved' : ''}`,
        text: pdfAlreadySaved ? 'Open PDF ✓' : 'Open PDF'
      });
      pdfBtn.title = pdfAlreadySaved
        ? 'Open saved PDF natively in Obsidian'
        : 'Download PDF to vault and open natively in Obsidian';
      let isDownloadingPdf = false;
      pdfBtn.onclick = async () => {
        if (isDownloadingPdf) return;
        isDownloadingPdf = true;
        const prevText = pdfBtn.getText();
        pdfBtn.setText(pdfBtn.hasClass('is-saved') ? 'Opening...' : 'Downloading PDF...');
        try {
          const res = await openPaperPdfInObsidian(this.app, this.plugin, this.article, () => this.close());
          if (res && res.success) {
            pdfBtn.addClass('is-saved');
            pdfBtn.setText('Open PDF ✓');
          } else {
            pdfBtn.setText(prevText);
          }
        } finally {
          isDownloadingPdf = false;
        }
      };
    }

    if (this.article.htmlLink) {
      const htmlBtn = actions.createEl('button', { cls: 'cybersec-hn-reader-btn-secondary', text: 'arXiv HTML' });
      htmlBtn.onclick = () => openSafeExternalUrl(this.article.htmlLink);
    }

    const extBtn = actions.createEl('button', { cls: 'cybersec-hn-reader-btn-secondary', text: 'Open Source' });
    extBtn.onclick = () => openSafeExternalUrl(this.article.link);

    // Modal-scoped conflict-free shortcuts (s: save/open, m: toggle read, v: external source)
    if (this.scope) {
      const isTyping = (evt) => {
        const t = evt && evt.target;
        return Boolean(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable));
      };
      this.scope.register([], 's', (evt) => {
        if (isTyping(evt)) return;
        evt.preventDefault();
        saveBtn.click();
      });
      this.scope.register([], 'm', (evt) => {
        if (isTyping(evt)) return;
        evt.preventDefault();
        readToggleBtn.click();
      });
      this.scope.register([], 'v', (evt) => {
        if (isTyping(evt)) return;
        evt.preventDefault();
        openSafeExternalUrl(this.article.link);
      });
      if (pdfBtn) {
        this.scope.register([], 'p', (evt) => {
          if (isTyping(evt)) return;
          evt.preventDefault();
          pdfBtn.click();
        });
      }
    }

    // Clean Analysis Note
    const guidanceBox = contentEl.createEl('div', { cls: 'cybersec-student-guidance' });
    guidanceBox.createEl('div', { cls: 'cybersec-guidance-head', text: `Analysis Note · ${rank.tierLabel} (${rank.score.toFixed(1)}/10)` });
    guidanceBox.createEl('div', { cls: 'cybersec-guidance-body', text: `${rank.reason} — ${getStudentRecommendation(rank)}` });

    // Inline Highlight-to-Note bar (appears when user selects text inside the reader)
    const highlightBar = contentEl.createEl('div', { cls: 'cybersec-highlight-bar' });
    const highlightPreview = highlightBar.createEl('span', { cls: 'cybersec-highlight-preview' });
    const highlightSaveBtn = highlightBar.createEl('button', {
      cls: 'cybersec-highlight-save-btn',
      text: 'Save Highlight (+5p)',
      attr: { type: 'button' }
    });

    let pendingSelectionText = '';
    const captureHighlight = async () => {
      const sel = pendingSelectionText || (window.getSelection ? window.getSelection().toString().trim() : '');
      if (!sel || sel.length < 6) return;
      highlightSaveBtn.setText('Saving...');
      const res = await this.plugin.appendHighlightToNote(this.article, sel, this.extractedArticleText || '');
      if (res && res.success) {
        saveBtn.addClass('is-saved');
        saveBtnText.setText('Saved in Vault');
        if (res.file) addOpenBtn(res.file);
        pendingSelectionText = '';
        highlightBar.removeClass('is-visible');
        window.getSelection?.()?.removeAllRanges?.();
      }
      highlightSaveBtn.setText('Save Highlight (+5p)');
    };
    highlightSaveBtn.onmousedown = (e) => {
      // Keep selection intact before click fires
      e.preventDefault();
    };
    highlightSaveBtn.onclick = () => captureHighlight();

    // Reader body
    const bodyEl = contentEl.createEl('div', { cls: 'cybersec-reader-content' });

    const syncSelectionBar = () => {
      const selObj = window.getSelection ? window.getSelection() : null;
      const text = selObj ? selObj.toString().replace(/\s+/g, ' ').trim() : '';
      if (
        text.length >= 6 &&
        selObj &&
        selObj.anchorNode &&
        bodyEl.contains(selObj.anchorNode)
      ) {
        pendingSelectionText = text;
        const snippet = text.length > 68 ? `${text.slice(0, 68)}…` : text;
        highlightPreview.setText(`"${snippet}"`);
        highlightBar.addClass('is-visible');
      } else {
        pendingSelectionText = '';
        highlightBar.removeClass('is-visible');
      }
    };
    bodyEl.addEventListener('mouseup', syncSelectionBar);
    bodyEl.addEventListener('keyup', syncSelectionBar);

    if (this.scope) {
      const isTypingCheck = (evt) => {
        const t = evt && evt.target;
        return Boolean(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable));
      };
      this.scope.register([], 'b', (evt) => {
        if (isTypingCheck(evt)) return;
        evt.preventDefault();
        bmBtn.click();
      });
      this.scope.register([], 'h', (evt) => {
        if (isTypingCheck(evt)) return;
        if (pendingSelectionText.length >= 6) {
          evt.preventDefault();
          captureHighlight();
        }
      });
    }

    // IOC Extraction container (populated once full text is loaded)
    const iocContainer = contentEl.createEl('div', { cls: 'cybersec-reader-ioc-panel' });
    const renderIOCs = (fullText) => {
      if (this.plugin.settings.enableIocExtraction === false) return;
      const iocs = extractIOCs(`${this.article.title || ''} ${this.article.description || ''} ${fullText || ''}`);
      const total = iocs.ips.length + iocs.hashes.length + iocs.domains.length;
      if (total === 0) return;

      iocContainer.empty();
      iocContainer.addClass('is-visible');
      iocContainer.createEl('div', { cls: 'cybersec-ioc-header', text: `Detected Indicators (IOC · ${total})` });
      const list = iocContainer.createEl('div', { cls: 'cybersec-ioc-list' });

      const addRow = (type, rawVal) => {
        const defanged = defangIOC(rawVal);
        const row = list.createEl('div', { cls: 'cybersec-ioc-row' });
        row.createEl('span', { cls: 'cybersec-ioc-type', text: type });
        row.createEl('code', { cls: 'cybersec-ioc-val', text: defanged });

        const pivots = row.createEl('div', { cls: 'cybersec-pivot-links' });
        const copyBtn = pivots.createEl('button', { cls: 'cybersec-pivot-btn', text: 'Copy' });
        copyBtn.onclick = () => {
          navigator.clipboard?.writeText(defanged);
          copyBtn.setText('Copied');
          setTimeout(() => copyBtn.setText('Copy'), 1200);
        };

        const vtUrl = type === 'IP'
          ? `https://www.virustotal.com/gui/ip-address/${encodeURIComponent(rawVal)}`
          : type === 'HASH'
            ? `https://www.virustotal.com/gui/file/${encodeURIComponent(rawVal)}`
            : `https://www.virustotal.com/gui/domain/${encodeURIComponent(rawVal)}`;
        pivots.createEl('a', { cls: 'cybersec-pivot-link', text: 'VT', attr: { href: vtUrl, target: '_blank', rel: 'noopener noreferrer' } });

        if (type === 'IP') {
          pivots.createEl('a', {
            cls: 'cybersec-pivot-link',
            text: 'Shodan',
            attr: { href: `https://www.shodan.io/host/${encodeURIComponent(rawVal)}`, target: '_blank', rel: 'noopener noreferrer' }
          });
          pivots.createEl('a', {
            cls: 'cybersec-pivot-link',
            text: 'AbuseIPDB',
            attr: { href: `https://www.abuseipdb.com/check/${encodeURIComponent(rawVal)}`, target: '_blank', rel: 'noopener noreferrer' }
          });
        }
      };

      iocs.ips.forEach(ip => addRow('IP', ip));
      iocs.domains.forEach(d => addRow('DOMAIN', d));
      iocs.hashes.forEach(h => addRow('HASH', h));
    };

    if (this.article.isPaper) {
      const absText = this.article.abstract || this.article.description || 'No abstract available.';
      this.extractedArticleText = [
        this.article.authors ? `**Authors:** ${this.article.authors}` : '',
        this.article.arxivId ? `**arXiv ID:** \`${this.article.arxivId}\`` : '',
        this.article.pdfLink ? `**PDF:** ${formatSafeMarkdownLink('Open Direct PDF', this.article.pdfLink)}` : '',
        '',
        '### Abstract',
        absText
      ].filter(Boolean).join('\n');

      bodyEl.empty();
      if (this.article.authors) {
        const pAuthors = bodyEl.createEl('p');
        pAuthors.createEl('strong', { text: 'Authors: ' });
        pAuthors.appendText(this.article.authors);
      }
      if (this.article.arxivId) {
        const pId = bodyEl.createEl('p');
        pId.createEl('strong', { text: 'arXiv ID: ' });
        pId.createEl('code', { text: this.article.arxivId });
      }
      bodyEl.createEl('h3', { text: 'Abstract' });
      bodyEl.createEl('p', { text: absText });
      bodyEl.createEl('h3', { text: 'Reading & Analysis Checklist' });
      const ul = bodyEl.createEl('ul');
      [
        'Problem & Threat Model: What security gap or automation bottleneck does this paper solve?',
        'Architecture & Method: Which model, agent graph, or statistical framework is used?',
        'Evaluation & Datasets: Which vulnerability classes or benchmarks were tested?',
        'Limitations & Takeaways: What can be reproduced in a local lab or research project?'
      ].forEach(item => ul.createEl('li', { text: item }));
      return;
    }

    bodyEl.empty();
    bodyEl.createEl('em', { text: 'Loading article content...' });

    try {
      const safeArticleUrl = sanitizeExternalUrl(this.article.link);
      if (!safeArticleUrl) throw new Error('Disallowed or invalid article URL');
      const res = await requestUrl({ url: safeArticleUrl });
      if (this.isClosed) return;
      if (!res || !res.text || res.text.length > MAX_HTML_TEXT_BYTES) {
        throw new Error('Article response too large or empty');
      }
      const parser = new DOMParser();
      const doc = parser.parseFromString(res.text, 'text/html');

      const articleNode = doc.querySelector('article') || doc.querySelector('.article-body') || doc.querySelector('.post-content') || doc.querySelector('main') || doc.body;

      bodyEl.empty();
      if (articleNode) {
        sanitizeScrapedArticleDom(articleNode, safeArticleUrl);
        const safeFrag = sanitizeHTMLToDom(articleNode.outerHTML || '');
        bodyEl.appendChild(safeFrag);
        const elements = Array.from(articleNode.querySelectorAll('p, h2, h3, blockquote, pre, code'));
        const extracted = [];
        for (const el of elements) {
          const t = el.textContent.trim();
          if (!t || t.length < 20) continue;
          if (el.tagName === 'H2') extracted.push(`\n### ${t}\n`);
          else if (el.tagName === 'H3') extracted.push(`\n#### ${t}\n`);
          else if (el.tagName === 'BLOCKQUOTE') extracted.push(`> ${t}`);
          else extracted.push(t);
          if (extracted.length >= 15) break;
        }
        if (extracted.length > 0) {
          this.extractedArticleText = extracted.join('\n\n');
        }
        renderIOCs(this.extractedArticleText || articleNode.textContent || '');
      } else {
        bodyEl.createEl('p', { text: this.article.description || 'Full article text unavailable.' });
        renderIOCs(this.article.description || '');
      }
    } catch (err) {
      if (this.isClosed) return;
      bodyEl.empty();
      const pWarn = bodyEl.createEl('p');
      pWarn.createEl('strong', { text: 'Could not load full article directly:' });
      const safeFallbackUrl = sanitizeExternalUrl(this.article.link);
      if (safeFallbackUrl) {
        const pLink = bodyEl.createEl('p');
        pLink.createEl('a', {
          text: 'Open original article in browser',
          attr: { href: safeFallbackUrl, target: '_blank', rel: 'noopener noreferrer' }
        });
      }
      bodyEl.createEl('hr');
      const pSumHead = bodyEl.createEl('p');
      pSumHead.createEl('strong', { text: 'Summary:' });
      bodyEl.createEl('p', { text: this.article.description || 'No summary available.' });
      renderIOCs(this.article.description || '');
    }
  }

  onClose() {
    this.isClosed = true;
    const { contentEl } = this;
    contentEl.empty();
  }
}

// Save Article as Markdown Note with Student Rank & Analysis
async function saveArticleAsNote(app, plugin, article, silent = false, cachedText = '') {
  try {
    const dateStr = getLocalDateStr();
    const safeTitle = sanitizeSafeFilename(article.title, 70, 'Untitled');

    const folderPath = normalizePath(plugin.settings.saveFolder || 'CyberSec Pulse/Intel');
    const filePath = normalizePath(`${folderPath}/${safeTitle}.md`);

    await ensureFolderExists(app, folderPath);

    const fileExists = app.vault.getAbstractFileByPath(filePath);
    if (fileExists) {
      if (!silent) new Notice(`CyberSec Pulse: Already saved — ${safeTitle}`);
      return { success: true, alreadyExists: true, filePath, file: fileExists };
    }

    // Try fetching full web article text if enabled and not already provided
    let fullArticleText = cachedText || '';
    const safeLinkForFetch = sanitizeExternalUrl(article.link);
    if (!fullArticleText && article.isPaper) {
      fullArticleText = [
        article.authors ? `**Authors:** ${article.authors}` : '',
        article.arxivId ? `**arXiv ID:** \`${article.arxivId}\`` : '',
        article.pdfLink ? `**Direct PDF:** ${formatSafeMarkdownLink('Open PDF', article.pdfLink)}` : '',
        article.htmlLink ? `**HTML Version:** ${formatSafeMarkdownLink('arXiv HTML', article.htmlLink)}` : '',
        '',
        '### Abstract',
        article.abstract || article.description || ''
      ].filter(Boolean).join('\n');
    } else if (!fullArticleText && plugin.settings.fetchFullContent && safeLinkForFetch) {
      try {
        const res = await requestUrl({ url: safeLinkForFetch });
        if (res && res.text && res.text.length <= MAX_HTML_TEXT_BYTES) {
          const parser = new DOMParser();
          const doc = parser.parseFromString(res.text, 'text/html');

          const articleNode = doc.querySelector('article') || doc.querySelector('.article-body') || doc.querySelector('.post-content') || doc.querySelector('.entry-content') || doc.querySelector('main') || doc.body;

          if (articleNode) {
            sanitizeScrapedArticleDom(articleNode, safeLinkForFetch);
            articleNode.querySelectorAll('.comments, .social-share, .related-posts').forEach(el => el.remove());
            const elements = Array.from(articleNode.querySelectorAll('p, h2, h3, blockquote, pre, code'));
            const extracted = [];
            for (const el of elements) {
              const t = el.textContent
                .replace(/^(START|END)$/gim, '$1_')
                .replace(/^##\s+Anki Flashcard\b/gim, '### Anki Reference')
                .trim();
              if (!t || t.length < 20) continue;
              if (el.tagName === 'H2') extracted.push(`\n### ${t}\n`);
              else if (el.tagName === 'H3') extracted.push(`\n#### ${t}\n`);
              else if (el.tagName === 'BLOCKQUOTE') extracted.push(`> ${t}`);
              else extracted.push(t);
              if (extracted.length >= 15) break;
            }
            if (extracted.length > 0) {
              fullArticleText = extracted.join('\n\n');
            }
          }
        }
      } catch (scrapeErr) {
        // Fallback gracefully
      }
    }

    const watchlist = plugin.getWatchlist ? plugin.getWatchlist() : [];
    const rank = article.studentRank || calculateStudentRank(article, watchlist);
    const domain = extractDomain(article.link);
    const maxEpss = getArticleMaxEpss(article);
    const watchMatches = rank.watchMatches || [];
    const mitreList = plugin.settings.enableMitreMapping !== false ? (rank.mitre || []) : [];
    const safeCves = Array.isArray(article.cves) ? article.cves : [];
    const safeSourceTag = String(article.sourceId || 'feed').replace(/[^a-zA-Z0-9_-]/g, '_');
    const iocs = plugin.settings.enableIocExtraction !== false
      ? extractIOCs(`${article.title || ''} ${article.description || ''} ${fullArticleText || ''}`)
      : { ips: [], hashes: [], domains: [] };
    const iocLines = [
      ...iocs.ips.map(ip => `- **IP:** \`${defangIOC(ip)}\``),
      ...iocs.domains.map(d => `- **Domain:** \`${defangIOC(d)}\``),
      ...iocs.hashes.map(h => `- **Hash:** \`${h}\``)
    ];

    const frontmatter = [
      '---',
      `title: ${yamlQuote(article.title)}`,
      `date_saved: ${dateStr}`,
      `source: ${yamlQuote(article.source)}`,
      `domain: ${yamlQuote(domain)}`,
      `url: ${yamlQuote(sanitizeExternalUrl(article.link) || article.link || '')}`,
      article.pdfLink ? `pdf_url: ${yamlQuote(sanitizeExternalUrl(article.pdfLink) || article.pdfLink)}` : null,
      article.arxivId ? `arxiv_id: ${yamlQuote(article.arxivId)}` : null,
      article.authors ? `authors: ${yamlQuote(article.authors)}` : null,
      `student_rank: ${rank.score}`,
      `student_tier: ${yamlQuote(rank.tier)}`,
      `student_reason: ${yamlQuote(rank.reason)}`,
      maxEpss ? `epss_max: ${maxEpss.epss}` : null,
      watchMatches.length > 0 ? `watchlist_matches: [${watchMatches.map(w => yamlQuote(w)).join(', ')}]` : null,
      mitreList.length > 0 ? `mitre_techniques: [${mitreList.map(m => yamlQuote(m.id)).join(', ')}]` : null,
      `cves: [${safeCves.map(c => yamlQuote(c)).join(', ')}]`,
      `tags:`,
      `  - cybersec/intel`,
      article.isPaper ? `  - cybersec/paper` : null,
      `  - student_rank/${rank.score >= 8.5 ? 'must_read' : rank.score >= 7.0 ? 'high_priority' : 'general'}`,
      `  - source/${safeSourceTag}`,
      ...safeCves.map(c => `  - vulnerability/${c}`),
      ...mitreList.map(m => `  - mitre/${m.id}`),
      '---'
    ].filter(x => x !== null).join('\n');

    const cleanDesc = article.description ? article.description.replace(/[\r\n"]+/g, ' ').trim() : 'No summary available.';
    const cleanCardTitle = String(article.title || 'Untitled').replace(/[\r\n"]+/g, ' ').trim();

    const noteBody = [
      frontmatter,
      '',
      'TARGET DECK: cybersec',
      '',
      `# ${article.title}`,
      '',
      `> [!IMPORTANT] Priority Score: **${rank.score} / 10** (${rank.tierLabel})`,
      `> - **Priority Signal:** ${rank.reason}`,
      `> - **Study Guidance:** ${getStudentRecommendation(rank)}`,
      '',
      `> [!INFO] ${article.isPaper ? 'Academic Paper Details' : 'Threat Intelligence Details'}`,
      `> - **Source:** ${formatSafeMarkdownLink(`${article.source}${domain ? ` (${domain})` : ''}`, article.link)}`,
      article.pdfLink && isPaperPdfSaved(app, plugin, article) ? `> - **Local PDF:** [[${getPaperPdfPath(plugin, article)}|Open PDF in Obsidian]]` : '',
      article.pdfLink ? `> - **Direct PDF:** ${formatSafeMarkdownLink('Open PDF', article.pdfLink)}` : '',
      article.authors ? `> - **Authors:** ${article.authors}` : '',
      `> - **Date:** ${dateStr}`,
      safeCves.length > 0 ? `> - **CVEs:** ${safeCves.map(c => `\`${c}\``).join(', ')}` : '',
      maxEpss ? `> - **EPSS Probability (${maxEpss.cve}):** ${maxEpss.epss}% (Percentile: ${maxEpss.percentile}%)` : '',
      mitreList.length > 0 ? `> - **MITRE ATT&CK:** ${mitreList.map(m => `\`${m.id}\` (${m.name})`).join(', ')}` : '',
      watchMatches.length > 0 ? `> - **Watchlist Matches:** ${watchMatches.join(', ')}` : '',
      '',
      '## Quick Summary',
      article.description || 'No summary available.',
      ...(iocLines.length > 0 ? ['', '## Detected Indicators (IOC - Defanged)', ...iocLines] : []),
      '',
      '---',
      '',
      '## Technical Details',
      fullArticleText || article.description || 'Open the original source link for the full technical writeup.',
      '',
      '---',
      '',
      '## Lab & Detection Checklist',
      '- [ ] Can this vulnerability be reproduced in a controlled lab environment?',
      '- [ ] What is the primary attack vector (network packet, unauthenticated HTTP, local CLI)?',
      '- [ ] Is there a public PoC or Nuclei template available?',
      '- [ ] What temporary mitigation or detection rule (WAF / Snort / YARA / Sigma) applies?',
      '',
      '---',
      '',
      '## Anki Flashcard',
      '',
      'START',
      'Basic',
      'TARGET DECK: cybersec',
      `Front: [Threat Intel / Score: ${rank.score}/10] What is the core exploit vector and impact of ${cleanCardTitle}?`,
      `Back: **Priority:** ${rank.score}/10 (${rank.tierLabel})<br>• **Signal:** ${rank.reason}<br>• **Summary:** ${cleanDesc}<br>• **Source:** ${article.source}${safeCves.length > 0 ? `<br>• **CVE:** ${safeCves.join(', ')}` : ''}${maxEpss ? `<br>• **EPSS:** ${maxEpss.epss}%` : ''}`,
      `Tags: from_obsidian, cybersec, threat_intel, ${safeSourceTag}, rank_${Math.floor(rank.score)}`,
      'END'
    ].filter(x => x !== undefined).join('\n');

    const createdFile = await app.vault.create(filePath, noteBody);
    if (plugin && typeof plugin.recordNoteSaved === 'function') {
      await plugin.recordNoteSaved(article);
    }
    if (!silent) {
      new Notice(`CyberSec Pulse: Saved note — ${safeTitle}`);
    }
    return { success: true, alreadyExists: false, filePath, file: createdFile };
  } catch (err) {
    console.error('[CyberSec Pulse] Save error:', err);
    if (!silent) {
      new Notice(`Could not save note: ${err.message}`);
    }
    return { success: false, error: err.message };
  }
}

// Helpers (Safe DOMParser extraction — zero innerHTML)
function sanitizeSnippet(html, maxLen) {
  if (!html) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(html), 'text/html');
    const text = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
    return text.length > maxLen ? text.substring(0, maxLen) + '...' : text;
  } catch (e) {
    const fallback = String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return fallback.length > maxLen ? fallback.substring(0, maxLen) + '...' : fallback;
  }
}

function formatRelativeTime(dateInput) {
  try {
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return '';
    const now = new Date();
    const diffSec = Math.floor((now.getTime() - d.getTime()) / 1000);
    if (diffSec < 60) return 'just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour}h ago`;
    const diffDay = Math.floor(diffHour / 24);
    if (diffDay < 7) return `${diffDay}d ago`;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  } catch (e) {
    return '';
  }
}

// Settings Tab
class CyberSecPulseSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this._saveTimer = null;
  }

  scheduleSave() {
    if (this._saveTimer) window.clearTimeout(this._saveTimer);
    this._saveTimer = window.setTimeout(() => {
      this._saveTimer = null;
      this.plugin.saveSettings();
    }, 350);
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Support on GitHub')
      .setDesc('If CyberSec Pulse helps your security study or workflow, star the repository on GitHub (github.com/Nasuhii/cybersec-pulse).')
      .addButton(btn => btn
        .setButtonText('Star on GitHub')
        .setCta()
        .onClick(() => {
          openSafeExternalUrl('https://github.com/Nasuhii/cybersec-pulse');
        }))
      .addButton(btn => btn
        .setButtonText('Report issue')
        .onClick(() => {
          openSafeExternalUrl('https://github.com/Nasuhii/cybersec-pulse/issues');
        }))
      .addButton(btn => btn
        .setButtonText('GitHub profile')
        .onClick(() => {
          openSafeExternalUrl('https://github.com/Nasuhii');
        }));

    new Setting(containerEl).setName('Appearance').setHeading();

    new Setting(containerEl)
      .setName('Surface theme')
      .setDesc('Native Obsidian mode inherits your active community theme surface and text colors.')
      .addDropdown(drop => drop
        .addOption('obsidian', 'Native Obsidian (recommended)')
        .addOption('signal-wire', 'Signal Wire (standalone dark/light)')
        .setValue(this.plugin.settings.themeMode || 'obsidian')
        .onChange(async (val) => {
          this.plugin.settings.themeMode = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Accent color')
      .setDesc('Automatically follows your Obsidian accent color in real time, or pick a custom override.')
      .addDropdown(drop => drop
        .addOption('obsidian', 'Obsidian accent (auto)')
        .addOption('vermilion', 'Signal red')
        .addOption('amber', 'Radar amber')
        .addOption('emerald', 'Emerald green')
        .addOption('cobalt', 'Cobalt blue')
        .addOption('slate', 'Monochrome')
        .addOption('custom', 'Custom colors')
        .setValue(this.plugin.settings.accentPreset || 'obsidian')
        .onChange(async (val) => {
          this.plugin.settings.accentPreset = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Custom colors')
      .setDesc('Signal, watchlist, and completion colors (applied when custom colors preset is selected).')
      .addColorPicker(cp => cp
        .setValue(this.plugin.settings.customSignalColor || '#ef4444')
        .onChange(async (val) => {
          this.plugin.settings.customSignalColor = val;
          this.plugin.settings.accentPreset = 'custom';
          await this.plugin.saveSettings();
        }))
      .addColorPicker(cp => cp
        .setValue(this.plugin.settings.customWatchColor || '#60a5fa')
        .onChange(async (val) => {
          this.plugin.settings.customWatchColor = val;
          this.plugin.settings.accentPreset = 'custom';
          await this.plugin.saveSettings();
        }))
      .addColorPicker(cp => cp
        .setValue(this.plugin.settings.customOkColor || '#34d399')
        .onChange(async (val) => {
          this.plugin.settings.customOkColor = val;
          this.plugin.settings.accentPreset = 'custom';
          await this.plugin.saveSettings();
        }))
      .addButton(btn => btn
        .setButtonText('Reset to auto')
        .onClick(async () => {
          this.plugin.settings.themeMode = 'obsidian';
          this.plugin.settings.accentPreset = 'obsidian';
          this.plugin.settings.customSignalColor = '#ef4444';
          this.plugin.settings.customWatchColor = '#60a5fa';
          this.plugin.settings.customOkColor = '#34d399';
          await this.plugin.saveSettings();
          this.display();
        }));

    new Setting(containerEl).setName('General').setHeading();

    new Setting(containerEl)
      .setName('Save folder')
      .setDesc('Vault folder where clipped threat notes and papers are saved.')
      .addText(text => text
        .setPlaceholder('CyberSec Pulse/Intel')
        .setValue(this.plugin.settings.saveFolder)
        .onChange((value) => {
          this.plugin.settings.saveFolder = value.trim();
          this.scheduleSave();
        }));

    new Setting(containerEl)
      .setName('Papers PDF folder')
      .setDesc('Vault folder where downloaded arXiv PDFs are stored and opened natively in Obsidian.')
      .addText(text => text
        .setPlaceholder('CyberSec Pulse/Papers')
        .setValue(this.plugin.settings.papersFolder || 'CyberSec Pulse/Papers')
        .onChange((value) => {
          this.plugin.settings.papersFolder = value.trim() || 'CyberSec Pulse/Papers';
          this.scheduleSave();
        }));

    new Setting(containerEl)
      .setName('Briefings folder')
      .setDesc('Vault folder where exported daily briefings and weekly digests are saved.')
      .addText(text => text
        .setPlaceholder('CyberSec Pulse/Briefings')
        .setValue(this.plugin.settings.briefingFolder || 'CyberSec Pulse/Briefings')
        .onChange((value) => {
          this.plugin.settings.briefingFolder = value.trim() || 'CyberSec Pulse/Briefings';
          this.scheduleSave();
        }));

    new Setting(containerEl)
      .setName('Default sort')
      .setDesc('Choose how items are ordered when the feed loads.')
      .addDropdown(drop => drop
        .addOption('rank', 'Priority score (critical first)')
        .addOption('date', 'Newest first (date)')
        .setValue(this.plugin.settings.defaultSortBy || 'rank')
        .onChange(async (val) => {
          this.plugin.settings.defaultSortBy = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl).setName('Reading streak and daily notes').setHeading();

    new Setting(containerEl)
      .setName('Auto-check daily note task')
      .setDesc('Automatically checks off a CyberSec Pulse checklist item in your daily note after your first read of the day.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.autoCheckDailyNote !== false)
        .onChange(async (val) => {
          this.plugin.settings.autoCheckDailyNote = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Daily notes folder')
      .setDesc('Folder containing YYYY-MM-DD.md daily notes.')
      .addText(text => text
        .setPlaceholder('Daily Notes')
        .setValue(this.plugin.settings.dailyNotesFolder || 'Daily Notes')
        .onChange((val) => {
          this.plugin.settings.dailyNotesFolder = val.trim() || 'Daily Notes';
          this.scheduleSave();
        }));

    const streakNow = this.plugin.getStreakInfo();
    const rankNow = this.plugin.getReaderRankInfo();
    new Setting(containerEl)
      .setName('Reading streak and radar')
      .setDesc(`Current rank: ${rankNow.current.title} (${rankNow.xp} pts) · Active streak: ${streakNow.currentStreak}d · Best: ${streakNow.bestStreak}d`)
      .addButton(btn => btn
        .setButtonText('Open radar')
        .onClick(() => {
          new ReadingProgressModal(this.app, this.plugin).open();
        }));

    new Setting(containerEl)
      .setName('Clear read history')
      .setDesc(`Currently tracking ${Array.isArray(this.plugin.settings.readIds) ? this.plugin.settings.readIds.length : 0} read items.`)
      .addButton(btn => btn
        .setButtonText('Clear history')
        .onClick(async () => {
          this.plugin.settings.readIds = [];
          this.plugin.settings.dailyReadLog = {};
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
          new Notice('CyberSec Pulse: Read history cleared.');
          this.display();
        }));

    new Setting(containerEl).setName('Threat intelligence enrichment').setHeading();

    new Setting(containerEl)
      .setName('Fetch FIRST.org EPSS scores')
      .setDesc('Shows live 30-day exploitation probability and percentiles for detected CVEs.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableEpssEnrichment !== false)
        .onChange(async (val) => {
          this.plugin.settings.enableEpssEnrichment = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Map MITRE ATT&CK techniques')
      .setDesc('Automatically tags matching techniques (such as T1190, T1068, T1059) in the reader and clipped notes.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableMitreMapping !== false)
        .onChange(async (val) => {
          this.plugin.settings.enableMitreMapping = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Extract and defang IOCs')
      .setDesc('Extracts public IPs, file hashes, and defanged domains with quick VirusTotal, Shodan, and AbuseIPDB pivots.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableIocExtraction !== false)
        .onChange(async (val) => {
          this.plugin.settings.enableIocExtraction = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Cluster duplicate CVEs')
      .setDesc('Groups stories covering the same CVE across multiple feeds into one row.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.clusterByCVE !== false)
        .onChange(async (val) => {
          this.plugin.settings.clusterByCVE = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Export briefings')
      .setDesc('Generate a daily threat briefing or a 7-day weekly digest as a Markdown note.')
      .addButton(btn => btn
        .setButtonText('Daily briefing')
        .onClick(async () => {
          await this.plugin.exportDailyBriefing();
        }))
      .addButton(btn => btn
        .setButtonText('Weekly digest')
        .onClick(async () => {
          await this.plugin.exportWeeklyDigest();
        }));

    new Setting(containerEl).setName('Watchlist, mute filter, and custom RSS').setHeading();

    new Setting(containerEl)
      .setName('Watchlist keywords')
      .setDesc('Comma-separated keywords (for example: Ivanti, Fortinet, LLM, SQLi, kernel). Matches are boosted and grouped in the Watch tab.')
      .addTextArea(area => {
        area
          .setPlaceholder('Ivanti, Fortinet, LLM, SQLi, RCE, kernel, Zero-Day')
          .setValue(this.plugin.settings.watchlistKeywords || '')
          .onChange((val) => {
            this.plugin.settings.watchlistKeywords = val;
            this.scheduleSave();
          });
        area.inputEl.rows = 3;
        area.inputEl.style.width = '100%';
      });

    new Setting(containerEl)
      .setName('Mute keywords')
      .setDesc('Comma-separated keywords to hide from the feed (for example: webinar, sponsored, funding).')
      .addText(text => text
        .setPlaceholder('webinar, sponsored, funding')
        .setValue(this.plugin.settings.muteKeywords || '')
        .onChange((val) => {
          this.plugin.settings.muteKeywords = val;
          this.scheduleSave();
        }));

    new Setting(containerEl)
      .setName('Custom RSS and Atom feeds')
      .setDesc('One feed per line: Name | https://example.com/feed.xml (or just a URL).')
      .addTextArea(area => {
        area
          .setPlaceholder('Project Zero | https://googleprojectzero.blogspot.com/feeds/posts/default\nKrebs on Security | https://krebsonsecurity.com/feed/')
          .setValue(this.plugin.settings.customFeeds || '')
          .onChange((val) => {
            this.plugin.settings.customFeeds = val;
            this.scheduleSave();
          });
        area.inputEl.rows = 4;
        area.inputEl.style.width = '100%';
      });

    new Setting(containerEl).setName('Auto-clipper and rotation').setHeading();

    new Setting(containerEl)
      .setName('Auto-clip high-priority items')
      .setDesc('Automatically saves qualifying items as Markdown notes when feeds refresh.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.autoSaveEnabled)
        .onChange(async (val) => {
          this.plugin.settings.autoSaveEnabled = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Minimum rank for auto-clip')
      .setDesc('Only auto-clip items scoring at or above this threshold.')
      .addSlider(slider => slider
        .setLimits(5.0, 9.5, 0.5)
        .setValue(this.plugin.settings.autoSaveMinRank || 8.5)
        .setDynamicTooltip()
        .onChange(async (val) => {
          this.plugin.settings.autoSaveMinRank = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Fetch full web content')
      .setDesc('Extracts full article paragraphs into the reader and clipped Markdown notes.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.fetchFullContent)
        .onChange(async (val) => {
          this.plugin.settings.fetchFullContent = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Auto-clip limit per refresh')
      .setDesc('Maximum number of new notes to create during a single sync.')
      .addSlider(slider => slider
        .setLimits(1, 25, 1)
        .setValue(this.plugin.settings.autoSaveLimit || 10)
        .setDynamicTooltip()
        .onChange(async (val) => {
          this.plugin.settings.autoSaveLimit = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Only auto-clip items with CVE')
      .setDesc('Restricts auto-clipping to items referencing an official CVE identifier.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.autoSaveOnlyCVE)
        .onChange(async (val) => {
          this.plugin.settings.autoSaveOnlyCVE = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Clip visible feed now')
      .setDesc('Immediately clips the currently loaded feed items into your save folder.')
      .addButton(btn => btn
        .setButtonText('Sync and clip now')
        .setCta()
        .onClick(async () => {
          const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC);
          if (leaves.length > 0 && leaves[0].view) {
            await leaves[0].view.saveAllArticles(leaves[0].view.filteredArticles, false);
          } else {
            await this.plugin.autoFetchAndSaveAll(false);
          }
        }));

    let rotDropRef = null;
    let rotTextRef = null;
    const presetRotValues = new Set(['30', '60', '180', '300', '600', '900']);
    const curRotStr = String(this.plugin.settings.rotationIntervalSec || 300);

    new Setting(containerEl)
      .setName('Spotlight rotation interval')
      .setDesc('How long each spotlight story remains active before advancing.')
      .addDropdown(drop => {
        rotDropRef = drop;
        drop
          .addOption('30', '30 seconds')
          .addOption('60', '1 minute')
          .addOption('180', '3 minutes')
          .addOption('300', '5 minutes (default)')
          .addOption('600', '10 minutes')
          .addOption('900', '15 minutes')
          .addOption('custom', 'Custom')
          .setValue(presetRotValues.has(curRotStr) ? curRotStr : 'custom')
          .onChange(async (val) => {
            if (val === 'custom') return;
            const num = parseInt(val, 10) || 300;
            this.plugin.settings.rotationIntervalSec = num;
            if (rotTextRef) rotTextRef.setValue(String(num));
            await this.plugin.saveSettings();
          });
      })
      .addText(text => {
        rotTextRef = text;
        text
          .setPlaceholder('300')
          .setValue(curRotStr)
          .onChange((val) => {
            const num = parseInt(val, 10);
            if (!isNaN(num) && num >= 5) {
              this.plugin.settings.rotationIntervalSec = num;
              if (rotDropRef) {
                rotDropRef.setValue(presetRotValues.has(String(num)) ? String(num) : 'custom');
              }
              this.scheduleSave();
            }
          });
      });

    new Setting(containerEl)
      .setName('Max items per feed')
      .setDesc('Number of latest items to pull from each intelligence source.')
      .addSlider(slider => slider
        .setLimits(5, 30, 5)
        .setValue(this.plugin.settings.maxItemsPerFeed)
        .setDynamicTooltip()
        .onChange(async (val) => {
          this.plugin.settings.maxItemsPerFeed = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl).setName('Intelligence streams').setHeading();

    new Setting(containerEl)
      .setName('CISA KEV catalog')
      .setDesc('Official Known Exploited Vulnerabilities catalog (JSON).')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableCISA)
        .onChange(async (v) => {
          this.plugin.settings.enableCISA = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('BleepingComputer')
      .setDesc('Ransomware and high-impact security breaches.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableBleeping)
        .onChange(async (v) => {
          this.plugin.settings.enableBleeping = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('The Hacker News')
      .setDesc('Global cybersecurity journalism and breaking advisories.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableTHN)
        .onChange(async (v) => {
          this.plugin.settings.enableTHN = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('PortSwigger Research')
      .setDesc('Burp Suite research and novel web attack vectors.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enablePortSwigger)
        .onChange(async (v) => {
          this.plugin.settings.enablePortSwigger = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Reddit r/netsec (with Krebs on Security fallback)')
      .setDesc('Community technical writeups; automatically falls back to Krebs on Security if Reddit rate-limits.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableNetsec)
        .onChange(async (v) => {
          this.plugin.settings.enableNetsec = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('USOM (with CISA Advisories fallback)')
      .setDesc('CERT threat advisories; automatically falls back to CISA Cybersecurity Advisories when USOM RSS is unavailable.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableUSOM)
        .onChange(async (v) => {
          this.plugin.settings.enableUSOM = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('arXiv cs.CR (Cryptography and Security)')
      .setDesc('Recent academic cybersecurity preprints from arXiv cs.CR.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableArxivPapers !== false)
        .onChange(async (v) => {
          this.plugin.settings.enableArxivPapers = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('arXiv cs.AI (Artificial Intelligence)')
      .setDesc('Agentic pentesting, LLM security, and reasoning research.')
      .addToggle(toggle => toggle
        .setValue(Boolean(this.plugin.settings.enableArxivAI))
        .onChange(async (v) => {
          this.plugin.settings.enableArxivAI = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('arXiv cs.NI (Networking and Internet Architecture)')
      .setDesc('Network security, traffic analysis, and NIDS preprints.')
      .addToggle(toggle => toggle
        .setValue(Boolean(this.plugin.settings.enableArxivNI))
        .onChange(async (v) => {
          this.plugin.settings.enableArxivNI = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('arXiv cs.LG (Machine Learning)')
      .setDesc('Conformal prediction, anomaly detection, and adversarial ML.')
      .addToggle(toggle => toggle
        .setValue(Boolean(this.plugin.settings.enableArxivLG))
        .onChange(async (v) => {
          this.plugin.settings.enableArxivLG = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Curated LLM and pentest paper library')
      .setDesc('Includes foundational LLM pentesting papers (VulnBot, PentestGPT, AutoPenBench, P2SQL) in the Papers tab.')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableCuratedPapers !== false)
        .onChange(async (v) => {
          this.plugin.settings.enableCuratedPapers = v;
          await this.plugin.saveSettings();
        }));
  }
}

module.exports = CyberSecPulsePlugin;
