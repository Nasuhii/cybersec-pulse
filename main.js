const {
  Plugin,
  ItemView,
  PluginSettingTab,
  Setting,
  Notice,
  Modal,
  requestUrl,
  normalizePath,
  setIcon
} = require('obsidian');

const VIEW_TYPE_CYBERSEC = 'cybersec-pulse-view';

const DEFAULT_SETTINGS = {
  saveFolder: 'Areas/CyberSecurity/Haberler',
  dailyNotesFolder: 'Daily_Notes',
  briefingFolder: 'Areas/CyberSecurity/Haberler',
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
    const sig = settings.customSignalColor || '#ef4444';
    el.style.setProperty('--cp-signal', sig);
    el.style.setProperty('--cp-signal-hover', sig);
    el.style.setProperty('--cp-signal-text', sig);
    el.style.setProperty('--cp-signal-on', getContrastOnHex(sig));
    el.style.setProperty('--cp-signal-soft', hexToRgba(sig, 0.14));
    el.style.setProperty('--cp-signal-border', hexToRgba(sig, 0.34));

    const watch = settings.customWatchColor || '#60a5fa';
    const ok = settings.customOkColor || '#34d399';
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

  const rawIps = normalized.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) || [];
  const ips = [...new Set(rawIps.filter(ip => !isPrivateOrInvalidIP(ip)))].slice(0, 8);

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
    const primaryCve = Array.isArray(art.cves) && art.cves.length > 0 ? art.cves[0].toUpperCase() : null;
    if (!primaryCve) {
      result.push(Object.assign({}, art, { relatedSources: [] }));
      continue;
    }

    if (!cveMap.has(primaryCve)) {
      const lead = Object.assign({}, art, { relatedSources: [] });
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
        // Merge any additional CVEs
        if (Array.isArray(art.cves)) {
          art.cves.forEach(c => {
            if (!lead.cves.includes(c)) lead.cves.push(c);
          });
        }
      }
    }
  }

  return result;
}

// In-memory cache for FIRST.org EPSS scores: cve -> { epss, percentile, date }
const EPSS_CACHE = new Map();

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
// OKUMA SERİSİ (STREAK) & AKADEMİK OKUR RÜTBE SİSTEMİ
// Öğrencilik ve makale okuma kültürüne uygun 8 kademeli ilerleme sistemi
// ==========================================================================
const READER_RANKS = [
  { level: 1, title: 'Taze Okur', minXp: 0, desc: 'Günlük tehdit raporu ve makale okuma ritmini kuran öğrenci' },
  { level: 2, title: 'Düzenli Takipçi', minXp: 60, desc: 'Güncel güvenlik akışını aksatmadan takip eden okur' },
  { level: 3, title: 'Not Tutucu', minXp: 150, desc: 'Okuduğunu Vault notuna dönüştürerek bilgi biriktiren' },
  { level: 4, title: 'Makale Çırağı', minXp: 300, desc: 'Haber özetlerinin ötesine geçip akademik makalelere giren' },
  { level: 5, title: 'Analitik Okur', minXp: 520, desc: 'CVE, EPSS ve saldırı mekanizmalarını kök nedenle inceleyen' },
  { level: 6, title: 'Literatür Tarayıcı', minXp: 820, desc: 'Çoklu kaynak ve arXiv makale disiplini oturmuş araştırmacı' },
  { level: 7, title: 'Seminer Okuru', minXp: 1200, desc: 'Makaleleri özetleyip sunabilecek düzeyde literatür hakimiyeti' },
  { level: 8, title: 'Baş Araştırmacı', minXp: 1750, desc: 'Uzun soluklu seri, derin makale ve arşiv birikimi' }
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
      name = extractDomain(url) || `Özel RSS ${idx + 1}`;
    }
    if (/^https?:\/\//i.test(url)) {
      parsed.push({
        id: `custom-${idx}`,
        name: name || extractDomain(url) || `Özel RSS ${idx + 1}`,
        code: (name || extractDomain(url) || 'rss').toLowerCase().slice(0, 14),
        type: 'rss',
        url,
        isCustom: true
      });
    }
  });
  return parsed;
}

async function fetchEpssBatch(cves) {
  if (!Array.isArray(cves) || cves.length === 0) return;
  const uncached = [...new Set(cves.map(c => String(c).toUpperCase()))]
    .filter(c => /^CVE-\d{4}-\d{4,7}$/.test(c) && !EPSS_CACHE.has(c));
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
        EPSS_CACHE.set(key, {
          epss: Math.round(parseFloat(entry.epss) * 1000) / 10, // 0.0 - 100.0
          percentile: Math.round(parseFloat(entry.percentile) * 1000) / 10,
          date: entry.date || ''
        });
      });
      // Mark queried CVEs with no EPSS record as null so we don't re-query endlessly
      chunk.forEach(c => {
        if (!seen.has(c)) EPSS_CACHE.set(c, null);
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
    const rec = EPSS_CACHE.get(String(cve).toUpperCase());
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
    url: 'https://www.reddit.com/r/netsec/.rss'
  },
  {
    id: 'usom',
    name: 'USOM',
    code: 'usom',
    type: 'rss',
    url: 'https://www.usom.gov.tr/rss/tehdit.rss'
  },
  {
    id: 'arxiv',
    name: 'arXiv cs.CR',
    code: 'arxiv',
    type: 'arxiv',
    url: 'https://rss.arxiv.org/rss/cs.CR'
  },
  {
    id: 'arxiv-ai',
    name: 'arXiv cs.AI',
    code: 'arxiv-ai',
    type: 'arxiv',
    url: 'https://rss.arxiv.org/rss/cs.AI'
  },
  {
    id: 'arxiv-ni',
    name: 'arXiv cs.NI',
    code: 'arxiv-ni',
    type: 'arxiv',
    url: 'https://rss.arxiv.org/rss/cs.NI'
  },
  {
    id: 'arxiv-lg',
    name: 'arXiv cs.LG',
    code: 'arxiv-lg',
    type: 'arxiv',
    url: 'https://rss.arxiv.org/rss/cs.LG'
  }
];

const CURATED_PAPERS = [
  {
    id: 'arxiv:2501.13411',
    arxivId: '2501.13411',
    title: 'VulnBot: Autonomous Penetration Testing for A Multi-Agent Collaborative Framework',
    authors: 'He Kong et al. (Chinese Academy of Sciences)',
    description: 'Recon, Scanning ve Exploitation rollerini 3 uzman ajana ayıran, PTG (Penetration Task Graph / DAG), Summarizer ve RAG (Memory Retriever) ile tam otonom pentest yapan çoklu ajan mimarisi.',
    abstract: 'VulnBot simulates human red-teaming workflows by decomposing penetration testing into specialized Reconnaissance, Scanning, and Exploitation agents coordinated via a Penetration Task Graph (PTG / DAG). It combines Planner, Generator, Executor, Summarizer, and RAG Memory Retriever modules and is evaluated on AutoPenBench real-world tasks.',
    link: 'https://arxiv.org/abs/2501.13411',
    pdfLink: 'https://arxiv.org/pdf/2501.13411',
    htmlLink: 'https://arxiv.org/html/2501.13411',
    source: 'Seçilmiş Makale',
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
    description: 'Önceden hiçbir zafiyet bilgisi verilmeden GPT-4 ajanlarının Blind SQLi, XSS, Path Traversal ve CSRF dahil 15 web açığını sıfırdan keşfedip sömürmesini inceleyen öncü çalışma.',
    abstract: 'Demonstrates that frontier LLM agents equipped with browser and terminal tools can autonomously discover and exploit 15 web security vulnerabilities—including complex blind SQL injection with schema extraction, XSS, Path Traversal, and CSRF—without prior knowledge of the flaw.',
    link: 'https://arxiv.org/abs/2402.06664',
    pdfLink: 'https://arxiv.org/pdf/2402.06664',
    htmlLink: 'https://arxiv.org/html/2402.06664',
    source: 'Seçilmiş Makale',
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
    description: 'VulnBot\'un test edildiği resmi arena: Web, Access Control, Network ve gerçek CVE\'lerden oluşan 33 Docker konteynerli açık kaynak pentest benchmarkı.',
    abstract: 'Introduces an open-source, containerized evaluation suite of 33 penetration testing tasks (in-vitro & real-world CVEs) with structured command and stage milestones to benchmark autonomous LLM pentesting agents.',
    link: 'https://arxiv.org/abs/2410.03225',
    pdfLink: 'https://arxiv.org/pdf/2410.03225',
    htmlLink: 'https://arxiv.org/html/2410.03225',
    source: 'Seçilmiş Makale',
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
    description: 'VulnBot\'un en yakın rakibi: Keşif, arama ve sömürme aşamalarını çoklu ajan + RAG ile otomatize eden kapsamlı pentest çerçevesi.',
    abstract: 'A multi-agent automated penetration testing framework leveraging LLM agents, Retrieval-Augmented Generation (RAG), and structured task planning across reconnaissance, vulnerability search, and exploitation.',
    link: 'https://arxiv.org/abs/2411.05185',
    pdfLink: 'https://arxiv.org/pdf/2411.05185',
    htmlLink: 'https://arxiv.org/html/2411.05185',
    source: 'Seçilmiş Makale',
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
    description: 'Metasploitable / HTB / VulnHub makinelerinde LLM bağlam kaybını 3 modül (Reasoning, Generation, Parsing) ve Pentesting Task Tree (PTT) ile çözen temel makale.',
    abstract: 'Benchmarks LLMs on real-world penetration testing targets and introduces PentestGPT, using a Pentesting Task Tree (PTT) across Reasoning, Generation, and Parsing modules to overcome context loss.',
    link: 'https://arxiv.org/abs/2308.06782',
    pdfLink: 'https://arxiv.org/pdf/2308.06782',
    htmlLink: 'https://arxiv.org/html/2308.06782',
    source: 'Seçilmiş Makale',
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
    description: 'LangChain / Text-to-SQL kullanan web uygulamalarında Prompt Injection üzerinden doğrudan SQL Injection (P2SQL) saldırısı ve 4 savunma katmanı.',
    abstract: 'Investigates Prompt-to-SQL (P2SQL) injections against LLM-integrated web applications built with LangChain, demonstrating unauthorized data extraction and destructive SQL execution across 7 LLMs, along with 4 defense mechanisms.',
    link: 'https://arxiv.org/abs/2308.01990',
    pdfLink: 'https://arxiv.org/pdf/2308.01990',
    htmlLink: 'https://arxiv.org/html/2308.01990',
    source: 'Seçilmiş Makale',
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
    description: '1. aşamada otonom pentest ile zafiyetleri bulup, 2. aşamada en optimal yama ve savunma (remediation) stratejisini üreten Red+Blue LLM çerçevesi.',
    abstract: 'Proposes a two-stage LLM framework combining automated penetration testing (Counterfactual Prompting & attack planning) with optimal vulnerability remediation under resource constraints.',
    link: 'https://arxiv.org/abs/2407.17788',
    pdfLink: 'https://arxiv.org/pdf/2407.17788',
    htmlLink: 'https://arxiv.org/html/2407.17788',
    source: 'Seçilmiş Makale',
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
    description: 'SQLi, XSS ve Path Traversal gibi web zafiyetlerine odaklanan uzman alt-ajanları bir planlayıcı altında koordine eden Zero-Day sömürü mimarisi.',
    abstract: 'Introduces a Hierarchical Planning and Task-Specific Agents (HPTSA) system where a planning agent delegates web vulnerability exploration (SQLi, XSS, Path Traversal, CSRF) to specialized sub-agents.',
    link: 'https://arxiv.org/abs/2406.01637',
    pdfLink: 'https://arxiv.org/pdf/2406.01637',
    htmlLink: 'https://arxiv.org/html/2406.01637',
    source: 'Seçilmiş Makale',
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
    description: 'Web pentestinde sonsuz döngüye giren LLM ajanlarını Sonlu Durum Makinesi (Penetration Testing State Machine / FSM) ile disipline sokan çalışma.',
    abstract: 'Evaluates end-to-end automated web penetration testing and introduces a Penetration Testing State Machine (PSM) based on FSM principles to eliminate agent loops and context degradation.',
    link: 'https://arxiv.org/abs/2411.01236',
    pdfLink: 'https://arxiv.org/pdf/2411.01236',
    htmlLink: 'https://arxiv.org/html/2411.01236',
    source: 'Seçilmiş Makale',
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
    description: 'VulnBot\'un kıyasladığı, terminal komutlarıyla uçtan uca saldırı adımlarını otomatik uygulayan LLM güdümlü sızma sistemi.',
    abstract: 'Presents AutoAttacker, an LLM-guided system capable of autonomously generating and executing hands-on-keyboard terminal attack commands across simulated enterprise environments.',
    link: 'https://arxiv.org/abs/2403.01038',
    pdfLink: 'https://arxiv.org/pdf/2403.01038',
    htmlLink: 'https://arxiv.org/html/2403.01038',
    source: 'Seçilmiş Makale',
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
    description: 'Planner + Summarizer çift modüllü ajan tasarımı ve CTF/pentest değerlendirme altyapısı.',
    abstract: 'Introduces HackSynth, a dual-module Planner and Summarizer autonomous penetration testing agent benchmarked across hundreds of cybersecurity challenges.',
    link: 'https://arxiv.org/abs/2412.01778',
    pdfLink: 'https://arxiv.org/pdf/2412.01778',
    htmlLink: 'https://arxiv.org/html/2412.01778',
    source: 'Seçilmiş Makale',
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
    description: 'Metasploitable mantığındaki zafiyetli Linux VM\'lere SSH geri besleme döngüsüyle bağlanıp otonom yetki yükseltme ve keşif yapan ilk deneylerden.',
    abstract: 'Explores autonomous LLM-driven penetration testing through high-level planning and low-level SSH command feedback loops against intentionally vulnerable Linux virtual machines.',
    link: 'https://arxiv.org/abs/2308.00121',
    pdfLink: 'https://arxiv.org/pdf/2308.00121',
    htmlLink: 'https://arxiv.org/html/2308.00121',
    source: 'Seçilmiş Makale',
    sourceId: 'papers',
    sourceCode: 'paper',
    date: '2023-07-31T00:00:00Z',
    cves: [],
    isPaper: true
  },
  {
    id: 'portswigger:llm-attacks',
    title: 'PortSwigger Web Security Academy: Web LLM Attacks (Ücretsiz Lablar)',
    authors: 'PortSwigger Research',
    description: 'Prompt Injection, Indirect Prompt Injection, LLM API Abuse (SQLi, Path Traversal, OS Command Injection) ve Insecure Output Handling (XSS) uygulamalı rehber + lablar.',
    abstract: 'Hands-on training guide and interactive labs covering Web LLM attacks: exploiting LLM APIs, indirect prompt injection, insecure output handling leading to XSS, and chaining LLM flaws into SQLi or path traversal.',
    link: 'https://portswigger.net/web-security/llm-attacks',
    source: 'Seçilmiş Makale',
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
// SİBER GÜVENLİK ÖĞRENCİSİ ÖNCELİK VE SIRALAMA SİSTEMİ (RANK: 1.0 - 10.0)
// Bir siber güvenlik öğrencisinin kesinlikle okuması / labda incelemesi
// gereken teknik zafiyet mekanizmalarına yüksek puan verirken; kurumsal PR,
// şirket fonlamaları ve borsa haberlerini filtreler.
// ==========================================================================
function calculateStudentRank(article, watchlist = []) {
  const title = (article.title || '').toLowerCase();
  const desc = (article.description || '').toLowerCase();
  const text = `${title} ${desc}`;
  const sourceId = (article.sourceId || '').toLowerCase();
  const cves = article.cves || [];

  let score = 5.0; // Temel başlangıç puanı
  const reasons = [];
  const tags = [];
  const watchMatches = [];

  // 0. Kişisel Watchlist Anahtar Kelime Eşleşmesi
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
      reasons.push(`Takip listesi eşleşmesi: ${watchMatches.slice(0, 3).join(', ')}`);
    }
  }

  // 1. Kaynak Güvenilirliği & Eğitim Önceliği
  if (article.readingNow) {
    score = 9.9;
    reasons.push('Aktif okunan makale (VulnBot)');
    tags.push('Okunuyor');
  } else if (sourceId === 'papers') {
    score += 2.6;
    reasons.push('Seçilmiş Akademik Makale (LLM × Pentest / Web Exploit)');
    tags.push('Makale');
  } else if (sourceId === 'arxiv' || sourceId.startsWith('arxiv-')) {
    score += 2.0;
    reasons.push(`${article.source || 'arXiv'}: Güncel Akademik Araştırma Makalesi`);
    tags.push(article.source || 'arXiv');
  } else if (sourceId === 'cisa') {
    score += 2.5;
    reasons.push('CISA KEV: Doğada aktif sömürülen zafiyet');
    tags.push('CISA KEV');
  } else if (sourceId === 'portswigger') {
    score += 2.4;
    reasons.push('PortSwigger: İleri Düzey Web Zafiyeti Araştırması');
    tags.push('Web Pentest');
  } else if (sourceId === 'netsec') {
    score += 1.6;
    reasons.push('r/netsec: Derin Teknik Analiz & PoC');
    tags.push('NetSec');
  } else if (sourceId === 'usom') {
    score += 1.4;
    reasons.push('USOM: Ulusal Tehdit Bildirimi');
    tags.push('USOM');
  } else if (article.isCustom) {
    score += 1.0;
    reasons.push(`Özel RSS kaynağı (${article.source})`);
  } else if (sourceId === 'bleeping' || sourceId === 'thn') {
    score += 0.5;
  }

  // 2. Resmi CVE Varlığı & EPSS Sinyali
  if (cves.length > 0) {
    score += 1.2;
    tags.push(`${cves.length} CVE`);
    const maxEpss = getArticleMaxEpss(article);
    if (maxEpss && maxEpss.epss >= 30) {
      score += 0.8;
      reasons.push(`Yüksek EPSS istismar olasılığı (%${maxEpss.epss})`);
    }
  }

  // 3. Siber Güvenlik Öğrencisi Müfredatı & Uygulamalı Pentest Başlıkları
  if (/\b(rce|remote code execution|command injection|arbitrary code execution|code execution|uzaktan kod y[uü]r[uü]tme)\b/i.test(text)) {
    score += 2.6;
    reasons.push('Kritik RCE: Uzaktan Kod Yürütme Mekanizması');
    tags.push('RCE');
  }

  if (/\b(sql injection|sqli|cross-site scripting|xss|ssrf|server-side request forgery|csrf|idor|insecure direct object|path traversal|directory traversal|local file inclusion|lfi|rfi|ssti|template injection|deserialization|auth bypass|authentication bypass|broken access control|session hijacking)\b/i.test(text)) {
    score += 2.3;
    reasons.push('Web Zafiyeti Mekanizması (Pentest Müfredatı)');
    tags.push('Web Exploit');
  }

  if (/\b(zero-day|0-day|zero day|sıfır[- ]gün|buffer overflow|heap overflow|use-after-free|uaf|memory corruption|privilege escalation|privesc|yetki y[uü]kseltme|local privilege escalation|lpe|kernel exploit)\b/i.test(text)) {
    score += 2.2;
    reasons.push('Sıfır-Gün / Bellek Bozulması / Yetki Yükseltme');
    tags.push('PrivEsc/0-Day');
  }

  if (/\b(poc|proof of concept|exploit released|weaponized|metasploit|nuclei|reverse shell|web shell|exploit script|github repository)\b/i.test(text)) {
    score += 1.8;
    reasons.push('Çalışan PoC / İstismar Kodu Yayında');
    tags.push('PoC');
  }

  if (/\b(llm|large language model|prompt injection|jailbreak|multi-agent|autonomous penetration|penetration testing|pentest|rag|agentic|p2sql|vulnbot|pentestgpt)\b/i.test(text)) {
    score += 2.2;
    reasons.push('LLM Güvenliği & Otonom Pentest Araştırması');
    tags.push('LLM Sec');
  }

  if (/\b(active directory|kerberos|domain controller|smb|ntlm|golden ticket|silver ticket|pass-the-hash|bloodhound|ldap|lateral movement|pivoting|tunneling|c2|command and control|cobalt strike|ransomware|wireshark|packet|nids|intrusion detection|conformal prediction|adversarial|anomaly detection|botnet|malware)\b/i.test(text)) {
    score += 1.6;
    reasons.push('Kurumsal Ağ, AD & Protokol Analizi');
    tags.push('AD/Network');
  }

  // 4. Düşük Öncelikli PR / Finans Filtresi
  if (/\b(raises|funding|series [a-d]|valuation|\$\d+ million|\$\d+ billion|acquires|acquisition|merger|ipo|quarterly earnings|revenue grew|venture capital|stock plunged|stock surges|antitrust lawsuit|patent infringement|legal battle|ceo steps down|appointed ceo)\b/i.test(text)) {
    score -= 3.5;
    reasons.push('Kurumsal Finans / PR Haberi');
    tags.push('PR');
  }

  if (/\b(white house|executive order|eu parliament|senate committee|gdpr fine|compliance audit|policy framework)\b/i.test(text) && !/\b(cve|vulnerability|exploit|rce)\b/i.test(text)) {
    score -= 2.0;
    reasons.push('Regülasyon Duyurusu');
  }

  score = Math.max(1.0, Math.min(10.0, score));
  score = Math.round(score * 10) / 10;

  let tier = 'medium';
  let tierLabel = 'Orta';
  if (score >= 8.5) {
    tier = 'must-read';
    tierLabel = 'Kritik';
  } else if (score >= 7.0) {
    tier = 'high';
    tierLabel = 'Yüksek';
  } else if (score < 5.0) {
    tier = 'low';
    tierLabel = 'Düşük';
  }

  const primaryReason = reasons.length > 0 ? reasons.slice(0, 2).join(' · ') : 'Genel Güvenlik Tehdidi';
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

// Helper: Öğrenci için tavsiye cümlesi
function getStudentRecommendation(rank) {
  if (rank.score >= 8.5) {
    return 'Bu konu vahşi doğada aktif sömürülen veya temel exploit zincirine (RCE, Auth Bypass, CISA KEV) dayanan kritik bir gelişmedir. Bir siber güvenlik öğrencisinin teoriyi geçip lab ortamında (Burp Suite, Wireshark, Metasploit) zafiyet mekanizmasını kesinlikle incelemesi önerilir.';
  } else if (rank.score >= 7.0) {
    return 'Önemli teknik ayrıntılar ve pratik istismar/savunma mekanizmaları barındırmaktadır. SOC analizi veya web pentest çalışmalarınızda karşıt-önlem (mitigation) ve tespit (detection) yöntemlerini incelemeniz tavsiye edilir.';
  } else if (rank.score >= 5.0) {
    return 'Genel tehdit farkındalığı ve sektör takibi için okunabilir orta öncelikli bir gelişmedir.';
  } else {
    return 'Teknik istismar veya zafiyet analizi barındırmayan kurumsal/finansal bir haberdir. Teknik çalışma zamanınızı daha yüksek öncelikli (8.5+) zafiyet analizlerine ayırmanız önerilir.';
  }
}

class CyberSecPulsePlugin extends Plugin {
  async onload() {
    console.log('[CyberSec Pulse] Plugin loaded.');
    await this.loadSettings();

    this.registerView(VIEW_TYPE_CYBERSEC, (leaf) => new CyberSecPulseView(leaf, this));

    this.addRibbonIcon('shield', 'CyberSec Pulse: Threat Radar', () => {
      this.activateView();
    });

    this.addCommand({
      id: 'open-cybersec-pulse-panel',
      name: 'Open CyberSec Pulse Radar',
      callback: () => this.activateView()
    });

    this.addCommand({
      id: 'open-cybersec-pulse-papers',
      name: 'Siber Güvenlik Makalelerini Aç (Academic Papers / arXiv cs.CR)',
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
      name: 'Mevcut Haberi Not Olarak Kaydet (Save Current Article to Vault)',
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
      id: 'save-all-feeds-to-vault',
      name: 'Tüm Haber Akışını Vault\'a Not Olarak Kaydet (Auto-Clip All)',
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
      name: 'Haberleri Yenile ve Otomatik Not Al (Refresh & Auto-Save)',
      callback: async () => {
        await this.autoFetchAndSaveAll(false);
      }
    });

    // Conflict-free unbound global commands (user can optionally assign hotkeys in Settings -> Hotkeys)
    this.addCommand({
      id: 'cybersec-pulse-next-story',
      name: 'Sonraki Habere Geç (Next Threat)',
      callback: () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.nextArticle === 'function') {
          leaf.view.nextArticle();
        }
      }
    });

    this.addCommand({
      id: 'cybersec-pulse-prev-story',
      name: 'Önceki Habere Geç (Previous Threat)',
      callback: () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.prevArticle === 'function') {
          leaf.view.prevArticle();
        }
      }
    });

    this.addCommand({
      id: 'cybersec-pulse-open-reader',
      name: 'Seçili Haberi Okuyucuda Aç (Open Selected in Reader)',
      callback: () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.openCurrentInReader === 'function') {
          leaf.view.openCurrentInReader();
        }
      }
    });

    this.addCommand({
      id: 'cybersec-pulse-toggle-read',
      name: 'Seçili Haberin Okundu Durumunu Değiştir (Toggle Read)',
      callback: async () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.toggleCurrentRead === 'function') {
          await leaf.view.toggleCurrentRead();
        }
      }
    });

    this.addCommand({
      id: 'cybersec-pulse-refresh-feeds',
      name: 'Akışları Yenile (Refresh Feeds)',
      callback: async () => {
        const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC)[0];
        if (leaf && leaf.view && typeof leaf.view.fetchAllFeeds === 'function') {
          await leaf.view.fetchAllFeeds();
        }
      }
    });

    this.addCommand({
      id: 'cybersec-pulse-export-briefing',
      name: 'Günlük Tehdit Bülteni Oluştur (Export Daily Briefing)',
      callback: async () => {
        await this.exportDailyBriefing();
      }
    });

    this.addCommand({
      id: 'cybersec-pulse-reading-progress',
      name: 'Okuma Serisi ve Rütbe Durumunu Aç (Open Reading Streak & Rank)',
      callback: () => {
        new ReadingProgressModal(this.app, this).open();
      }
    });

    this.addCommand({
      id: 'cybersec-pulse-export-weekly',
      name: 'Haftalık Tehdit ve Okuma Özeti Oluştur (Export Weekly Digest)',
      callback: async () => {
        await this.exportWeeklyDigest();
      }
    });

    this.addCommand({
      id: 'cybersec-pulse-open-bookmarks',
      name: 'Sonra Oku Listesini Aç (Open Read Later Queue)',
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

  async autoFetchAndSaveAll(isAuto = false) {
    try {
      const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC);
      if (leaves.length > 0 && leaves[0].view) {
        await leaves[0].view.fetchAllFeeds();
      } else {
        // Run background fetch when sidebar panel is not open
        const articles = [];
        const watchlist = this.getWatchlist();
        const activeFeeds = [...FEEDS, ...this.getCustomFeeds()];
        for (const feed of activeFeeds) {
          if (!feed.isCustom && !this.isFeedEnabled(feed.id)) continue;
          try {
            if (feed.type === 'json' && feed.id === 'cisa') {
              const res = await requestUrl({ url: feed.url });
              const data = res.json;
              if (data && data.vulnerabilities) {
                const items = data.vulnerabilities.slice(-this.settings.maxItemsPerFeed).reverse();
                items.forEach(v => {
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
                  articles.push(art);
                });
              }
            } else if (feed.type === 'rss') {
              const res = await requestUrl({ url: feed.url });
              const parser = new DOMParser();
              const xml = parser.parseFromString(res.text, 'text/xml');
              const itemNodes = xml.querySelectorAll('item, entry');
              const limit = Math.min(itemNodes.length, this.settings.maxItemsPerFeed);
              for (let i = 0; i < limit; i++) {
                const node = itemNodes[i];
                const title = node.querySelector('title')?.textContent?.trim() || 'Untitled';
                let link = node.querySelector('link')?.textContent?.trim() || '';
                if (!link && node.querySelector('link')?.getAttribute('href')) {
                  link = node.querySelector('link').getAttribute('href');
                }
                const rawDesc = node.querySelector('description, summary, content')?.textContent?.trim() || '';
                const cleanDesc = sanitizeSnippet(rawDesc, 180);
                const pubDate = node.querySelector('pubDate, updated, dc\\:date')?.textContent?.trim() || new Date().toISOString();
                const cveMatches = (title + ' ' + rawDesc).match(/CVE-\d{4}-\d{4,7}/gi) || [];
                const uniqueCVEs = [...new Set(cveMatches.map(c => c.toUpperCase()))];
                const art = {
                  id: link || title,
                  title,
                  description: cleanDesc,
                  link,
                  source: feed.name,
                  sourceId: feed.id,
                  sourceCode: feed.code,
                  isCustom: Boolean(feed.isCustom),
                  date: pubDate,
                  cves: uniqueCVEs
                };
                art.studentRank = calculateStudentRank(art, watchlist);
                articles.push(art);
              }
            }
          } catch (e) {
            console.warn(`[CyberSec Pulse] ${feed.name} background fetch failed:`, e);
          }
        }

        // Sort by Student Rank descending
        articles.sort((a, b) => (b.studentRank?.score || 0) - (a.studentRank?.score || 0));

        const limit = this.settings.autoSaveLimit || 10;
        let savedCount = 0;
        for (const article of articles.slice(0, limit)) {
          if (this.settings.autoSaveOnlyCVE && (!article.cves || article.cves.length === 0)) continue;
          if (this.settings.autoSaveMinRank && article.studentRank?.score < this.settings.autoSaveMinRank) continue;
          const saved = await saveArticleAsNote(this.app, this, article, true);
          if (saved) savedCount++;
        }
        if (savedCount > 0) {
          new Notice(`CyberSec Pulse: ${savedCount} yeni tehdit haberi otomatik not alındı.`);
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
        : [];
      if (sourceArticles.length === 0) {
        new Notice('CyberSec Pulse: Bülten oluşturmak için önce paneli açıp akışları yükleyin.');
        return;
      }

      const today = getLocalDateStr();
      const folderPath = normalizePath(this.settings.briefingFolder || this.settings.saveFolder || 'Areas/CyberSecurity/Haberler');
      if (!this.app.vault.getAbstractFileByPath(folderPath)) {
        await this.app.vault.createFolder(folderPath);
      }

      const clustered = this.settings.clusterByCVE !== false ? clusterArticlesByCVE(sourceArticles) : sourceArticles;
      const topCritical = clustered.filter(a => (a.studentRank?.score || 0) >= 8.0).slice(0, 12);
      const readTodayIds = (this.settings.dailyReadLog && this.settings.dailyReadLog[today]) || [];
      const readArticles = clustered.filter(a => readTodayIds.includes(this.getArticleKey(a)));

      const formatBullet = (a) => {
        const rank = a.studentRank || calculateStudentRank(a, this.getWatchlist());
        const epss = getArticleMaxEpss(a);
        const cveStr = a.cves && a.cves.length > 0 ? ` · \`${a.cves[0]}\`` : '';
        const epssStr = epss ? ` (EPSS %${epss.epss})` : '';
        const mitreStr = rank.mitre && rank.mitre.length > 0 ? ` · ${rank.mitre.slice(0, 2).map(m => `\`${m.id}\``).join(' ')}` : '';
        return `- **[${rank.score.toFixed(1)}]** [${a.title}](${a.link}) — *${a.source}*${cveStr}${epssStr}${mitreStr}`;
      };

      const lines = [
        '---',
        `title: "Günlük Tehdit Bülteni — ${today}"`,
        `date: ${today}`,
        'tags:',
        '  - cybersec/briefing',
        '---',
        '',
        `# Günlük Tehdit Bülteni (${today})`,
        '',
        `> Özet: **${topCritical.length}** yüksek öncelikli kayıt · Bugün **${readArticles.length}** kayıt okundu.`,
        '',
        '## Öne Çıkan Kritik Tehditler (8.0+)',
        ...(topCritical.length > 0 ? topCritical.map(formatBullet) : ['- Bugün 8.0+ kritik kayıt bulunmuyor.']),
        '',
        '## Bugün Okunanlar',
        ...(readArticles.length > 0 ? readArticles.map(formatBullet) : ['- Bugün henüz okunmuş kayıt yok.']),
        ''
      ];

      const filePath = normalizePath(`${folderPath}/Tehdit_Bulteni_${today}.md`);
      const existing = this.app.vault.getAbstractFileByPath(filePath);
      let file;
      if (existing) {
        await this.app.vault.modify(existing, lines.join('\n'));
        file = existing;
      } else {
        file = await this.app.vault.create(filePath, lines.join('\n'));
      }
      this.app.workspace.getLeaf(false).openFile(file);
      new Notice(`CyberSec Pulse: Günlük bülten oluşturuldu (${today}).`);
    } catch (err) {
      console.error('[CyberSec Pulse] Briefing export error:', err);
      new Notice(`Bülten oluşturulamadı: ${err.message}`);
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
    await this.saveData(this.settings);
    this.refreshOpenViews();
    return added;
  }

  async saveArticleCache(articles) {
    if (!Array.isArray(articles) || articles.length === 0) return;
    const slim = articles.slice(0, 150).map(a => ({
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
    await this.saveData(this.settings);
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
      new Notice('CyberSec Pulse: Alıntılamak için en az birkaç kelime seç.');
      return { success: false };
    }
    try {
      const res = await saveArticleAsNote(this.app, this, article, true, cachedText);
      if (!res || !res.success || !res.file) {
        new Notice('CyberSec Pulse: Alıntı için hedef not oluşturulamadı.');
        return { success: false };
      }

      const content = await this.app.vault.read(res.file);
      const stamp = getLocalDateStr();
      const quoteBlock = `> "${cleanQuote}"\n> — *Alıntı (${stamp})*`;

      let updated;
      if (/^##\s+Önemli Alıntılar\b/m.test(content)) {
        updated = content.replace(/(^##\s+Önemli Alıntılar[^\n]*\n)/m, `$1\n${quoteBlock}\n`);
      } else if (/^##\s+Anki Kartı\b/m.test(content)) {
        updated = content.replace(/(^##\s+Anki Kartı\b)/m, `## Önemli Alıntılar\n\n${quoteBlock}\n\n---\n\n$1`);
      } else {
        updated = `${content.trimEnd()}\n\n## Önemli Alıntılar\n\n${quoteBlock}\n`;
      }

      await this.app.vault.modify(res.file, updated);

      // Award highlight XP (up to 3 highlights per article to prevent farming)
      const stats = this.ensureReadingStats();
      const artKey = this.getArticleKey(article);
      const prevRank = getRankForXp(stats.xp).current.level;
      stats.totalHighlights += 1;
      const artCount = stats.highlightCountsByArticle[artKey] || 0;
      if (artCount < XP_RULES.maxHighlightsPerArticle) {
        stats.xp += XP_RULES.highlightSaved;
        stats.highlightCountsByArticle[artKey] = artCount + 1;
      }
      // Cap map size
      const hKeys = Object.keys(stats.highlightCountsByArticle);
      if (hKeys.length > 500) {
        hKeys.slice(0, hKeys.length - 500).forEach(k => delete stats.highlightCountsByArticle[k]);
      }

      await this.saveData(this.settings);
      const newRank = getRankForXp(stats.xp);
      new Notice('CyberSec Pulse: Alıntı Vault notuna eklendi.');
      if (newRank.current.level > prevRank) {
        new Notice(`CyberSec Pulse: Yeni rütbe — ${newRank.current.title} (${stats.xp} puan)`);
      }
      this.refreshOpenViews();
      return { success: true, file: res.file };
    } catch (err) {
      console.error('[CyberSec Pulse] Highlight save error:', err);
      new Notice(`Alıntı eklenemedi: ${err.message}`);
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
      const folderPath = normalizePath(this.settings.briefingFolder || this.settings.saveFolder || 'Areas/CyberSecurity/Haberler');
      if (!this.app.vault.getAbstractFileByPath(folderPath)) {
        await this.app.vault.createFolder(folderPath);
      }

      const stats = this.ensureReadingStats();
      const streak = this.getStreakInfo();
      const rank = this.getReaderRankInfo();
      const log = this.settings.dailyReadLog || {};

      // Collect all unique keys read in the last 7 days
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

      // Top 5 highest EPSS / priority threats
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
        const epssStr = epss ? `%${epss.epss}` : '—';
        const safeTitle = String(a.title || '').replace(/\|/g, '\\|');
        return `| **${r.score.toFixed(1)}** | ${cve} | ${epssStr} | ${a.source} | [${safeTitle}](${a.link}) |`;
      };

      const formatBullet = (a) => {
        const r = a.studentRank || calculateStudentRank(a, watchlist);
        return `- **[${r.score.toFixed(1)}]** [${a.title}](${a.link}) — *${a.source}*`;
      };

      const lines = [
        '---',
        `title: "Haftalık Tehdit ve Okuma Özeti (${weekStart} – ${today})"`,
        `date: ${today}`,
        `week_start: ${weekStart}`,
        `reader_rank: "${rank.current.title}"`,
        `reader_xp: ${rank.xp}`,
        `active_streak: ${streak.currentStreak}`,
        'tags:',
        '  - cybersec/weekly-digest',
        '---',
        '',
        `# Haftalık Tehdit & Okuma Özeti (${weekStart} – ${today})`,
        '',
        '## Okuma Performansı ve Rütbe',
        `- **Rütbe:** ${rank.current.title} (Kademe ${rank.current.level}/${rank.totalRanks} · **${rank.xp} puan**)`,
        `- **Aktif Seri:** ${streak.currentStreak} gün *(En uzun: ${streak.bestStreak} gün · Son 7 günde ${weekActiveDays}/7 aktif gün)*`,
        `- **Bu Hafta Okunan:** ${weekReadKeys.size} benzersiz kayıt`,
        `- **Toplam Birikim:** ${stats.totalArticlesRead} rapor · ${stats.totalPapersRead} akademik makale · ${stats.totalNotesSaved} Vault notu · ${stats.totalHighlights} alıntı`,
        '',
        '## Haftanın En Kritik 5 Tehdidi (EPSS & Öncelik)',
        ...(topThreats.length > 0
          ? ['| Puan | CVE | EPSS | Kaynak | Başlık |', '| :---: | :---: | :---: | :--- | :--- |', ...topThreats.map(formatThreatRow)]
          : ['- Önbellekte veya akışta tehdit kaydı bulunmuyor.']),
        '',
        '## Bu Hafta Okunanlar',
        ...(readThisWeek.length > 0 ? readThisWeek.map(formatBullet) : ['- Bu hafta eşleşen kayıt bulunamadı.']),
        '',
        '## Sonra Oku Kuyruğu',
        ...(bookmarks.length > 0 ? bookmarks.slice(0, 15).map(formatBullet) : ['- Kuyrukta bekleyen kayıt yok.']),
        ''
      ];

      const filePath = normalizePath(`${folderPath}/Haftalik_Ozet_${today}.md`);
      const existing = this.app.vault.getAbstractFileByPath(filePath);
      let file;
      if (existing) {
        await this.app.vault.modify(existing, lines.join('\n'));
        file = existing;
      } else {
        file = await this.app.vault.create(filePath, lines.join('\n'));
      }
      this.app.workspace.getLeaf(false).openFile(file);
      new Notice(`CyberSec Pulse: Haftalık özet oluşturuldu (${weekStart} – ${today}).`);
    } catch (err) {
      console.error('[CyberSec Pulse] Weekly digest error:', err);
      new Notice(`Haftalık özet oluşturulamadı: ${err.message}`);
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
    await this.saveData(this.settings);
    if (nextRankInfo.current.level > prevRank) {
      new Notice(`CyberSec Pulse: Yeni rütbe — ${nextRankInfo.current.title} (${stats.xp} puan)`);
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
        const isPaper = Boolean(article && (article.isPaper || article.sourceId === 'arxiv' || article.sourceId === 'papers'));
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

    await this.saveData(this.settings);

    if (freezeUsedToday) {
      new Notice('CyberSec Pulse: 1 Seri Koruma hakkı kullanıldı, okuma serin devam ediyor.');
    }
    if (freezeEarnedToday) {
      const sNow = this.getStreakInfo();
      new Notice(`CyberSec Pulse: ${sNow.currentStreak} günlük seri! +1 Seri Koruma hakkı kazandın.`);
    }

    const newRankInfo = getRankForXp(stats.xp);
    if (isRead && newRankInfo.current.level > prevRankLevel) {
      new Notice(`CyberSec Pulse: Yeni rütbe — ${newRankInfo.current.title} (${stats.xp} puan)`);
    }

    if (isRead && this.settings.autoCheckDailyNote !== false && prevTodayCount === 0) {
      await this.syncDailyNoteCheckbox();
    }

    this.refreshOpenViews();
  }

  async syncDailyNoteCheckbox() {
    try {
      const folder = (this.settings.dailyNotesFolder || 'Daily_Notes').replace(/\/+$/, '');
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
        new Notice(`CyberSec Pulse: ${today} günlük not görevi tamamlandı olarak işaretlendi.`);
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
    this.settings.readingStats = saved.readingStats
      ? Object.assign({}, saved.readingStats)
      : {};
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
    await this.saveData(this.settings);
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
    this.sortBy = this.plugin.settings.defaultSortBy || 'rank'; // 'rank' or 'date'
    this.searchQuery = '';
    this.isLoading = false;

    // Sequential rotator state
    this.currentIndex = 0;
    this.isPaused = false;
    this.isHovered = false;
    this.progress = 0;
    this.timerInterval = null;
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
    markWrap.innerHTML = `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 9h3.2l2-5.2 2.8 10.4 2.2-5.2h4.8"/></svg>`;
    this.pulseMarkEl = markWrap;

    brand.createEl('span', { cls: 'cybersec-pulse-title', text: 'CyberSec Pulse' });

    // Header Right: Clickable Streak & Academic Rank Pill + Quiet Controls
    const controls = topBar.createEl('div', { cls: 'cybersec-pulse-controls' });

    this.dailyQuotaEl = controls.createEl('button', {
      cls: 'cybersec-streak-pill',
      attr: { type: 'button', 'aria-label': 'Okuma serisi ve rütbe durumu' }
    });
    this.dailyQuotaEl.onclick = () => {
      new ReadingProgressModal(this.app, this.plugin).open();
    };
    this.updateDailyQuotaBadge();

    // Sort Toggle Button (Öncelik vs Tarih)
    this.sortBtn = controls.createEl('button', {
      cls: 'cybersec-hn-btn cybersec-sort-btn',
      attr: { 'aria-label': 'Sıralama: Öncelik veya Tarih' },
      text: this.sortBy === 'rank' ? 'Öncelik' : 'Tarih'
    });
    this.sortBtn.onclick = () => this.toggleSort();

    // Auto-advance toggle button
    this.pauseBtn = controls.createEl('button', {
      cls: 'cybersec-hn-btn cybersec-icon-btn',
      attr: { 'aria-label': 'Otomatik geçişi duraklat / başlat' }
    });
    setIcon(this.pauseBtn, 'pause');
    this.pauseBtn.onclick = () => this.togglePause();

    // Refresh button
    const refreshBtn = controls.createEl('button', {
      cls: 'cybersec-hn-btn cybersec-icon-btn',
      attr: { 'aria-label': 'Akışı yenile' }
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
      placeholder: 'CVE, kaynak, takip ara...',
      cls: 'cybersec-search-input'
    });

    this.searchClearBtn = searchBox.createEl('button', {
      cls: 'cybersec-search-clear',
      text: '×',
      attr: { 'aria-label': 'Aramayı temizle', type: 'button' }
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

    this.searchInput.addEventListener('input', (e) => {
      this.searchQuery = e.target.value.toLowerCase().trim();
      syncSearchClear();
      this.filterAndRender();
    });

    this.searchInput.addEventListener('keydown', (e) => {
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
      attr: { 'aria-label': 'Kaynak filtresi' }
    });
    this.sourceSelectEl.addEventListener('change', () => {
      this.setSource(this.sourceSelectEl.value);
    });

    this.rebuildFilterTabs();

    // 3. Lead / Spotlight Story (Hairline separated, signal rail on critical)
    this.rotatorWrapper = container.createEl('div', { cls: 'cybersec-rotator-wrapper' });

    this.rotatorWrapper.addEventListener('mouseenter', () => {
      this.isHovered = true;
    });
    this.rotatorWrapper.addEventListener('mouseleave', () => {
      this.isHovered = false;
    });

    this.progressTrack = this.rotatorWrapper.createEl('div', { cls: 'cybersec-progress-track' });
    this.progressBar = this.progressTrack.createEl('div', { cls: 'cybersec-progress-bar' });
    this.rotatorCard = this.rotatorWrapper.createEl('div', { cls: 'cybersec-rotator-card' });

    // 4. Wire List Status Strip + 1-Click Unread Toggle
    const wireHeader = container.createEl('div', { cls: 'cybersec-wire-header' });
    this.wireTitleEl = wireHeader.createEl('span', { text: 'Akış' });
    const wireHeaderRight = wireHeader.createEl('div', { cls: 'cybersec-wire-header-right' });
    this.unreadToggleBtn = wireHeaderRight.createEl('button', {
      cls: 'cybersec-unread-toggle',
      text: 'Okunmamış',
      attr: { type: 'button', 'aria-label': 'Sadece okunmamış kayıtları göster (u)' }
    });
    this.unreadToggleBtn.onclick = () => this.toggleOnlyUnread();
    this.wireCountEl = wireHeaderRight.createEl('span', { text: '0 kayıt' });

    // 5. Wire Stream List
    this.wireList = container.createEl('div', { cls: 'cybersec-wire-list' });

    // 6. Quiet Keybind Footer (Click ? or press ? for full reference)
    this.keyFooter = container.createEl('div', { cls: 'cybersec-key-footer' });
    this.renderKeyFooter();
  }

  renderKeyFooter() {
    if (!this.keyFooter) return;
    this.keyFooter.empty();

    if (this.showKeyHelp) {
      const grid = this.keyFooter.createEl('div', { cls: 'cybersec-key-help-grid' });
      const items = [
        ['j / k', 'gezin'],
        ['Enter / o', 'oku'],
        ['s', 'not al'],
        ['b', 'sonra oku'],
        ['m', 'okundu'],
        ['u', 'okunmamış'],
        ['v', 'kaynak'],
        ['/', 'ara'],
        ['1–5', 'sekme'],
        ['r', 'yenile'],
        ['p', 'duraklat'],
        ['?', 'kapat']
      ];
      items.forEach(([key, label]) => {
        const cell = grid.createEl('span', { cls: 'cybersec-key-item' });
        cell.createEl('kbd', { text: key });
        cell.createSpan({ text: ` ${label}` });
      });
    } else {
      const bar = this.keyFooter.createEl('div', { cls: 'cybersec-key-compact' });
      bar.createSpan({ text: 'j/k gezin · Enter oku · s not al · m okundu · / ara' });
      const helpBtn = bar.createEl('button', {
        cls: 'cybersec-key-toggle',
        text: '?',
        attr: { 'aria-label': 'Tüm klavye kısayollarını göster' }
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
      const safeTitle = article.title.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().substring(0, 70);
      const filePath = normalizePath(`${this.plugin.settings.saveFolder || 'Areas/CyberSecurity/Haberler'}/${safeTitle}.md`);
      const file = this.app.vault.getAbstractFileByPath(filePath);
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

    // 3. NEVER intercept if a modal is open or this view is not the active Obsidian leaf
    if (document.querySelector('.modal-container')) return;
    if (this.app.workspace.activeLeaf !== this.leaf) return;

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
    } else if (key === 'v') {
      const article = this.filteredArticles[this.currentIndex];
      if (article && article.link) {
        e.preventDefault();
        window.open(article.link, '_blank');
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
    new Notice(added ? 'CyberSec Pulse: "Sonra Oku" listesine eklendi.' : 'CyberSec Pulse: "Sonra Oku" listesinden çıkarıldı.');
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
      { id: 'all', label: 'Tümü' },
      { id: 'must-read', label: 'Kritik' },
      ...(hasWatchlist ? [{ id: 'watchlist', label: 'Takip' }] : []),
      { id: 'papers', label: 'Makaleler' },
      { id: 'bookmarks', label: bookmarkCount > 0 ? `Sonra Oku (${bookmarkCount})` : 'Sonra Oku' }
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
        { id: 'all', label: 'Tüm kaynaklar' },
        ...(this.isFeedEnabled('cisa') ? [{ id: 'cisa', label: 'CISA KEV' }] : []),
        ...(this.isFeedEnabled('portswigger') ? [{ id: 'portswigger', label: 'PortSwigger' }] : []),
        ...(this.isFeedEnabled('bleeping') ? [{ id: 'bleeping', label: 'Bleeping' }] : []),
        ...(this.isFeedEnabled('thn') ? [{ id: 'thn', label: 'THN' }] : []),
        ...(this.isFeedEnabled('netsec') ? [{ id: 'netsec', label: 'r/netsec' }] : []),
        ...(this.isFeedEnabled('usom') ? [{ id: 'usom', label: 'USOM' }] : []),
        ...(this.isFeedEnabled('arxiv') ? [{ id: 'arxiv', label: 'arXiv cs.CR' }] : []),
        ...(this.isFeedEnabled('arxiv-ai') ? [{ id: 'arxiv-ai', label: 'arXiv cs.AI' }] : []),
        ...(this.isFeedEnabled('arxiv-ni') ? [{ id: 'arxiv-ni', label: 'arXiv cs.NI' }] : []),
        ...(this.isFeedEnabled('arxiv-lg') ? [{ id: 'arxiv-lg', label: 'arXiv cs.LG' }] : []),
        ...(hasCustom ? [{ id: 'custom', label: 'Özel RSS' }] : [])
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
      text: `${streak.currentStreak}g`
    });

    this.dailyQuotaEl.createSpan({ cls: 'cybersec-streak-sep', text: '·' });

    this.dailyQuotaEl.createSpan({
      cls: 'cybersec-streak-rank',
      text: rank.current.title
    });

    const statusLine = streak.readToday
      ? `Bugün ${streak.todayCount} okuma tamamlandı`
      : streak.atRisk
        ? `Seriyi (${streak.currentStreak} gün) korumak için bugün 1 okuma bekleniyor`
        : 'Bugün henüz okuma yapılmadı';
    this.dailyQuotaEl.title = `${rank.current.title} (${rank.xp} puan) · Seri: ${streak.currentStreak} gün · ${statusLine} (Detay için tıkla)`;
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
      all: 'Tüm Akış',
      watchlist: 'Takip',
      'must-read': 'Kritik',
      papers: 'Makaleler',
      bookmarks: 'Sonra Oku'
    };
    const sourceMap = {
      cisa: 'CISA KEV',
      portswigger: 'PortSwigger',
      bleeping: 'Bleeping',
      thn: 'THN',
      netsec: 'r/netsec',
      usom: 'USOM',
      arxiv: 'arXiv cs.CR',
      'arxiv-ai': 'arXiv cs.AI',
      'arxiv-ni': 'arXiv cs.NI',
      'arxiv-lg': 'arXiv cs.LG',
      custom: 'Özel RSS'
    };
    const parts = [];
    if (this.activeFilter !== 'all' || this.activeSource === 'all') {
      parts.push(labelMap[this.activeFilter] || this.activeFilter);
    }
    if (this.activeSource && this.activeSource !== 'all') {
      parts.push(sourceMap[this.activeSource] || this.activeSource.toUpperCase());
    }
    parts.push(this.sortBy === 'rank' ? 'Öncelik' : 'Tarih');
    this.wireTitleEl.setText(parts.join(' · '));
  }

  toggleSort() {
    this.sortBy = this.sortBy === 'rank' ? 'date' : 'rank';
    if (this.sortBtn) {
      this.sortBtn.setText(this.sortBy === 'rank' ? 'Öncelik' : 'Tarih');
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
      emptyEl.setText(this.isLoading ? 'Akışlar yükleniyor...' : 'Filtreyle eşleşen kayıt bulunamadı.');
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
    scoreEl.title = `Öncelik Puanı: ${rank.score}/10 (${rank.tierLabel})`;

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
      attr: { 'aria-label': 'Önceki' }
    });
    setIcon(prevBtn, 'chevron-left');
    prevBtn.onclick = (e) => { e.stopPropagation(); this.prevArticle(); };

    const nextBtn = nav.createEl('button', {
      cls: 'cybersec-rotator-btn',
      attr: { 'aria-label': 'Sonraki' }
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

    // 3. Quiet Analysis Line (No card-in-card!)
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

    if (article.cves.length > 0 || watchMatches.length > 0 || mitreList.length > 0 || relatedCount > 0) {
      const intelStrip = this.rotatorCard.createEl('div', { cls: 'cybersec-intel-strip' });

      article.cves.slice(0, 2).forEach(cve => {
        intelStrip.createEl('span', { cls: 'cybersec-cve-tag', text: cve });
      });

      if (maxEpss) {
        const epssWrap = intelStrip.createEl('span', {
          cls: 'cybersec-epss-inline',
          attr: { title: `FIRST.org EPSS 30 günlük istismar olasılığı · Yüzdelik %${maxEpss.percentile}` }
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
          text: `+${relatedCount} kaynak`
        });
      }
    }

    // 6. Clean Footer Actions
    const footer = this.rotatorCard.createEl('div', { cls: 'cybersec-rotator-footer' });

    const leftActions = footer.createEl('div', { cls: 'cybersec-action-links' });
    const readBtn = leftActions.createEl('button', { cls: 'cybersec-hn-action-btn is-primary', text: 'Oku' });
    readBtn.onclick = () => {
      new ArticleReaderModal(this.app, this.plugin, article).open();
    };

    const readToggleBtn = leftActions.createEl('button', {
      cls: `cybersec-hn-action-btn ${isRead ? 'is-muted' : ''}`,
      text: isRead ? 'Okundu ✓' : 'Okundu'
    });
    readToggleBtn.onclick = async (e) => {
      e.stopPropagation();
      await this.plugin.markArticleRead(article, !isRead);
    };

    const rightActions = footer.createEl('div', { cls: 'cybersec-action-links' });

    const bmBtn = rightActions.createEl('button', {
      cls: `cybersec-hn-action-btn cybersec-bm-btn ${isBookmarked ? 'is-bookmarked' : ''}`,
      attr: { 'aria-label': isBookmarked ? 'Sonra Oku listesinden çıkar' : 'Sonra Oku listesine ekle' }
    });
    setIcon(bmBtn, 'bookmark');
    bmBtn.title = isBookmarked ? 'Sonra Oku listesinde (çıkarmak için tıkla)' : 'Sonra Oku listesine ekle (b)';
    bmBtn.onclick = async (e) => {
      e.stopPropagation();
      await this.plugin.toggleBookmark(article);
    };

    const saveBtn = rightActions.createEl('button', {
      cls: `cybersec-hn-action-btn ${isSaved ? 'is-saved' : ''}`
    });
    const saveText = saveBtn.createSpan({ text: isSaved ? 'Kaydedildi' : 'Not Al' });
    saveBtn.onclick = async (e) => {
      e.stopPropagation();
      if (saveBtn.hasClass('is-saved')) {
        const safeTitle = article.title.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().substring(0, 70);
        const filePath = normalizePath(`${this.plugin.settings.saveFolder || 'Areas/CyberSecurity/Haberler'}/${safeTitle}.md`);
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (file) {
          this.app.workspace.getLeaf(false).openFile(file);
        }
        return;
      }
      saveText.setText('Kaydediliyor...');
      const res = await saveArticleAsNote(this.app, this.plugin, article);
      if (res && res.success) {
        saveBtn.addClass('is-saved');
        saveText.setText('Kaydedildi');
        this.renderWireList();
      } else {
        saveText.setText('Not Al');
      }
    };

    if (article.pdfLink) {
      const pdfBtn = rightActions.createEl('button', {
        cls: 'cybersec-hn-action-btn',
        text: 'PDF'
      });
      pdfBtn.onclick = () => window.open(article.pdfLink, '_blank');
    }

    const extBtn = rightActions.createEl('button', {
      cls: 'cybersec-hn-action-btn',
      text: 'Kaynak'
    });
    extBtn.onclick = () => window.open(article.link, '_blank');
  }

  renderWireList() {
    this.wireList.empty();
    this.updateWireHeaderTitle();

    const unreadCount = this.filteredArticles.filter(a => !this.plugin.isArticleRead(a)).length;
    this.wireCountEl.setText(`${this.filteredArticles.length} kayıt · ${unreadCount} okunmadı`);

    if (this.filteredArticles.length === 0) {
      const emptyEl = this.wireList.createEl('div', { cls: 'cybersec-wire-empty' });
      emptyEl.setText(this.isLoading ? 'Akışlar yükleniyor...' : 'Kayıt bulunamadı.');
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

      // Left Column: Tabular Score + Unread Indicator Dot
      const leftCol = row.createEl('div', { cls: 'cybersec-row-left' });
      leftCol.createEl('span', {
        cls: `cybersec-row-score ${isCritical ? 'is-critical' : ''}`,
        text: rank.score.toFixed(1)
      });
      if (!isRead) {
        leftCol.createEl('span', { cls: 'cybersec-unread-dot' });
      }

      // Main Body
      const body = row.createEl('div', { cls: 'cybersec-wire-body' });
      body.createEl('div', { cls: 'cybersec-wire-title', text: article.title });

      const meta = body.createEl('div', { cls: 'cybersec-hn-subtext' });
      meta.createEl('span', { text: article.source });

      const timeStr = formatRelativeTime(article.date);
      if (timeStr) {
        meta.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
        meta.createEl('span', { text: timeStr });
      }

      if (article.cves.length > 0) {
        meta.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
        meta.createEl('span', { cls: 'cybersec-cve-tag', text: article.cves[0] });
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
          text: `+${article.relatedSources.length} kaynak`
        });
      }

      // Quick Bookmark + Save Buttons
      const isBookmarked = this.plugin.isArticleBookmarked(article);
      const wireAction = row.createEl('div', { cls: 'cybersec-wire-action' });
      const wireBmBtn = wireAction.createEl('button', {
        cls: `cybersec-hn-mini-btn ${isBookmarked ? 'is-bookmarked' : ''}`,
        attr: { 'aria-label': isBookmarked ? 'Sonra Oku listesinden çıkar' : 'Sonra Oku' }
      });
      setIcon(wireBmBtn, 'bookmark');
      wireBmBtn.onclick = async (e) => {
        e.stopPropagation();
        await this.plugin.toggleBookmark(article);
      };

      const wireSaveBtn = wireAction.createEl('button', {
        cls: `cybersec-hn-mini-btn ${isSaved ? 'is-saved' : ''}`,
        attr: { 'aria-label': isSaved ? 'Kayıtlı notu aç' : 'Not al' },
        text: isSaved ? '✓' : '+'
      });

      wireSaveBtn.onclick = async (e) => {
        e.stopPropagation();
        if (wireSaveBtn.hasClass('is-saved')) {
          const safeTitle = article.title.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().substring(0, 70);
          const filePath = normalizePath(`${this.plugin.settings.saveFolder || 'Areas/CyberSecurity/Haberler'}/${safeTitle}.md`);
          const file = this.app.vault.getAbstractFileByPath(filePath);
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
        row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else {
        row.removeClass('is-active');
      }
    });
  }

  filterAndRender() {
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

    // Filter by selected intelligence source (combinable with primary view)
    if (this.activeSource && this.activeSource !== 'all') {
      if (this.activeSource === 'custom') {
        filtered = filtered.filter(a => a.isCustom);
      } else {
        filtered = filtered.filter(a => a.sourceId === this.activeSource);
      }
    }

    // 1-Click Unread-Only Filter
    if (this.onlyUnread) {
      filtered = filtered.filter(a => !this.plugin.isArticleRead(a));
    }

    // Filter by search query
    if (this.searchQuery) {
      filtered = filtered.filter(a =>
        a.title.toLowerCase().includes(this.searchQuery) ||
        a.description.toLowerCase().includes(this.searchQuery) ||
        (a.source && a.source.toLowerCase().includes(this.searchQuery)) ||
        (a.studentRank && a.studentRank.reason.toLowerCase().includes(this.searchQuery)) ||
        (a.studentRank && Array.isArray(a.studentRank.watchMatches) && a.studentRank.watchMatches.some(w => w.toLowerCase().includes(this.searchQuery))) ||
        a.cves.some(c => c.toLowerCase().includes(this.searchQuery))
      );
    }

    // Sort
    if (this.sortBy === 'rank') {
      filtered.sort((a, b) => {
        const scoreDiff = (b.studentRank?.score || 0) - (a.studentRank?.score || 0);
        if (scoreDiff !== 0) return scoreDiff;
        return new Date(b.date).getTime() - new Date(a.date).getTime();
      });
    } else {
      filtered.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }

    this.filteredArticles = filtered;
    this.currentIndex = 0;
    this.progress = 0;
    if (this.progressBar) this.progressBar.style.width = '0%';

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
    const activeFeeds = [...FEEDS, ...this.plugin.getCustomFeeds()];
    for (const feed of activeFeeds) {
      if (!feed.isCustom && !this.isFeedEnabled(feed.id)) continue;

      try {
        if (feed.type === 'json' && feed.id === 'cisa') {
          const cisaItems = await this.fetchCISA(feed, watchlist);
          remoteCount += cisaItems.length;
          allArticles.push(...cisaItems);
        } else if (feed.type === 'arxiv') {
          const arxivItems = await this.fetchArxiv(feed, watchlist);
          remoteCount += arxivItems.length;
          allArticles.push(...arxivItems);
        } else if (feed.type === 'rss') {
          const rssItems = await this.fetchRSS(feed, watchlist);
          remoteCount += rssItems.length;
          allArticles.push(...rssItems);
        }
      } catch (err) {
        console.warn(`[CyberSec Pulse] ${feed.name} could not be reached:`, err);
      }
    }

    // Offline Fallback: if no remote feeds succeeded, preserve cached articles
    if (remoteCount === 0 && this.articles.length > 0) {
      this.isLoading = false;
      this.updateStatusBadge();
      new Notice('CyberSec Pulse: Çevrimdışı mod — önbellekteki son akış gösteriliyor.');
      return;
    }

    this.articles = allArticles;
    this.isLoading = false;
    this.updateStatusBadge();
    this.rebuildFilterTabs();
    this.filterAndRender();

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
    const watchlist = this.plugin.getWatchlist();
    this.articles.forEach(a => {
      if (a.cves && a.cves.length > 0) {
        a.studentRank = calculateStudentRank(a, watchlist);
      }
    });
    this.renderCurrentArticle();
    this.renderWireList();
  }

  async saveAllArticles(articlesToSave, isAuto = false) {
    if (!articlesToSave || articlesToSave.length === 0) {
      if (!isAuto) new Notice('Kaydedilecek haber akışı bulunamadı.');
      return 0;
    }

    const limit = isAuto ? (this.plugin.settings.autoSaveLimit || 10) : Math.min(articlesToSave.length, 30);
    let savedCount = 0;

    if (!isAuto) {
      new Notice(`${Math.min(articlesToSave.length, limit)} haber inceleniyor ve vault'a aktarılıyor...`);
    }

    const targetList = articlesToSave.slice(0, limit);
    for (const article of targetList) {
      if (isAuto && this.plugin.settings.autoSaveOnlyCVE && (!article.cves || article.cves.length === 0)) {
        continue;
      }
      if (isAuto && this.plugin.settings.autoSaveMinRank && article.studentRank?.score < this.plugin.settings.autoSaveMinRank) {
        continue;
      }
      const saved = await saveArticleAsNote(this.app, this.plugin, article, true);
      if (saved) savedCount++;
    }

    if (savedCount > 0) {
      new Notice(`CyberSec Pulse: ${savedCount} yeni tehdit haberi not olarak kaydedildi (${this.plugin.settings.saveFolder})`);
    } else if (!isAuto) {
      new Notice('Seçili haberlerin tamamı zaten vault\'ta mevcut.');
    }
    return savedCount;
  }

  isFeedEnabled(feedId) {
    return this.plugin.isFeedEnabled(feedId);
  }

  async fetchArxiv(feed, watchlist = []) {
    const res = await requestUrl({ url: feed.url });
    const parser = new DOMParser();
    const xml = parser.parseFromString(res.text, 'text/xml');
    const entries = xml.querySelectorAll('item, entry');
    const items = [];
    const limit = Math.min(entries.length, this.plugin.settings.maxItemsPerFeed || 15);

    for (let i = 0; i < limit; i++) {
      const entry = entries[i];
      const rawTitle = (entry.querySelector('title')?.textContent || 'Untitled Paper').replace(/\s+/g, ' ').trim();
      let rawLink = (entry.querySelector('link')?.textContent || '').trim();
      if (!rawLink && entry.querySelector('link')?.getAttribute('href')) {
        rawLink = entry.querySelector('link').getAttribute('href');
      }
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

  async fetchCISA(feed, watchlist = []) {
    const res = await requestUrl({ url: feed.url });
    const data = res.json;
    if (!data || !data.vulnerabilities) return [];

    const items = data.vulnerabilities.slice(-this.plugin.settings.maxItemsPerFeed).reverse();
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
    const res = await requestUrl({ url: feed.url });
    const parser = new DOMParser();
    const xml = parser.parseFromString(res.text, 'text/xml');

    const items = [];
    const itemNodes = xml.querySelectorAll('item, entry');

    const limit = Math.min(itemNodes.length, this.plugin.settings.maxItemsPerFeed);
    for (let i = 0; i < limit; i++) {
      const node = itemNodes[i];
      const title = node.querySelector('title')?.textContent?.trim() || 'Untitled';

      let link = node.querySelector('link')?.textContent?.trim() || '';
      if (!link && node.querySelector('link')?.getAttribute('href')) {
        link = node.querySelector('link').getAttribute('href');
      }

      let rawDesc = node.querySelector('description, summary, content')?.textContent?.trim() || '';
      const cleanDesc = sanitizeSnippet(rawDesc, 180);

      const pubDate = node.querySelector('pubDate, updated, dc\\:date')?.textContent?.trim() || new Date().toISOString();

      // CVE extraction
      const cveMatches = (title + ' ' + rawDesc).match(/CVE-\d{4}-\d{4,7}/gi) || [];
      const uniqueCVEs = [...new Set(cveMatches.map(c => c.toUpperCase()))];

      const art = {
        id: link || title,
        title,
        description: cleanDesc,
        link,
        source: feed.name,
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
}

// Helper: Check if article is already saved in Vault
function isArticleSaved(app, plugin, article) {
  if (!article || !article.title) return false;
  const safeTitle = article.title
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 70);
  const folderPath = normalizePath(plugin.settings.saveFolder || 'Areas/CyberSecurity/Haberler');
  const filePath = normalizePath(`${folderPath}/${safeTitle}.md`);
  return app.vault.getAbstractFileByPath(filePath) !== null;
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
    levelMeta.createEl('span', { cls: 'cybersec-progress-xp', text: `${rank.xp} puan` });

    // Hoverable "Kademe X/8" Pill -> reveals all 8 Academic Reader Tiers on hover/focus
    const rankHoverWrap = levelMeta.createEl('div', { cls: 'cybersec-rank-hover-wrap', attr: { tabindex: '0' } });
    const rankTrigger = rankHoverWrap.createEl('span', { cls: 'cybersec-rank-hover-trigger' });
    rankTrigger.createSpan({ text: `Kademe ${rank.current.level}/${rank.totalRanks}` });
    const infoIcon = rankTrigger.createSpan({ cls: 'cybersec-rank-hover-icon' });
    setIcon(infoIcon, 'chevron-down');

    const rankPopover = rankHoverWrap.createEl('div', { cls: 'cybersec-rank-popover' });
    rankPopover.createEl('div', { cls: 'cybersec-rank-popover-head', text: 'Akademik Okur Kademeleri' });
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
      barCaption.createSpan({ text: `Sonraki rütbe: ${rank.next.title} (${rank.next.minXp} puan)` });
      barCaption.createSpan({ text: `${rank.xpToNext} puan kaldı` });
    } else {
      barCaption.createSpan({ text: 'En üst akademik okur kademesine ulaşıldı' });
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
      ? `Bugün ${streak.todayCount} kayıt okundu`
      : streak.atRisk
        ? 'Bugün 1 okuma bekleniyor'
        : 'Bugün ilk okumayla başlat';

    addMetric('Aktif Seri', `${streak.currentStreak} gün`, streakSub, streak.readToday);
    addMetric('En Uzun Seri', `${streak.bestStreak} gün`, 'Kişisel rekor');
    addMetric(
      'Seri Koruma',
      `${streak.freezeTokens}/${streak.maxFreezeTokens}`,
      streak.freezeTokens >= streak.maxFreezeTokens
        ? 'Kapasite dolu (1 gün kaçırınca otomatik)'
        : `${streak.nextFreezeIn} gün sonra +1 hak`
    );

    // 4. Last 28 Days Activity Strip (GitHub / Anki style)
    const activitySection = contentEl.createEl('div', { cls: 'cybersec-progress-section' });
    const actHead = activitySection.createEl('div', { cls: 'cybersec-progress-section-head' });
    actHead.createSpan({ text: 'Son 28 Gün Okuma Ritmi' });
    const activeDaysCount = streak.days28.filter(d => d.count > 0).length;
    actHead.createSpan({ cls: 'cybersec-progress-muted', text: `${activeDaysCount}/28 aktif gün` });

    const strip = activitySection.createEl('div', { cls: 'cybersec-activity-strip' });
    streak.days28.forEach(d => {
      const cell = strip.createEl('div', {
        cls: `cybersec-activity-cell lvl-${d.level} ${d.isFrozen ? 'is-frozen' : ''} ${d.isToday ? 'is-today' : ''}`
      });
      cell.title = d.isFrozen
        ? `${d.date} — Seri Koruma kullanıldı`
        : `${d.date} — ${d.count} kayıt okundu`;
    });

    // 5. Interactive 6-Axis Spider / Radar Chart (Okuma Profili Radarı)
    const spiderSection = contentEl.createEl('div', { cls: 'cybersec-progress-section' });
    const spiderHead = spiderSection.createEl('div', { cls: 'cybersec-progress-section-head' });
    spiderHead.createSpan({ text: 'Okuma Profili Radarı' });
    const spiderReadout = spiderHead.createEl('span', {
      cls: 'cybersec-spider-readout',
      text: 'Detay için eksenlerin üzerine gel'
    });

    const normScore = (val, target) => {
      if (!val || val <= 0) return 0;
      return Math.min(1, Math.sqrt(val / Math.max(1, target)));
    };

    const axes = [
      { key: 'papers', label: 'Makale', raw: stats.totalPapersRead, target: 12, unit: 'akademik makale' },
      { key: 'threats', label: 'Tehdit', raw: stats.totalArticlesRead, target: 35, unit: 'rapor / haber' },
      { key: 'notes', label: 'Notlama', raw: stats.totalNotesSaved, target: 15, unit: 'Vault notu' },
      { key: 'highlights', label: 'Alıntı', raw: stats.totalHighlights || 0, target: 20, unit: 'alıntı' },
      { key: 'streak', label: 'Seri', raw: streak.bestStreak, target: 21, unit: 'gün en uzun seri' },
      { key: 'rhythm', label: 'Ritim', raw: activeDaysCount, target: 20, unit: 'aktif gün (28g)' }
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
        spiderReadout.setText(`${ax.label}: ${ax.raw} ${ax.unit} (%${ax.pct})`);
        spiderReadout.addClass('is-active');
      } else {
        spiderReadout.setText('Detay için eksenlerin üzerine gel');
        spiderReadout.removeClass('is-active');
      }
    };

    axes.forEach((ax, i) => {
      const pt = dataPoints[i];
      const lblPt = pointAt(i, maxR + 18);

      // Axis label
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

      // Visible vertex dot
      const dot = document.createElementNS(svgNS, 'circle');
      dot.setAttribute('cx', pt.x.toFixed(1));
      dot.setAttribute('cy', pt.y.toFixed(1));
      dot.setAttribute('r', '3.5');
      dot.setAttribute('class', 'cybersec-spider-dot');
      svg.appendChild(dot);
      dotEls.push(dot);

      // Generous invisible hover hit target
      const hit = document.createElementNS(svgNS, 'circle');
      hit.setAttribute('cx', pt.x.toFixed(1));
      hit.setAttribute('cy', pt.y.toFixed(1));
      hit.setAttribute('r', '13');
      hit.setAttribute('fill', 'transparent');
      hit.style.cursor = 'pointer';
      hit.addEventListener('mouseenter', () => setActiveAxis(i));
      hit.addEventListener('mouseleave', () => setActiveAxis(-1));
      svg.appendChild(hit);

      // Legend item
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
      text: `Puan: Rapor +${XP_RULES.newsRead} · Makale +${XP_RULES.paperRead} · Not +${XP_RULES.noteSaved} · Alıntı +${XP_RULES.highlightSaved} · Seri +5..20`
    });
    const weeklyBtn = footerRow.createEl('button', {
      cls: 'cybersec-hn-reader-btn-secondary',
      text: 'Haftalık Özet'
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
  }

  async onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('cybersec-reader-modal');
    applyThemeToElement(contentEl, this.plugin.settings);

    // Automatically mark article as read when opened in reader
    if (!this.plugin.isArticleRead(this.article)) {
      this.plugin.markArticleRead(this.article, true);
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
    if (this.article.cves && this.article.cves.length > 0) {
      const epssPanel = contentEl.createEl('div', { cls: 'cybersec-reader-epss-panel' });
      const renderEpssPanel = () => {
        epssPanel.empty();
        this.article.cves.slice(0, 4).forEach(cve => {
          const rec = EPSS_CACHE.get(cve.toUpperCase());
          const row = epssPanel.createEl('div', { cls: 'cybersec-reader-epss-row' });

          const leftGroup = row.createEl('div', { cls: 'cybersec-epss-left' });
          const cveLink = leftGroup.createEl('a', {
            cls: 'cybersec-cve-tag',
            text: cve,
            attr: { href: `https://nvd.nist.gov/vuln/detail/${cve}`, target: '_blank' }
          });
          cveLink.title = 'NVD detayını aç';

          // PoC & Exploit Pivot Links
          const pivots = leftGroup.createEl('div', { cls: 'cybersec-pivot-links' });
          pivots.createEl('a', {
            cls: 'cybersec-pivot-link',
            text: 'GitHub PoC',
            attr: { href: `https://github.com/search?q=${encodeURIComponent(cve)}&type=repositories&s=updated`, target: '_blank' }
          });
          pivots.createEl('a', {
            cls: 'cybersec-pivot-link',
            text: 'Nuclei',
            attr: { href: `https://github.com/projectdiscovery/nuclei-templates/search?q=${encodeURIComponent(cve)}`, target: '_blank' }
          });

          const metrics = row.createEl('div', { cls: 'cybersec-epss-metrics' });
          if (rec) {
            metrics.createEl('span', { text: `EPSS ${rec.epss}%` });
            metrics.createEl('span', { cls: 'cybersec-meta-sep', text: '·' });
            metrics.createEl('span', { cls: 'cybersec-epss-pct', text: `Yüzdelik %${rec.percentile}` });
            const track = metrics.createEl('span', { cls: 'cybersec-epss-track cybersec-epss-track-lg' });
            const fill = track.createEl('span', { cls: 'cybersec-epss-fill' });
            fill.style.width = `${Math.min(100, Math.max(4, rec.epss))}%`;
          } else if (rec === null) {
            metrics.createEl('span', { cls: 'cybersec-epss-pct', text: 'EPSS kaydı yok' });
          } else {
            metrics.createEl('span', { cls: 'cybersec-epss-pct', text: 'EPSS sorgulanıyor...' });
          }
        });
      };

      renderEpssPanel();
      if (this.plugin.settings.enableEpssEnrichment !== false) {
        fetchEpssBatch(this.article.cves).then(() => {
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
          attr: { href, target: '_blank' }
        });
      });
    }

    // Clustered Related Sources (when multiple feeds cover the same CVE)
    if (Array.isArray(this.article.relatedSources) && this.article.relatedSources.length > 0) {
      const relWrap = contentEl.createEl('div', { cls: 'cybersec-reader-related' });
      relWrap.createEl('span', { cls: 'cybersec-mitre-label', text: 'Diğer kaynaklar:' });
      this.article.relatedSources.forEach(rel => {
        relWrap.createEl('a', {
          cls: 'cybersec-pivot-link',
          text: rel.source,
          attr: { href: rel.link, target: '_blank', title: rel.title }
        });
      });
    }

    // Actions toolbar (Clean, zero emoji)
    const actions = contentEl.createEl('div', { cls: 'cybersec-reader-actions' });

    const isSaved = isArticleSaved(this.app, this.plugin, this.article);

    const saveBtn = actions.createEl('button', {
      cls: `cybersec-hn-reader-btn ${isSaved ? 'is-saved' : ''}`
    });
    const saveBtnText = saveBtn.createSpan({ text: isSaved ? 'Vault\'ta Kayıtlı' : 'Vault\'a Not Al' });

    const readToggleBtn = actions.createEl('button', {
      cls: 'cybersec-hn-reader-btn-secondary',
      text: 'Okundu ✓'
    });
    readToggleBtn.onclick = async () => {
      const currentlyRead = this.plugin.isArticleRead(this.article);
      await this.plugin.markArticleRead(this.article, !currentlyRead);
      readToggleBtn.setText(!currentlyRead ? 'Okundu ✓' : 'Okundu İşaretle');
    };

    const isBmInit = this.plugin.isArticleBookmarked(this.article);
    const bmBtn = actions.createEl('button', {
      cls: `cybersec-hn-reader-btn-secondary ${isBmInit ? 'is-bookmarked' : ''}`,
      text: isBmInit ? 'Sonra Oku ✓' : 'Sonra Oku'
    });
    bmBtn.onclick = async () => {
      const added = await this.plugin.toggleBookmark(this.article);
      bmBtn.toggleClass('is-bookmarked', added);
      bmBtn.setText(added ? 'Sonra Oku ✓' : 'Sonra Oku');
    };

    let openBtn = null;
    const addOpenBtn = (file) => {
      if (openBtn) return;
      openBtn = actions.createEl('button', { cls: 'cybersec-hn-reader-btn-secondary' });
      openBtn.createSpan({ text: 'Notu Aç' });
      openBtn.onclick = () => {
        if (file) {
          this.app.workspace.getLeaf(false).openFile(file);
          this.close();
        }
      };
    };

    if (isSaved) {
      const safeTitle = this.article.title.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().substring(0, 70);
      const filePath = normalizePath(`${this.plugin.settings.saveFolder || 'Areas/CyberSecurity/Haberler'}/${safeTitle}.md`);
      const file = this.app.vault.getAbstractFileByPath(filePath);
      if (file) addOpenBtn(file);
    }

    saveBtn.onclick = async () => {
      if (saveBtn.hasClass('is-saved')) {
        const safeTitle = this.article.title.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().substring(0, 70);
        const filePath = normalizePath(`${this.plugin.settings.saveFolder || 'Areas/CyberSecurity/Haberler'}/${safeTitle}.md`);
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (file) {
          this.app.workspace.getLeaf(false).openFile(file);
          this.close();
        }
        return;
      }

      saveBtnText.setText('Kaydediliyor...');
      const res = await saveArticleAsNote(this.app, this.plugin, this.article, false, this.extractedArticleText || '');
      if (res && res.success) {
        saveBtn.addClass('is-saved');
        saveBtnText.setText('Vault\'ta Kayıtlı');
        if (res.file) addOpenBtn(res.file);
        this.plugin.refreshOpenViews();
      } else {
        saveBtnText.setText('Vault\'a Not Al');
      }
    };

    if (this.article.pdfLink) {
      const pdfBtn = actions.createEl('button', { cls: 'cybersec-hn-reader-btn-secondary', text: 'PDF Aç' });
      pdfBtn.onclick = () => window.open(this.article.pdfLink, '_blank');
    }

    if (this.article.htmlLink) {
      const htmlBtn = actions.createEl('button', { cls: 'cybersec-hn-reader-btn-secondary', text: 'arXiv HTML' });
      htmlBtn.onclick = () => window.open(this.article.htmlLink, '_blank');
    }

    const extBtn = actions.createEl('button', { cls: 'cybersec-hn-reader-btn-secondary', text: 'Kaynağı Aç' });
    extBtn.onclick = () => window.open(this.article.link, '_blank');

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
        window.open(this.article.link, '_blank');
      });
    }

    // Clean Analysis Note (Left hairline rule, no nested card box)
    const guidanceBox = contentEl.createEl('div', { cls: 'cybersec-student-guidance' });
    guidanceBox.createEl('div', { cls: 'cybersec-guidance-head', text: `Analiz Notu · ${rank.tierLabel} (${rank.score.toFixed(1)}/10)` });
    guidanceBox.createEl('div', { cls: 'cybersec-guidance-body', text: `${rank.reason} — ${getStudentRecommendation(rank)}` });

    // Inline Highlight-to-Note bar (appears when user selects text inside the reader)
    const highlightBar = contentEl.createEl('div', { cls: 'cybersec-highlight-bar' });
    const highlightPreview = highlightBar.createEl('span', { cls: 'cybersec-highlight-preview' });
    const highlightSaveBtn = highlightBar.createEl('button', {
      cls: 'cybersec-highlight-save-btn',
      text: 'Alıntıyı Nota Ekle (+5p)',
      attr: { type: 'button' }
    });

    let pendingSelectionText = '';
    const captureHighlight = async () => {
      const sel = pendingSelectionText || (window.getSelection ? window.getSelection().toString().trim() : '');
      if (!sel || sel.length < 6) return;
      highlightSaveBtn.setText('Ekleniyor...');
      const res = await this.plugin.appendHighlightToNote(this.article, sel, this.extractedArticleText || '');
      if (res && res.success) {
        saveBtn.addClass('is-saved');
        saveBtnText.setText('Vault\'ta Kayıtlı');
        if (res.file) addOpenBtn(res.file);
        pendingSelectionText = '';
        highlightBar.removeClass('is-visible');
        window.getSelection?.()?.removeAllRanges?.();
      }
      highlightSaveBtn.setText('Alıntıyı Nota Ekle (+5p)');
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
      iocContainer.createEl('div', { cls: 'cybersec-ioc-header', text: `Tespit Edilen Göstergeler (IOC · ${total})` });
      const list = iocContainer.createEl('div', { cls: 'cybersec-ioc-list' });

      const addRow = (type, rawVal) => {
        const defanged = defangIOC(rawVal);
        const row = list.createEl('div', { cls: 'cybersec-ioc-row' });
        row.createEl('span', { cls: 'cybersec-ioc-type', text: type });
        row.createEl('code', { cls: 'cybersec-ioc-val', text: defanged });

        const pivots = row.createEl('div', { cls: 'cybersec-pivot-links' });
        const copyBtn = pivots.createEl('button', { cls: 'cybersec-pivot-btn', text: 'Kopyala' });
        copyBtn.onclick = () => {
          navigator.clipboard?.writeText(defanged);
          copyBtn.setText('Kopyalandı');
          setTimeout(() => copyBtn.setText('Kopyala'), 1200);
        };

        const vtUrl = type === 'IP'
          ? `https://www.virustotal.com/gui/ip-address/${encodeURIComponent(rawVal)}`
          : type === 'HASH'
            ? `https://www.virustotal.com/gui/file/${encodeURIComponent(rawVal)}`
            : `https://www.virustotal.com/gui/domain/${encodeURIComponent(rawVal)}`;
        pivots.createEl('a', { cls: 'cybersec-pivot-link', text: 'VT', attr: { href: vtUrl, target: '_blank' } });

        if (type === 'IP') {
          pivots.createEl('a', {
            cls: 'cybersec-pivot-link',
            text: 'Shodan',
            attr: { href: `https://www.shodan.io/host/${encodeURIComponent(rawVal)}`, target: '_blank' }
          });
          pivots.createEl('a', {
            cls: 'cybersec-pivot-link',
            text: 'AbuseIPDB',
            attr: { href: `https://www.abuseipdb.com/check/${encodeURIComponent(rawVal)}`, target: '_blank' }
          });
        }
      };

      iocs.ips.forEach(ip => addRow('IP', ip));
      iocs.domains.forEach(d => addRow('DOMAIN', d));
      iocs.hashes.forEach(h => addRow('HASH', h));
    };

    if (this.article.isPaper) {
      const absText = this.article.abstract || this.article.description || 'Özet bulunmuyor.';
      this.extractedArticleText = [
        this.article.authors ? `**Yazarlar:** ${this.article.authors}` : '',
        this.article.arxivId ? `**arXiv ID:** \`${this.article.arxivId}\`` : '',
        this.article.pdfLink ? `**PDF:** [Direkt PDF Aç](${this.article.pdfLink})` : '',
        '',
        '### Özet (Abstract)',
        absText
      ].filter(Boolean).join('\n');

      bodyEl.empty();
      if (this.article.authors) {
        bodyEl.createEl('p').innerHTML = `<b>Yazarlar:</b> ${this.article.authors}`;
      }
      if (this.article.arxivId) {
        bodyEl.createEl('p').innerHTML = `<b>arXiv ID:</b> <code>${this.article.arxivId}</code>`;
      }
      bodyEl.createEl('h3', { text: 'Akademik Özet (Abstract)' });
      bodyEl.createEl('p', { text: absText });
      bodyEl.createEl('h3', { text: 'Okuma ve Analiz Çerçevesi' });
      const ul = bodyEl.createEl('ul');
      [
        'Problem & Tehdit Modeli: Bu çalışma hangi güvenlik açığını veya otomasyon darboğazını çözüyor?',
        'Mimari & Yöntem: Hangi model/ajan/graf (PTG, RAG, FSM vb.) yaklaşımı kullanılmış?',
        'Deney & Benchmark: Hangi zafiyet sınıflarında (SQLi, XSS, Path Traversal, CVE) test edilmiş?',
        'Kısıtlar & Proje Fikri: Kendi mini labımda veya GitHub projemde bunun neresini uygulayabilirim?'
      ].forEach(item => ul.createEl('li', { text: item }));
      return;
    }

    bodyEl.innerHTML = `<i>makale içeriği yükleniyor...</i>`;

    try {
      const res = await requestUrl({ url: this.article.link });
      const parser = new DOMParser();
      const doc = parser.parseFromString(res.text, 'text/html');

      doc.querySelectorAll('script, style, iframe, nav, header, footer, noscript, .advertisement, .sidebar').forEach(el => el.remove());

      const articleNode = doc.querySelector('article') || doc.querySelector('.article-body') || doc.querySelector('.post-content') || doc.querySelector('main') || doc.body;

      bodyEl.empty();
      if (articleNode) {
        bodyEl.innerHTML = articleNode.innerHTML;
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
        bodyEl.innerHTML = `<p>${this.article.description || 'detaylı metin bulunamadı.'}</p>`;
        renderIOCs(this.article.description || '');
      }
    } catch (err) {
      bodyEl.empty();
      bodyEl.innerHTML = `
        <p><b>Host tarafından doğrudan okuma engellendi (CORS / Cloudflare):</b></p>
        <p><a href="${this.article.link}" target="_blank">Orijinal tarayıcı sekmesinde aç ↗</a></p>
        <hr style="margin: 14px 0; border: none; border-top: 1px solid var(--background-modifier-border);">
        <p><b>Özet:</b></p>
        <p>${this.article.description}</p>
      `;
      renderIOCs(this.article.description || '');
    }
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();
  }
}

// Save Article as Markdown Note with Student Rank & Analysis
async function saveArticleAsNote(app, plugin, article, silent = false, cachedText = '') {
  try {
    const dateStr = new Date().toISOString().split('T')[0];
    const safeTitle = article.title
      .replace(/[\\/:*?"<>|]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, 70);

    const folderPath = normalizePath(plugin.settings.saveFolder || 'Areas/CyberSecurity/Haberler');
    const filePath = normalizePath(`${folderPath}/${safeTitle}.md`);

    const folderExists = app.vault.getAbstractFileByPath(folderPath);
    if (!folderExists) {
      await app.vault.createFolder(folderPath);
    }

    const fileExists = app.vault.getAbstractFileByPath(filePath);
    if (fileExists) {
      if (!silent) new Notice(`⚠️ Bu haber zaten kayıtlı: ${safeTitle}`);
      return { success: true, alreadyExists: true, filePath, file: fileExists };
    }

    // Try fetching full web article text if enabled and not already provided
    let fullArticleText = cachedText || '';
    if (!fullArticleText && article.isPaper) {
      fullArticleText = [
        article.authors ? `**✍️ Yazarlar:** ${article.authors}` : '',
        article.arxivId ? `**🆔 arXiv ID:** \`${article.arxivId}\`` : '',
        article.pdfLink ? `**📄 Direkt PDF:** [PDF İndir / Oku](${article.pdfLink})` : '',
        article.htmlLink ? `**🌐 HTML Sürüm:** [arXiv HTML](${article.htmlLink})` : '',
        '',
        '### 📄 Akademik Özet (Abstract)',
        article.abstract || article.description || ''
      ].filter(Boolean).join('\n');
    } else if (!fullArticleText && plugin.settings.fetchFullContent && article.link && article.link.startsWith('http')) {
      try {
        const res = await requestUrl({ url: article.link });
        const parser = new DOMParser();
        const doc = parser.parseFromString(res.text, 'text/html');

        doc.querySelectorAll('script, style, iframe, nav, header, footer, noscript, .advertisement, .sidebar, .comments, .social-share, .related-posts, form').forEach(el => el.remove());

        const articleNode = doc.querySelector('article') || doc.querySelector('.article-body') || doc.querySelector('.post-content') || doc.querySelector('.entry-content') || doc.querySelector('main') || doc.body;

        if (articleNode) {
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
            fullArticleText = extracted.join('\n\n');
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
      `title: "${article.title.replace(/"/g, '\\"')}"`,
      `date_saved: ${dateStr}`,
      `source: "${article.source}"`,
      `domain: "${domain}"`,
      `url: "${article.link}"`,
      article.pdfLink ? `pdf_url: "${article.pdfLink}"` : null,
      article.arxivId ? `arxiv_id: "${article.arxivId}"` : null,
      article.authors ? `authors: "${article.authors.replace(/"/g, '\\"')}"` : null,
      `student_rank: ${rank.score}`,
      `student_tier: "${rank.tier}"`,
      `student_reason: "${rank.reason.replace(/"/g, '\\"')}"`,
      maxEpss ? `epss_max: ${maxEpss.epss}` : null,
      watchMatches.length > 0 ? `watchlist_matches: [${watchMatches.map(w => `"${w.replace(/"/g, '\\"')}"`).join(', ')}]` : null,
      mitreList.length > 0 ? `mitre_techniques: [${mitreList.map(m => `"${m.id}"`).join(', ')}]` : null,
      `cves: [${article.cves.map(c => `"${c}"`).join(', ')}]`,
      `tags:`,
      `  - cybersec/intel`,
      article.isPaper ? `  - cybersec/paper` : null,
      `  - student_rank/${rank.score >= 8.5 ? 'must_read' : rank.score >= 7.0 ? 'high_priority' : 'general'}`,
      `  - source/${article.sourceId}`,
      ...article.cves.map(c => `  - vulnerability/${c}`),
      ...mitreList.map(m => `  - mitre/${m.id}`),
      '---'
    ].filter(x => x !== null).join('\n');

    const cleanDesc = article.description ? article.description.replace(/"/g, '') : 'Detaylı özet bulunmuyor.';

    const noteBody = [
      frontmatter,
      '',
      'TARGET DECK: cybersec',
      '',
      `# ${article.title}`,
      '',
      `> [!IMPORTANT] Öncelik Puanı: **${rank.score} / 10** (${rank.tierLabel})`,
      `> - **Öncelik Sebebi:** ${rank.reason}`,
      `> - **Öğrenci Tavsiyesi:** ${getStudentRecommendation(rank)}`,
      '',
      `> [!INFO] ${article.isPaper ? 'Akademik Makale Detayları' : 'Tehdit İstihbarat Detayları'}`,
      `> - **Kaynak / Portal:** [${article.source}${domain ? ` (${domain})` : ''}](${article.link})`,
      article.pdfLink ? `> - **Direkt PDF:** [PDF Aç](${article.pdfLink})` : '',
      article.authors ? `> - **Yazarlar:** ${article.authors}` : '',
      `> - **Tarih:** ${dateStr}`,
      article.cves.length > 0 ? `> - **Tespit Edilen CVE:** ${article.cves.map(c => `\`${c}\``).join(', ')}` : '',
      maxEpss ? `> - **EPSS İstismar Olasılığı (${maxEpss.cve}):** %${maxEpss.epss} (Yüzdelik: %${maxEpss.percentile})` : '',
      mitreList.length > 0 ? `> - **MITRE ATT&CK:** ${mitreList.map(m => `\`${m.id}\` (${m.name})`).join(', ')}` : '',
      watchMatches.length > 0 ? `> - **Takip Listesi Eşleşmeleri:** ${watchMatches.join(', ')}` : '',
      '',
      '## Hızlı Özet',
      article.description || 'Detaylı özet bulunmuyor.',
      ...(iocLines.length > 0 ? ['', '## Tespit Edilen Göstergeler (IOC - Defanged)', ...iocLines] : []),
      '',
      '---',
      '',
      '## Detaylar ve Teknik İnceleme',
      fullArticleText || article.description || 'Haberin tam metni orijinal kaynak üzerinden incelenebilir.',
      '',
      '---',
      '',
      '## Pentest & SOC İnceleme Kontrol Listesi',
      '- [ ] Bu zafiyet bir öğrenci labında (PortSwigger Web Security Academy / Metasploitable / TryHackMe) simüle edilebilir mi?',
      '- [ ] Zafiyetin sömürülme vektörü nedir? (Ağ paketi, kimlik doğrulanmamış HTTP isteği, yerel komut satırı vb.)',
      '- [ ] Aktif istismar (PoC / Metasploit modülü) mevcut mu?',
      '- [ ] Savunma tarafı: Yama (patch) yoksa geçici hafifletme (Snort / WAF / YARA) nasıl yazılır?',
      '',
      '---',
      '',
      '## Anki Kartı',
      '',
      'START',
      'Temel',
      'TARGET DECK: cybersec',
      `Ön: [Tehdit İstihbaratı / Puan: ${rank.score}/10] ${article.title.replace(/"/g, '')} zafiyetinin/olayının temel sömürü mekanizması ve önemi nedir?`,
      `Geri: **Öncelik Puanı:** ${rank.score}/10 (${rank.tierLabel})<br>• **Analiz:** ${rank.reason}<br>• **Özet:** ${cleanDesc}<br>• **Kaynak:** ${article.source}${article.cves.length > 0 ? `<br>• **İlgili CVE:** ${article.cves.join(', ')}` : ''}${maxEpss ? `<br>• **EPSS:** %${maxEpss.epss}` : ''}`,
      `Tags: from_obsidian, cybersec, threat_intel, ${article.sourceId}, rank_${Math.floor(rank.score)}`,
      'END'
    ].filter(x => x !== undefined).join('\n');

    const createdFile = await app.vault.create(filePath, noteBody);
    if (plugin && typeof plugin.recordNoteSaved === 'function') {
      await plugin.recordNoteSaved(article);
    }
    if (!silent) {
      new Notice(`CyberSec Pulse: Not kaydedildi — ${safeTitle}`);
    }
    return { success: true, alreadyExists: false, filePath, file: createdFile };
  } catch (err) {
    console.error('[CyberSec Pulse] Save error:', err);
    if (!silent) {
      new Notice(`Not kaydedilemedi: ${err.message}`);
    }
    return { success: false, error: err.message };
  }
}

// Helpers
function sanitizeSnippet(html, maxLen) {
  if (!html) return '';
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  const text = (tmp.textContent || tmp.innerText || '').replace(/\s+/g, ' ').trim();
  return text.length > maxLen ? text.substring(0, maxLen) + '...' : text;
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

function padZero(num) {
  return num < 10 ? `0${num}` : `${num}`;
}

// Settings Tab
class CyberSecPulseSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl('h2', { text: 'CyberSec Pulse Settings' });

    new Setting(containerEl)
      .setName('Projeyi GitHub\'da Destekle')
      .setDesc('CyberSec Pulse işine yarıyorsa GitHub reposuna yıldız bırakarak yeni özelliklerin gelişimine destek olabilirsin (github.com/Nasuhii/cybersec-pulse)')
      .addButton(btn => btn
        .setButtonText('GitHub\'da Yıldız Ver')
        .setCta()
        .onClick(() => {
          window.open('https://github.com/Nasuhii/cybersec-pulse', '_blank');
        }))
      .addButton(btn => btn
        .setButtonText('Öneri / Hata Bildir')
        .onClick(() => {
          window.open('https://github.com/Nasuhii/cybersec-pulse/issues', '_blank');
        }))
      .addButton(btn => btn
        .setButtonText('GitHub Profili')
        .onClick(() => {
          window.open('https://github.com/Nasuhii', '_blank');
        }));

    containerEl.createEl('h3', { text: 'Görünüm ve Tema Renkleri (Obsidian Uyumlu)' });

    new Setting(containerEl)
      .setName('Yüzey Teması (Surface Theme)')
      .setDesc('Obsidian Temasıyla Uyumlu seçeneği aktif topluluk temanızın (Minimal, Catppuccin, Nord, Gruvbox vb.) arka plan ve metin renklerini doğrudan devralır')
      .addDropdown(drop => drop
        .addOption('obsidian', 'Obsidian Temasıyla Uyumlu (Önerilen)')
        .addOption('signal-wire', 'Signal Wire (Bağımsız Koyu / Açık)')
        .setValue(this.plugin.settings.themeMode || 'obsidian')
        .onChange(async (val) => {
          this.plugin.settings.themeMode = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Vurgu ve Sinyal Rengi (Accent Preset)')
      .setDesc('Obsidian Ana Rengi (Otomatik) seçildiğinde Görünüm -> Vurgu Rengi ayarınız anlık olarak algılanır ve tema değişince otomatik güncellenir')
      .addDropdown(drop => drop
        .addOption('obsidian', 'Obsidian Ana Rengi (Otomatik — Önerilen)')
        .addOption('vermilion', 'Signal Kırmızı')
        .addOption('amber', 'Radar Kehribar')
        .addOption('emerald', 'Zümrüt Yeşil')
        .addOption('cobalt', 'Kobalt Mavi')
        .addOption('slate', 'Monokrom (Sade)')
        .addOption('custom', 'Özel Renk Seçici')
        .setValue(this.plugin.settings.accentPreset || 'obsidian')
        .onChange(async (val) => {
          this.plugin.settings.accentPreset = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Özel Renkler (Sinyal · Takip · Tamamlandı)')
      .setDesc('Yalnızca yukarıdan "Özel Renk Seçici" seçildiğinde kullanılır; varsayılan modda Obsidian temanızın renkleri otomatik uygulanır')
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
        .setButtonText('Otomatiğe Sıfırla')
        .onClick(async () => {
          this.plugin.settings.themeMode = 'obsidian';
          this.plugin.settings.accentPreset = 'obsidian';
          this.plugin.settings.customSignalColor = '#ef4444';
          this.plugin.settings.customWatchColor = '#60a5fa';
          this.plugin.settings.customOkColor = '#34d399';
          await this.plugin.saveSettings();
          this.display();
        }));

    containerEl.createEl('h3', { text: 'Genel Ayarlar' });

    new Setting(containerEl)
      .setName('Save Folder')
      .setDesc('Vault folder where threat notes are clipped')
      .addText(text => text
        .setPlaceholder('Areas/CyberSecurity/Haberler')
        .setValue(this.plugin.settings.saveFolder)
        .onChange(async (value) => {
          this.plugin.settings.saveFolder = value.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Varsayılan Sıralama (Default Sort)')
      .setDesc('Akış ilk açıldığında haberlerin nasıl sıralanacağını belirler')
      .addDropdown(drop => drop
        .addOption('rank', 'Öncelik Puanı (Önce En Kritikler)')
        .addOption('date', 'En Yeni (Tarihe Göre)')
        .setValue(this.plugin.settings.defaultSortBy || 'rank')
        .onChange(async (val) => {
          this.plugin.settings.defaultSortBy = val;
          await this.plugin.saveSettings();
        }));

    containerEl.createEl('h3', { text: 'Okuma Takibi ve Günlük Not Otomasyonu' });

    new Setting(containerEl)
      .setName('Günlük Not Görevini Otomatik İşaretle')
      .setDesc('Bugün en az 1 tehdit raporu veya makale okunduğunda Daily_Notes/YYYY-MM-DD.md içindeki CyberSec Pulse maddesini otomatik [x] yapar')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.autoCheckDailyNote !== false)
        .onChange(async (val) => {
          this.plugin.settings.autoCheckDailyNote = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Günlük Not Klasörü')
      .setDesc('Günlük not dosyalarının bulunduğu klasör (Varsayılan: Daily_Notes)')
      .addText(text => text
        .setPlaceholder('Daily_Notes')
        .setValue(this.plugin.settings.dailyNotesFolder || 'Daily_Notes')
        .onChange(async (val) => {
          this.plugin.settings.dailyNotesFolder = val.trim() || 'Daily_Notes';
          await this.plugin.saveSettings();
        }));

    const streakNow = this.plugin.getStreakInfo();
    const rankNow = this.plugin.getReaderRankInfo();
    new Setting(containerEl)
      .setName('Okuma Serisi & Akademik Rütbe')
      .setDesc(`Mevcut rütbe: ${rankNow.current.title} (${rankNow.xp} puan) · Aktif seri: ${streakNow.currentStreak} gün · En uzun seri: ${streakNow.bestStreak} gün`)
      .addButton(btn => btn
        .setButtonText('Detayları Aç')
        .onClick(() => {
          new ReadingProgressModal(this.app, this.plugin).open();
        }));

    new Setting(containerEl)
      .setName('Okundu Geçmişini Sıfırla')
      .setDesc(`Şu an ${Array.isArray(this.plugin.settings.readIds) ? this.plugin.settings.readIds.length : 0} okunmuş kayıt tutuluyor`)
      .addButton(btn => btn
        .setButtonText('Geçmişi Temizle')
        .onClick(async () => {
          this.plugin.settings.readIds = [];
          this.plugin.settings.dailyReadLog = {};
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
          new Notice('CyberSec Pulse: Okundu geçmişi temizlendi.');
          this.display();
        }));

    containerEl.createEl('h3', { text: 'CTI Zenginleştirme (EPSS · MITRE ATT&CK · IOC · Kümeleme)' });

    new Setting(containerEl)
      .setName('Otomatik FIRST.org EPSS Skoru Çek')
      .setDesc('Haberlerde tespit edilen CVE kodları için gerçek zamanlı 30 günlük istismar olasılığı (EPSS %) ve yüzdelik verisini gösterir')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableEpssEnrichment !== false)
        .onChange(async (val) => {
          this.plugin.settings.enableEpssEnrichment = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Otomatik MITRE ATT&CK Teknik Eşleme')
      .setDesc('Haber ve makalelerden T1190, T1068, T1059 gibi ATT&CK tekniklerini otomatik çıkarır ve Vault notlarına #mitre etiketiyle bağlar')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableMitreMapping !== false)
        .onChange(async (val) => {
          this.plugin.settings.enableMitreMapping = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Otomatik IOC Çıkarımı ve Defanging')
      .setDesc('Okuyucuda açılan haberlerden IP, SHA256/MD5 hash ve defanged domainleri çıkarır; VirusTotal, Shodan ve AbuseIPDB hızlı bağlantıları sunar')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableIocExtraction !== false)
        .onChange(async (val) => {
          this.plugin.settings.enableIocExtraction = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Aynı CVE Haberlerini Kümele (Tekilleştir)')
      .setDesc('Birden fazla kaynak aynı CVE kodunu paylaştığında listede tek satırda toplar ve diğer kaynakları okuyucuda listeler')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.clusterByCVE !== false)
        .onChange(async (val) => {
          this.plugin.settings.clusterByCVE = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Günlük & Haftalık Özet Bültenleri')
      .setDesc('Bugünün kritik tehditlerini veya son 7 günün EPSS liderleri + okuma/seri performansını tek tıkla Markdown notuna aktarır')
      .addButton(btn => btn
        .setButtonText('Günlük Bülten')
        .onClick(async () => {
          await this.plugin.exportDailyBriefing();
        }))
      .addButton(btn => btn
        .setButtonText('Haftalık Özet')
        .onClick(async () => {
          await this.plugin.exportWeeklyDigest();
        }));

    containerEl.createEl('h3', { text: 'Kişisel Takip Listesi, Gürültü Filtresi ve Özel RSS' });

    new Setting(containerEl)
      .setName('Takip Anahtar Kelimeleri (Watchlist)')
      .setDesc('Virgülle ayırarak yazın (Örn: Ivanti, Fortinet, LLM, SQLi, kernel, RCE). Eşleşen haberler öne çıkar ve Takip sekmesinde toplanır')
      .addTextArea(area => {
        area
          .setPlaceholder('Ivanti, Fortinet, LLM, SQLi, RCE, kernel, Zero-Day')
          .setValue(this.plugin.settings.watchlistKeywords || '')
          .onChange(async (val) => {
            this.plugin.settings.watchlistKeywords = val;
            await this.plugin.saveSettings();
          });
        area.inputEl.rows = 3;
        area.inputEl.style.width = '100%';
      });

    new Setting(containerEl)
      .setName('Sessize Alınacak Kelimeler (Mute List)')
      .setDesc('Akışta görmek istemediğiniz konuları virgülle ayırarak yazın (Örn: webinar, sponsored, crypto scam, funding)')
      .addText(text => text
        .setPlaceholder('webinar, sponsored, funding')
        .setValue(this.plugin.settings.muteKeywords || '')
        .onChange(async (val) => {
          this.plugin.settings.muteKeywords = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Özel RSS / Atom Kaynakları')
      .setDesc('Her satıra bir kaynak yazın: İsim | https://site.com/feed.xml (veya sadece URL). Kaydedip paneli yenilediğinizde Özel RSS sekmesi aktif olur')
      .addTextArea(area => {
        area
          .setPlaceholder('Project Zero | https://googleprojectzero.blogspot.com/feeds/posts/default\nKrebs on Security | https://krebsonsecurity.com/feed/')
          .setValue(this.plugin.settings.customFeeds || '')
          .onChange(async (val) => {
            this.plugin.settings.customFeeds = val;
            await this.plugin.saveSettings();
          });
        area.inputEl.rows = 4;
        area.inputEl.style.width = '100%';
      });

    containerEl.createEl('h3', { text: 'Otomatik Not Alma ve Arşivleme (Auto-Clipper)' });

    new Setting(containerEl)
      .setName('Otomatik Not Kaydet (Auto-Save to Vault)')
      .setDesc('Haber akışı tarandığında yeni tehdit raporlarını otomatik olarak vault içerisine Markdown notu olarak kaydeder')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.autoSaveEnabled)
        .onChange(async (val) => {
          this.plugin.settings.autoSaveEnabled = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Minimum Öğrenci Puan Şartı (Min Rank for Auto-Save)')
      .setDesc('Yalnızca puanı bu eşiğin üzerinde olan yüksek öncelikli haberleri otomatik kaydet (Örn: 8.5 MUST-READ)')
      .addSlider(slider => slider
        .setLimits(5.0, 9.5, 0.5)
        .setValue(this.plugin.settings.autoSaveMinRank || 8.5)
        .setDynamicTooltip()
        .onChange(async (val) => {
          this.plugin.settings.autoSaveMinRank = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Haberin Tam Metnini Web\'den Çek (Fetch Full Web Content)')
      .setDesc('Haber notu oluşturulurken orijinal web sayfasına bağlanıp makalenin tam metnini ve paragraflarını notun içine ekler')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.fetchFullContent)
        .onChange(async (val) => {
          this.plugin.settings.fetchFullContent = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Otomatik Kaydetme Limiti (Auto-Save Limit)')
      .setDesc('Her otomatik taramada en fazla kaç adet yeni haber not olarak kaydedilsin (Varsayılan: 10)')
      .addSlider(slider => slider
        .setLimits(1, 25, 1)
        .setValue(this.plugin.settings.autoSaveLimit || 10)
        .setDynamicTooltip()
        .onChange(async (val) => {
          this.plugin.settings.autoSaveLimit = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Yalnızca CVE İçerenleri Otomatik Kaydet (CVE Only)')
      .setDesc('Açık olduğunda yalnızca resmi CVE kodu tespit edilen kritik zafiyetleri otomatik kaydeder')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.autoSaveOnlyCVE)
        .onChange(async (val) => {
          this.plugin.settings.autoSaveOnlyCVE = val;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Tüm Akışı Şimdi Vault\'a Not Olarak Aktar')
      .setDesc('Şu an yüklü olan tüm haber akışını hemen not olarak kaydet')
      .addButton(btn => btn
        .setButtonText('Şimdi Senkronize Et & Kaydet')
        .setCta()
        .onClick(async () => {
          const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CYBERSEC);
          if (leaves.length > 0 && leaves[0].view) {
            await leaves[0].view.saveAllArticles(leaves[0].view.filteredArticles, false);
          } else {
            await this.plugin.autoFetchAndSaveAll(false);
          }
        }));

    new Setting(containerEl)
      .setName('Haber Değişim Süresi (Rotation Interval)')
      .setDesc('Her haber kartının ekranda kalma süresi (Varsayılan: 5 Dakika / 300 Saniye)')
      .addDropdown(drop => drop
        .addOption('30', '30 Saniye')
        .addOption('60', '1 Dakika')
        .addOption('180', '3 Dakika')
        .addOption('300', '5 Dakika (Varsayılan)')
        .addOption('600', '10 Dakika')
        .addOption('900', '15 Dakika')
        .setValue(String(this.plugin.settings.rotationIntervalSec || 300))
        .onChange(async (val) => {
          this.plugin.settings.rotationIntervalSec = parseInt(val, 10) || 300;
          await this.plugin.saveSettings();
        }))
      .addText(text => text
        .setPlaceholder('Örn: 300')
        .setValue(String(this.plugin.settings.rotationIntervalSec || 300))
        .onChange(async (val) => {
          const num = parseInt(val, 10);
          if (!isNaN(num) && num >= 5) {
            this.plugin.settings.rotationIntervalSec = num;
            await this.plugin.saveSettings();
          }
        }));

    new Setting(containerEl)
      .setName('Max Items per Feed')
      .setDesc('Number of latest items to pull from each intelligence source')
      .addSlider(slider => slider
        .setLimits(5, 30, 5)
        .setValue(this.plugin.settings.maxItemsPerFeed)
        .setDynamicTooltip()
        .onChange(async (val) => {
          this.plugin.settings.maxItemsPerFeed = val;
          await this.plugin.saveSettings();
        }));

    containerEl.createEl('h3', { text: 'Intelligence Streams' });

    new Setting(containerEl)
      .setName('CISA KEV Catalog')
      .setDesc('Official Known Exploited Vulnerabilities catalog (JSON)')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableCISA)
        .onChange(async (v) => {
          this.plugin.settings.enableCISA = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('BleepingComputer')
      .setDesc('Ransomware and high-impact security breaches')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableBleeping)
        .onChange(async (v) => {
          this.plugin.settings.enableBleeping = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('The Hacker News')
      .setDesc('Global cybersecurity journalism & breaking news')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableTHN)
        .onChange(async (v) => {
          this.plugin.settings.enableTHN = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('PortSwigger Research')
      .setDesc('Burp Suite research & novel web attack vectors')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enablePortSwigger)
        .onChange(async (v) => {
          this.plugin.settings.enablePortSwigger = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Reddit /r/netsec')
      .setDesc('Community technical analyses and exploit writeups')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableNetsec)
        .onChange(async (v) => {
          this.plugin.settings.enableNetsec = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('USOM')
      .setDesc('Türkiye Ulusal Siber Olaylara Müdahale Merkezi feed')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableUSOM)
        .onChange(async (v) => {
          this.plugin.settings.enableUSOM = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('arXiv cs.CR (Kriptografi ve Güvenlik)')
      .setDesc('arXiv Cryptography & Security (cs.CR) kategorisinden güncel akademik siber güvenlik makalelerini çeker')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableArxivPapers !== false)
        .onChange(async (v) => {
          this.plugin.settings.enableArxivPapers = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('arXiv cs.AI (Yapay Zeka & Otonom Ajanlar)')
      .setDesc('Agentic pentest, LLM güvenliği ve akıl yürütme makaleleri için cs.AI akışını açar')
      .addToggle(toggle => toggle
        .setValue(Boolean(this.plugin.settings.enableArxivAI))
        .onChange(async (v) => {
          this.plugin.settings.enableArxivAI = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('arXiv cs.NI (Ağ Güvenliği & NIDS)')
      .setDesc('Ağ mimarisi, trafik analizi ve saldırı tespit sistemleri (NIDS) makaleleri için cs.NI akışını açar')
      .addToggle(toggle => toggle
        .setValue(Boolean(this.plugin.settings.enableArxivNI))
        .onChange(async (v) => {
          this.plugin.settings.enableArxivNI = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('arXiv cs.LG (Makine Öğrenmesi & Adversarial ML)')
      .setDesc('Conformal prediction, anomali tespiti ve adversarial makine öğrenmesi makaleleri için cs.LG akışını açar')
      .addToggle(toggle => toggle
        .setValue(Boolean(this.plugin.settings.enableArxivLG))
        .onChange(async (v) => {
          this.plugin.settings.enableArxivLG = v;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Seçilmiş LLM & Pentest Makale Kütüphanesi')
      .setDesc('VulnBot, PentestGPT, AutoPenBench, P2SQL ve web pentest LLM makalelerini Makaleler sekmesinde gösterir')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableCuratedPapers !== false)
        .onChange(async (v) => {
          this.plugin.settings.enableCuratedPapers = v;
          await this.plugin.saveSettings();
        }));
  }
}

module.exports = CyberSecPulsePlugin;
