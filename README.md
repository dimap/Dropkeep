<div align="center">

<img alt="Dropkeep" src="public/logo.svg" width="108" height="108" />

<h1>Dropkeep</h1>

<p>
  <strong>English</strong> | <a href="README.ru.md">Русский</a>
</p>

<p>
  <strong>Self-hosted visual bookmark, note, and to-do manager in the style of Raindrop.io</strong><br />
  Nested collections, smart filters, GitHub release tracker, Telegram bot, dedicated YouTube player &amp; offline downloader (yt-dlp), dual link availability checker with proxy/Wayback recovery, grouped duplicate comparison, notes with images, To-Do lists with progress &amp; priorities, full offline web snapshots, browser extension, Google Keep import, SQLite storage, and bring-your-own AI models.
</p>

<p>
  <img src="https://img.shields.io/badge/Version-1.5.0-0B72E7?style=flat-square" alt="Version 1.5.0" />
  <img src="https://img.shields.io/badge/Self--Hosted-Docker-0B72E7?style=flat-square" alt="Docker Self-Hosted" />
  <img src="https://img.shields.io/badge/Database-SQLite%20WAL-334155?style=flat-square" alt="SQLite WAL" />
  <img src="https://img.shields.io/badge/Frontend-React%2019%20%2B%20Tailwind%20v4-0EA5E9?style=flat-square" alt="React 19" />
  <img src="https://img.shields.io/badge/AI-OpenAI--Compatible%20%2F%20Ollama-10B981?style=flat-square" alt="OpenAI Compatible AI" />
</p>

</div>

---

## Screenshots

<table>
  <tr>
    <td width="30%"><img src="docs/screenshots/workspace-light.png" alt="Main workspace"></td>
    <td width="30%"><img src="docs/screenshots/workspace-dark-inspector.png" alt="Bookmark list and inspector"></td>
    <td width="30%"><img src="docs/screenshots/add-bookmark-ai.png" alt="Add bookmark modal"></td>
  </tr>
  <tr>
    <td align="center">Main workspace</td>
    <td align="center">List, AI summary (TL;DR), and offline copy</td>
    <td align="center">Add bookmark &amp; AI enrichment</td>
  </tr>
</table>

---

## Features

### Bookmarks, Organization & Search
- **Nested collections** with custom icons, drag-and-drop organization, and optional child item inclusion.
- **Smart filters** by content type (Articles, Videos, **YouTube**, **GitHub**, Images, Links, Documents, Notes, To-Do lists), Favorites, Notes &amp; Highlights, Offline copies, Untagged, **Duplicates**, **Broken links**, and **Available externally**.
- **Per-filter &amp; per-collection view settings** — view mode (`List`, `Cards`, `Headlines`, `Masonry`), column count, and visible fields are saved independently for each smart filter, collection, and tag (with one-click reset to default).
- **Grouped Duplicate Comparison** — identical URLs are grouped together (2, 3, or more copies) instead of shown as a flat list, highlighting differences in folders, tags, highlights, notes, favorites, and offline copies, with a **Best copy** badge and **Select extras** action for fast cleanup.
- **Advanced Search** — search across titles, descriptions, notes, to-do items, highlights, tags, domains, saved page text, and operators (`is:favorite`, `is:github`, `is:offline`, `is:untagged`, `type:note`, `type:todo`, `domain:github.com`).
- **Bulk Actions** — refresh previews, check link availability, move, tag, favorite, restore, or delete multiple bookmarks at once.

### GitHub Releases Tracker
- Dedicated **GitHub** filter (`is:github`) in the sidebar with tracked repository count and unread badge.
- **Release Feed** split panel with unread filter, stable vs. pre-release toggle, repository metadata (stars, forks, language, license), changelog notes, and per-release or bulk read marking.
- Uses GitHub API when `GITHUB_TOKEN` is set, or automatically falls back to public Atom feeds and HTML scraping, with `SCRAPER_PROXY_URL` support and background sync (`GITHUB_SYNC_INTERVAL_MINUTES`).

### Dual Link Availability Checker & Quick Recovery
- Checks links simultaneously from your **local server** and **external probes** (`Globalping` / `check-host.net`), individually or in bulk.
- Automatically classifies bookmarks into **Broken** and **Available externally (blocked locally)**.
- **Wayback Machine** shortcut on broken bookmarks for instant archive lookup.
- **Open via proxy** button (`/api/bookmarks/:id/proxy-open`) for externally reachable links blocked on your local network when `SCRAPER_PROXY_URL` is configured (with strict SSRF &amp; CSP sandbox isolation).

### Telegram Bot (RU / EN)
- Integrated long-polling Telegram bot configurable in **Settings → Tools → Telegram Bot** or via `TELEGRAM_BOT_TOKEN` / `TELEGRAM_ALLOWED_USERS`, with one-time 6-digit pairing codes (`/pair CODE`).
- Save links or forwarded posts (including `#tags`, notes, auto-metadata, and YouTube AI summaries), send plain text or `/note` to create notes, browse `/list`, `/fav`, `/collections`, `/tags`, `/stats`, search with `/search`, or use inline queries (`@bot query`).
- Supports both **English** and **Russian** with automatic language detection from Telegram (`language_code`) and interactive `/lang` switching (`/lang ru`, `/lang en`, or inline buttons).

### Notes & To-Do Lists
- **Built-in notes** with card colors, cover/image attachments, Markdown rendering, and tags.
- **To-Do lists** where every task supports percentage progress (`0–100%`) and priority levels (`Low`, `Medium`, `High`, `Urgent`).

### Browser Extension, Bookmarklet & PWA
- **Dropkeep Browser Extension** — downloadable ready-to-install ZIP archive directly from *Settings → Tools* (Chrome, Edge, Brave, Vivaldi, Firefox):
  - Extracts title, description, cover (`og:image`), favicon, and readable text directly from the open tab (bypassing Cloudflare / auth walls).
  - Saves page text selections directly to **Highlights** with marker colors.
  - Captures and updates **full offline HTML snapshots** straight from your browser tab.
- **PWA & Web Share Target** — install Dropkeep as a desktop or mobile app with offline shell caching, quick-add shortcut (`/?add=1`), and native Android/mobile share menu support.
- **Browser bookmarklet**, clipboard URL auto-paste, and **batch URL import**.

### Offline Snapshots & YouTube Downloader (`yt-dlp`)
- **Dedicated YouTube Player & Offline Archiver**:
  - Popup player (`youtube-nocookie`) with chapters, description, and transcript.
  - Choose quality (`360p`, `480p`, `720p`, `1080p`, `Best`) and download MP4 + official or auto-generated subtitles (`.vtt`) via `yt-dlp`, with local playback and MP4 export.
- **Standalone Offline HTML Snapshots (SingleFile / Wayback style)** — archives full pages with CSS, images, SVG, and web fonts inside a single self-contained `.html` file without requiring Gotenberg.
- **Built-in Viewer** with Desktop/Mobile viewport toggle, `.html` download, and Wayback Machine link (plus legacy `.pdf` snapshot support).

### Bilingual UI & Customization
- **Full English & Russian Localization** — switches across the web app, AI prompts, proxy error pages, and Telegram bot (**Settings → App → Language** or `navigator.language` auto-detection).
- **4 Themes** (`Light`, `Dark`, `Dark sidebar`, `Sepia`), **5 fallback cover styles**, large font mode, configurable card buttons, click behavior, and resizable sidebar / inspector panels.

### Bring-Your-Own AI Models (Optional)
Works with any OpenAI-compatible endpoint: **OpenAI, OpenRouter, DeepSeek, LiteLLM, Ollama, vLLM, LM Studio**.
- **On-demand auto-fill** — suggests tags, best matching collection, and concise excerpt.
- **AI Smart Search** — semantic search inside the top search bar.
- **TL;DR Summaries** — 3–5 bullet takeaways cached in SQLite.
- **Automatic YouTube Summaries** — summarizes videos in your active language (`en` / `ru`) using transcript, chapters, and description.
- When AI variables are unset, all AI controls stay hidden cleanly.

### Import, Export & Security
- **Import & Export** in **Netscape HTML** (Raindrop.io, Chrome, Firefox, Safari with folder hierarchy), **CSV**, and full **JSON** backup.
- **Google Keep & Markdown/TXT Import** — `.zip` archives (Google Takeout), `.json`/`.html` Keep files, and `.md`/`.txt` notes preserving checklists, colors, tags, and attached images.
- **Optional Master Password & API Tokens** — keep open inside Tailscale / LAN or enable password auth (`APP_PASSWORD`) plus personal API tokens for extensions and scripts (*Settings → Access*).

---

## Quick Start (Docker)

All persistent data (SQLite database, offline page snapshots, downloaded YouTube videos & subtitles, note images, and covers) lives inside a single `/data` volume.

### Option 1. Pre-built Image from GitHub Container Registry (GHCR) — Recommended

[![Publish Docker Image to GHCR](https://github.com/dimap/Dropkeep/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/dimap/Dropkeep/actions/workflows/docker-publish.yml)

Multi-architecture images (`linux/amd64` and `linux/arm64` for x86_64 servers, Apple Silicon, and Raspberry Pi) are published automatically on every release.

#### Using `docker compose`

Create `docker-compose.yml`:

```yaml
services:
  dropkeep:
    image: ghcr.io/dimap/dropkeep:latest
    container_name: dropkeep
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
      - PORT=3000
      - DATA_DIR=/data
      # Optional: master password protection
      # - APP_PASSWORD=your-strong-password
      # - SESSION_SECRET=your-long-random-hex-secret
      # Optional: HTTP/HTTPS/SOCKS5 proxy for scraping, snapshots & external open
      # - SCRAPER_PROXY_URL=http://192.168.1.1:8080
      # - SCRAPER_PROXY_MODE=fallback
      # Optional: GitHub Personal Access Token for 5000 req/hr & background release tracking
      # - GITHUB_TOKEN=ghp_...
      # - GITHUB_SYNC_INTERVAL_MINUTES=360
      # Optional: Telegram bot (or configure in Settings -> Tools)
      # - TELEGRAM_BOT_TOKEN=123456789:ABC...
      # - TELEGRAM_ALLOWED_USERS=123456789
      # Optional: OpenAI-compatible AI model (smart search, TL;DR, tagging, YouTube summaries)
      # - AI_API_URL=https://openrouter.ai/api/v1
      # - AI_API_KEY=sk-...
      # - AI_MODEL=openai/gpt-4o-mini
      # Optional: Gotenberg ONLY for fallback screenshots of pages without og:image
      # - GOTENBERG_URL=http://gotenberg:3000
    volumes:
      - dropkeep_data:/data

  # Optional sidecar ONLY for fallback cover screenshots (run: docker compose --profile screenshots up -d)
  gotenberg:
    image: gotenberg/gotenberg:8
    container_name: dropkeep-gotenberg
    profiles: ["screenshots"]
    restart: unless-stopped
    # If Chromium also needs a proxy:
    # command: ["gotenberg", "--chromium-proxy-server=http://your-proxy:8080"]

volumes:
  dropkeep_data:
    driver: local
```

Start the container:

```bash
docker compose up -d
```

#### Quick One-Liner (`docker run`)

```bash
docker run -d \
  --name dropkeep \
  --restart unless-stopped \
  -p 3000:3000 \
  -v dropkeep_data:/data \
  ghcr.io/dimap/dropkeep:latest
```

Open `http://localhost:3000` in your browser.

#### Updating & Version Tags

```bash
docker compose pull && docker compose up -d
```

Available image tags:
- `ghcr.io/dimap/dropkeep:latest` — latest stable release
- `ghcr.io/dimap/dropkeep:1.5.0` — exact release version
- `ghcr.io/dimap/dropkeep:1.5` or `:1` — latest release in the `1.5.x` / `1.x` series
- `ghcr.io/dimap/dropkeep:preview` — manual preview build

### Option 2. Build from Source

```bash
git clone https://github.com/dimap/Dropkeep.git dropkeep
cd dropkeep
cp .env.example .env

# Run (x86_64 / ARM64 / Raspberry Pi, without Gotenberg)
docker compose up -d --build

# Or include Gotenberg for fallback cover screenshots:
docker compose --profile screenshots up -d --build
```

---

## Environment Variables

Configure via `.env` or the `environment` section in `docker-compose.yml`:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Web server port |
| `DATA_DIR` | `./data` (`/data` in Docker) | Directory for `dropkeep.db`, `snapshots/`, `covers/`, and `videos/` |
| `APP_PASSWORD` | *(empty)* | Master password for login. Leave empty for open LAN/Tailscale mode or set it in UI |
| `SESSION_SECRET` | *(auto)* | Secret used to sign session cookies (auto-generated in memory if omitted) |
| `SCRAPER_PROXY_URL` | *(empty)* | HTTP/HTTPS/SOCKS5 proxy for server-side scraping, snapshots, and proxy-open (`http://host:8080` or `socks5h://gluetun:1080`) |
| `SCRAPER_PROXY_MODE` | `fallback` | Proxy mode: `fallback` (used only when direct request fails/blocks) or `always` |
| `GITHUB_TOKEN` | *(empty)* | Optional GitHub PAT for 5,000 req/hr rate limits (public Atom + HTML fallback works without a token) |
| `GITHUB_SYNC_INTERVAL_MINUTES` | `360` | Background GitHub release sync interval in minutes (`0` disables auto sync) |
| `TELEGRAM_BOT_TOKEN` | *(empty)* | Telegram bot token from `@BotFather` (also configurable via UI) |
| `TELEGRAM_ALLOWED_USERS` | *(empty)* | Comma-separated numeric Telegram user/chat IDs allowed to access the bot |
| `GOTENBERG_URL` | *(empty)* | Optional Gotenberg 8 URL (`http://gotenberg:3000`) only for fallback cover screenshots |
| `AI_API_URL` | *(empty)* | Base URL for OpenAI-compatible API (`https://openrouter.ai/api/v1`, `http://host.docker.internal:11434/v1`) |
| `AI_API_KEY` | *(empty)* | API key (not required for local Ollama) |
| `AI_MODEL` | *(empty)* | Model ID (e.g. `openai/gpt-4o-mini` or `qwen2.5:7b`) |
| `CORS_ALLOWED_ORIGINS` | *(empty)* | Extra allowed origins (comma-separated; browser extension works out of the box) |
| `APP_URL` | `http://localhost:3000` | Public URL where Dropkeep is hosted |

---

## Local Development

Requires **Node.js 22+**.

```bash
npm install
cp .env.example .env
npm run dev
```

Scripts:
- `npm run dev` — starts Express + Vite dev server on port `3000`
- `npm run build` — builds production frontend assets into `dist/`
- `npm run lint` — runs TypeScript type checking (`tsc --noEmit`)
- `npm start` — runs the production server

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons, PDF.js (for legacy PDF snapshots)
- **Backend:** Node.js 22, Express, `better-sqlite3` (WAL), `yt-dlp` + FFmpeg (bundled in Docker), Cheerio, `@mozilla/readability`, `linkedom`, `fflate`, `https-proxy-agent`, `socks-proxy-agent`
- **Optional:** Gotenberg 8 (Chromium) for fallback cover screenshots, any OpenAI-compatible LLM API, Telegram Bot API

See [Changelog](CHANGELOG.md) ([Русский](CHANGELOG.ru.md)) for release notes.
