# CyberSec Pulse

Native Obsidian threat intelligence wire, academic security paper reader (`arXiv cs.CR / cs.AI / cs.NI / cs.LG`), 1-click Markdown note clipper with EPSS / MITRE ATT&CK / defanged IOCs, and an academic reading streak & spider radar profile.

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

## Features

- **Native Obsidian Theme & Live Accent Auto-Sync**: Transparently inherits your active Obsidian community theme surface (Velocity, Minimal, Catppuccin, Nord, Light/Dark) and automatically tracks your Obsidian Accent Color in real time via `css-change` — zero color seams, container-query responsive for narrow sidebars.
- **Threat Wire, Priority Scoring & Collapsible Minimalist Feed**: Keeps your sidebar calm with the Spotlight card on top and an expandable full feed drawer (`l`) below, priority scoring (`1.0–10.0`), cross-source CVE clustering, combinable view + source filters, and a 1-click **Unread (`u`)** toggle.
- **Academic Papers & Native Obsidian PDF Reader**: Live feeds for `arXiv cs.CR`, plus toggleable `cs.AI`, `cs.NI`, and `cs.LG` (with automatic arXiv Atom API fallback on weekends), alongside a curated LLM & Web Pentesting paper library that downloads PDFs into your vault and opens them natively in Obsidian (`PDF++` compatible).
- **CTI Enrichment in Reader**: Real-time **FIRST.org EPSS** exploit probability bars, **MITRE ATT&CK** technique tags, GitHub PoC & Nuclei template pivots, and automatic **defanged IOC extraction** (IP, Domain, SHA256/MD5) with VirusTotal, Shodan, and AbuseIPDB lookups.
- **Highlight-to-Note & 1-Click Vault Clipper**: Select any sentence in the in-app reader to append it directly under `## Key Highlights` in your Vault note (`+5 pts`), or clip the full structured Markdown note with YAML frontmatter and Anki flashcards.
- **Read Later Queue (`Later`) & Offline Cache**: Bookmark stories or papers (`b`) without cluttering your Vault, and enjoy instant `0ms` panel hydration from local offline cache when Obsidian launches.
- **Reading Streak, Freeze & 6-Axis Spider Radar**: Builds daily reading habits with an 8-tier academic reader rank system (`Freshman Reader` → `Lead Researcher`, hoverable tier ladder), automatic **Streak Freeze** tokens earned every 7 days, a 28-day activity heatmap, and an interactive **6-axis SVG Spider Radar** (`Papers`, `Threats`, `Notes`, `Highlights`, `Streak`, `Rhythm`).
- **Daily & Weekly Digests**: Export daily threat briefings or 7-day Weekly Digests (top 5 EPSS threats, weekly reads, streak stats, and Read Later queue) as clean Markdown notes.
- **7+ Built-In Intelligence Sources + Custom RSS**: CISA KEV, BleepingComputer, The Hacker News, PortSwigger Research, `/r/netsec`, USOM, `arXiv` (`cs.CR / cs.AI / cs.NI / cs.LG`), plus custom RSS/Atom feeds, Watchlist & Mute filters.

---

## Keyboard Shortcuts (Panel-Scoped)

| Key | Action |
| :---: | :--- |
| `j` / `k` | Next / previous item |
| `Enter` / `o` | Open selected item in Reader |
| `s` | Clip to Vault / open saved note |
| `b` | Toggle **Read Later** bookmark |
| `m` | Toggle read status |
| `u` | Toggle **Unread Only** filter |
| `l` | Expand / collapse full feed list |
| `h` | Save selected text highlight to note *(in Reader)* |
| `p` | Download & open arXiv PDF natively in Obsidian *(in Reader)* / Pause rotator *(in Panel)* |
| `v` | Open original source in browser |
| `/` | Focus search bar |
| `1–5` | Switch primary tabs |
| `r` / `?` | Refresh feeds / toggle shortcut guide |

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

## Support

If CyberSec Pulse helps your security research or daily study workflow, consider starring the repository on GitHub: **[github.com/Nasuhii/cybersec-pulse](https://github.com/Nasuhii/cybersec-pulse)**.

## License

[MIT](LICENSE) — [Nasuhii](https://github.com/Nasuhii)
