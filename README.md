# CyberSec Pulse

Obsidian threat intelligence wire, native arXiv security paper reader (`cs.CR / cs.AI / cs.NI / cs.LG`), 1-click Markdown clipper with EPSS / MITRE ATT&CK / defanged IOCs, and an academic reading streak & spider radar profile.

<p align="center">
  <a href="https://obsidian.md"><img src="https://img.shields.io/badge/Obsidian-Plugin-b151f0?logo=obsidian&logoColor=white" alt="Obsidian Plugin"></a>
  <a href="https://github.com/Nasuhii/cybersec-pulse/releases/latest"><img src="https://img.shields.io/github/v/release/Nasuhii/cybersec-pulse?color=10b981&label=Release" alt="Latest Release"></a>
  <a href="https://github.com/Nasuhii/cybersec-pulse/stargazers"><img src="https://img.shields.io/github/stars/Nasuhii/cybersec-pulse?style=flat&color=f59e0b" alt="GitHub Stars"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
</p>

<p align="center">
  <img src="assets/cybersec-pulse-wire.png" alt="CyberSec Pulse Adaptive Sidebar Wire" width="38%" />
  &nbsp;&nbsp;
  <img src="assets/cybersec-pulse-radar.png" alt="CyberSec Pulse Reading Streak and Spider Radar" width="54%" />
</p>

<p align="center">
  <img src="assets/cybersec-pulse-reader.png" alt="CyberSec Pulse In-App Reader with EPSS, Highlights, and Defanged IOCs" width="76%" />
</p>

---

## Core Capabilities

- **Native Obsidian arXiv PDF Reader (`PDF++` Compatible)**: Click **PDF** (or press `p` in the reader) to download verified `%PDF-` preprints directly into your vault (`Papers PDF folder`) and open them natively inside Obsidian for highlighting and note-taking—bypassing Web Viewer PDF errors. Re-opening loads the local copy immediately.
- **Resilient Intelligence Engine (6x Parallel)**: Fetches built-in and custom feeds in parallel batches with automatic fallbacks:
  - **arXiv (`cs.CR`, `cs.AI`, `cs.NI`, `cs.LG`)**: Falls back to the official arXiv Atom API on weekends or empty RSS windows.
  - **CISA KEV**: Newest-first sorting by `dateAdded`.
  - **Automatic Feed Fallbacks**: `r/netsec` falls back to **Krebs on Security** on rate limits; `USOM` falls back to **CISA Cybersecurity Advisories** when RSS is unavailable.
  - **Balanced Offline Cache**: Retains up to 400 round-robin items across all enabled feeds for instant startup.
- **CTI Enrichment in Reader**: Real-time **FIRST.org EPSS** exploit probability bars (with TTL cache), **MITRE ATT&CK** technique tags, GitHub PoC & Nuclei template pivots, and **defanged IOC extraction** (public IPs excluding software version strings, SHA256/MD5 hashes, defanged domains) with VirusTotal, Shodan, and AbuseIPDB pivots.
- **1-Click Vault Clipper & Highlight-to-Note**: Select any quote in the in-app reader to append it under `## Key Highlights` (`+5 pts`), or clip full structured Markdown notes with YAML frontmatter, local PDF wikilinks, lab checklists, and Anki flashcards.
- **Native Theme & Live Accent Sync**: Inherits your active Obsidian community theme and tracks your Accent Color in real time via `css-change`, with container-query layouts for narrow sidebars.
- **Reading Streak, Freeze & 6-Axis Spider Radar**: 8-tier academic reader ladder (`Freshman Reader` to `Lead Researcher`), automatic **Streak Freeze** tokens every 7 days, a 28-day heatmap, an interactive 6-axis SVG Spider Radar, and Daily/Weekly Markdown digest exports.

---

## Security & Privacy Design

Built for reading untrusted external advisories and disclosure lists safely inside Electron/Obsidian:

- **Zero Telemetry**: Connects only to your enabled feeds and FIRST.org EPSS (optional toggle). No analytics or external backend.
- **SSRF & URI Hardening**: Blocks `javascript:`, `file:`, `obsidian://` URI schemes and private/loopback/IPv6-mapped (`::`, `::ffff:*`, `127.0.0.0/8`, RFC1918, link-local) hosts across all fetch and link handlers; all external links enforce `rel="noopener noreferrer"`.
- **Safe HTML, PDF & Markdown Handling**: Strips active/embedded elements (`script`, `iframe`, `object`, `embed`, `svg`, `form`, `srcset`) before `sanitizeHTMLToDom`, forces `referrerpolicy="no-referrer"` on HTTPS images, enforces parser byte limits (4 MB XML / 2 MB HTML / 50 MB `%PDF-`), and escapes YAML frontmatter and Markdown links.

---

## Built-In Feeds & Custom RSS Starter Pack

**Built-in sources:** CISA KEV, BleepingComputer, The Hacker News, PortSwigger Research, `r/netsec` *(Krebs on Security fallback)*, USOM *(CISA Advisories fallback)*, `arXiv` (`cs.CR`, `cs.AI`, `cs.NI`, `cs.LG`), and a curated LLM & Web Pentesting paper library.

You can paste additional sources directly into **Settings → Custom RSS and Atom feeds** (`Name | URL`) and filter each source individually from the panel dropdown:

```text
WatchTowr Labs | https://labs.watchtowr.com/rss/
Google Project Zero | https://googleprojectzero.blogspot.com/feeds/posts/default
ZDI Published CVEs | https://www.zerodayinitiative.com/rss/published/
ProjectDiscovery | https://blog.projectdiscovery.io/rss/
Trail of Bits | https://blog.trailofbits.com/index.xml
Embrace The Red | https://embracethered.com/blog/index.xml
Unit 42 | https://unit42.paloaltonetworks.com/feed/
Wiz Research | https://www.wiz.io/blog/rss.xml
Mandiant Threat Intel | https://cloudblog.withgoogle.com/topics/threat-intelligence/rss/
Cisco Talos | https://blog.talosintelligence.com/rss/
SANS ISC | https://isc.sans.edu/rssfeed_full.xml
```

---

## Keyboard Shortcuts (Panel-Scoped)

| Key | Context | Action |
| :---: | :---: | :--- |
| `j` / `k` | Panel | Next / previous item |
| `Enter` / `o` | Panel | Open selected item in Reader |
| `s` | Panel / Reader | Clip to Vault / open saved note |
| `b` | Panel / Reader | Toggle **Read Later** bookmark |
| `m` | Panel / Reader | Toggle read status |
| `u` | Panel | Toggle **Unread Only** filter |
| `l` | Panel | Expand / collapse full feed list |
| `p` | Reader / Panel | Open arXiv PDF in Obsidian *(Reader)* · Pause rotator *(Panel)* |
| `h` | Reader | Save selected text highlight to note |
| `v` | Panel / Reader | Open original source in browser |
| `/` | Panel | Focus search bar |
| `1–5` | Panel | Switch primary tabs |
| `r` / `?` | Panel | Refresh feeds / toggle shortcut guide |

---

## Installation

### Option 1: BRAT (Recommended)
1. Install and enable **Obsidian42 - BRAT** from Community Plugins.
2. Open **Settings → BRAT → Add Beta plugin**.
3. Enter `https://github.com/Nasuhii/cybersec-pulse` and click **Add Plugin**.
4. Enable **CyberSec Pulse** under **Community plugins**.

### Option 2: Manual / Git Clone
```bash
cd /path/to/vault/.obsidian/plugins
git clone https://github.com/Nasuhii/cybersec-pulse.git cybersec-pulse
```
Or download `main.js`, `manifest.json`, and `styles.css` from [Releases](https://github.com/Nasuhii/cybersec-pulse/releases/latest) into `.obsidian/plugins/cybersec-pulse/`, then reload Obsidian.

---

## Support & License

If CyberSec Pulse helps your security research or study workflow, consider starring **[github.com/Nasuhii/cybersec-pulse](https://github.com/Nasuhii/cybersec-pulse)**.

Released under the [MIT License](LICENSE) — [Nasuhii](https://github.com/Nasuhii).
