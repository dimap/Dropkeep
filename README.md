<div align="center">

<img alt="Dropkeep" src="public/logo.svg" width="108" height="108" />

<h1>Dropkeep</h1>

<p>
  <strong>English</strong> | <a href="README.ru.md">Русский</a>
</p>

<p>
  <strong>Self-hosted visual bookmark, note, and to-do manager in the style of Raindrop.io</strong><br />
</p>

<p>
  <img src="https://img.shields.io/badge/Version-1.6.0-0B72E7?style=flat-square" alt="Version 1.6.0" />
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
    <td align="center">Add bookmark</td>
  </tr>
</table>

---

## Features

### Bookmarks, Organization & Search
- **Multiple ways to save bookmarks**
  - Via the web interface
  - Import from a browser or another bookmark manager
  - [Browser bookmarklet](#browser-extension-bookmarklet-and-pwa)
  - [Browser extension](#browser-extension-bookmarklet-and-pwa)
  - [Telegram bot](#telegram-bot)
  - Android app
  - [PWA app](#browser-extension-bookmarklet-and-pwa)
- **Rich bookmark metadata**
  - Preview image (fetched automatically)
  - Title (fetched automatically)
  - Description (fetched automatically)
  - Personal note
  - Highlights / quotes
  - Brief summary (via [AI](#custom-ai-models-optional))
  - Collection and tags
- **Nested collections** with custom icons or emoji, drag-and-drop support, and optional subfolder inclusion.
- **Smart filters** by content type or bookmark properties, with the option to pin favorite filters to the top sidebar section. Several filters come with dedicated interfaces that make managing that content much easier.
- **Advanced search** — relevance-ranked search across all bookmark data with optional AI semantic search. Supports search and exclusion operators (`is:favorite`, `is:github`, `is:offline`, `is:untagged`, `type:note`, `type:todo`, `domain:github.com`, `-domain:...`).
- **Bulk actions** — refresh previews, check link availability, move, tag, favorite, restore, or delete multiple items at once.

### Dual Link Availability Checker & Recovery
- Checks links simultaneously from your **local server** and via **external probes** (`Globalping` / `check-host.net`) — one by one or in bulk.
- Splits issues into **Broken links** and **Available externally (blocked locally)** so you can tell dead links apart from sites that are only blocked on your network.
- Quick **Wayback Machine** button on broken bookmarks in the list and inspector to see what used to be on the page.
- Safe **Open via proxy** (`/api/bookmarks/:id/proxy-open`) when `SCRAPER_PROXY_URL` is configured, protected with strict SSRF checks and CSP sandboxing.

### Offline Page Snapshots
- **Full standalone HTML page copies** right like the Wayback Machine — preserves CSS styles, images, SVG graphics, and web fonts inside a single `.html` file, because things on the internet disappear fast.
- **Built-in viewer** with Desktop/Mobile viewport toggle, `.html` download, and a quick link to the Wayback Machine (plus support for older `.pdf` snapshots).

### GitHub Releases Tracker
- **Dedicated smart filter for GitHub repositories** showing tracked repo count and unread release badges.
- **Release Feed** — similar to GitHub's home feed, scoped to the repositories you saved.
- **Quick project overview** (stars, forks, language, license, release notes).
- Works via the GitHub API (when `GITHUB_TOKEN` is set) or automatically falls back to public Atom feeds and HTML scraping, with `SCRAPER_PROXY_URL` support and background syncing (`GITHUB_SYNC_INTERVAL_MINUTES`).

### Working with YouTube
- **Dedicated smart filter for YouTube videos**.
- **Pop-up video player** with key video info, chapters, and timestamp support.
- **Video downloading** powered by `yt-dlp`, with quality selection and subtitle download (official or auto-generated).
- **Offline video player** with a custom wrapper supporting subtitles, Picture-in-Picture, chapters, and timestamps.
- **Video summaries** powered by optional [AI](#custom-ai-models-optional).

### Notes & To-Do Lists
- **Built-in notes** with cover images, Markdown formatting, and tags.
- **To-Do lists** — every individual task supports **percentage progress** and **priority levels**, with quick inline task addition right in the preview modal.

### Telegram Bot
- Integrated bot configurable in *Settings → Tools → Telegram Bot* or via `TELEGRAM_BOT_TOKEN` / `TELEGRAM_ALLOWED_USERS` (with one-time 6-digit `/pair` codes).
- Save links and forwarded posts (with `#tags`, notes, auto-metadata, and YouTube AI summaries), create notes from plain text or `/note`, browse via `/list`, `/fav`, `/collections`, `/tags`, `/stats`, `/search`, or use inline search (`@bot query`).

### Browser Extension, Bookmarklet, and PWA
- **Dedicated browser extension** — downloadable as a ready-to-install ZIP archive straight from *Settings → Tools* (Chrome, Edge, Brave, Vivaldi, and Firefox):
  - Extracts the title, description, cover (`og:image`), favicon, and article text directly from your open tab (bypassing blocks and Cloudflare).
  - Saves selected text on a page straight to **Highlights**.
  - Captures and updates **full offline page snapshots** directly from the open tab.
- **PWA & Web Share Target** — easy installation on your phone, with an offline app shell cache, quick-add shortcut, and sharing links or text straight from the system Share sheet.
- **Browser bookmarklet** to quickly save the current tab without installing anything.

### Custom AI Models (Optional)
Works with any OpenAI-compatible API: **OpenAI, OpenRouter, DeepSeek, LiteLLM, Ollama, vLLM, LM Studio**.
- **On-demand auto-fill** — suggests tags, a matching collection, and a short description.
- **Semantic smart search** right inside the search bar.
- **Quick summaries (TL;DR)** cached in SQLite.
- **Automatic YouTube summaries** based on video content.
- Connecting an AI model is completely optional and strictly assistive: without one configured, all core functionality remains fully available and no AI buttons even appear in the UI.

### Import, Export & Access Protection
- **Bookmark import & export** in **Netscape HTML** (Raindrop.io, Chrome, Firefox, Safari with folder hierarchy preserved), **CSV**, and full **JSON** backups.
- **Google Keep & Markdown/TXT import** — supports Google Takeout `.zip` archives, standalone `.json`/`.html` files, and `.md`/`.txt` notes while preserving checklists, card colors, tags, and image attachments.
- **Optional master password & API tokens** — `APP_PASSWORD` for web access and personal API tokens (*Settings → Access*) for the browser extension and scripts.

---

## Quick Start (Docker)

All data (SQLite database, offline page copies, downloaded YouTube videos & subtitles, note images, and covers) is stored in a single `/data` Docker volume.

### Option 1. Pre-built Image from GitHub (GHCR) — Recommended

[![Publish Docker Image to GHCR](https://github.com/dimap/Dropkeep/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/dimap/Dropkeep/actions/workflows/docker-publish.yml)

Every new release automatically builds and publishes multi-architecture images (`linux/amd64` and `linux/arm64` — suitable for x86_64 servers, Apple Silicon, and Raspberry Pi).

#### Running with `docker compose`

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
      # Optional: HTTP/HTTPS/SOCKS5 proxy for scraping, offline snapshots, and proxy viewing
      # - SCRAPER_PROXY_URL=http://192.168.1.1:8080
      # - SCRAPER_PROXY_MODE=fallback
      # Optional: GitHub token for higher API rate limits when tracking releases
      # - GITHUB_TOKEN=ghp_...
      # - GITHUB_SYNC_INTERVAL_MINUTES=360
      # Optional: Telegram bot (or configure in UI under Settings -> Tools)
      # - TELEGRAM_BOT_TOKEN=123456789:ABC...
      # - TELEGRAM_ALLOWED_USERS=123456789
      # Optional: OpenAI-compatible AI model
      # - AI_API_URL=https://openrouter.ai/api/v1
      # - AI_API_KEY=sk-...
      # - AI_MODEL=openai/gpt-4o-mini
    volumes:
      - dropkeep_data:/data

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

The app will be available at `http://localhost:3000`.

#### Updating & Choosing a Version

```bash
docker compose pull && docker compose up -d
```

Available image tags:
- `ghcr.io/dimap/dropkeep:latest` — latest stable release
- `ghcr.io/dimap/dropkeep:1.6.0` — exact release version
- `ghcr.io/dimap/dropkeep:1.6` or `:1` — latest version in the `1.6.x` / `1.x` branch
- `ghcr.io/dimap/dropkeep:preview` — test image from a manual build; used to test upcoming features and may contain unexpected bugs.

### Option 2. Build from Source

```bash
git clone https://github.com/dimap/Dropkeep.git dropkeep
cd dropkeep
cp .env.example .env

# Run (x86_64 / ARM64 / Raspberry Pi)
docker compose up -d --build
```

---

## Environment Variables

Configured in `.env` or the `environment` section of `docker-compose.yml`:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Web server port |
| `DATA_DIR` | `./data` (`/data` in Docker) | Directory for `dropkeep.db`, `snapshots/`, `covers/`, and `videos/` |
| `APP_PASSWORD` | *(empty)* | Master password for login |
| `SESSION_SECRET` | *(auto)* | Secret used to sign session cookies |
| `SCRAPER_PROXY_URL` | *(empty)* | HTTP/HTTPS/SOCKS5 proxy for page fetching, offline snapshots, and proxy viewing (`http://192.168.1.1:8080` or `socks5h://gluetun:1080`) |
| `SCRAPER_PROXY_MODE` | `fallback` | Proxy mode: `fallback` (only on direct request failure) or `always` |
| `GITHUB_TOKEN` | *(empty)* | Optional GitHub PAT (raises rate limit to 5,000 req/hr; Atom feeds and HTML fallback work without a token) |
| `GITHUB_SYNC_INTERVAL_MINUTES` | `360` | Background GitHub release check interval in minutes (`0` disables sync) |
| `TELEGRAM_BOT_TOKEN` | *(empty)* | Bot token from `@BotFather` (can also be configured in the web UI) |
| `TELEGRAM_ALLOWED_USERS` | *(empty)* | Comma-separated numeric Telegram user/chat IDs |
| `AI_API_URL` | *(empty)* | Base URL of an OpenAI-compatible API |
| `AI_API_KEY` | *(empty)* | Model API key (not required for local Ollama) |
| `AI_MODEL` | *(empty)* | Model ID (`openai/gpt-4o-mini`, `qwen2.5:7b`, etc.) |
| `CORS_ALLOWED_ORIGINS` | *(empty)* | Comma-separated list of extra allowed web origins |
| `APP_URL` | `http://localhost:3000` | Public URL of your Dropkeep instance |

---

## Local Development

Requires **Node.js 22+**.

```bash
npm install
cp .env.example .env
npm run dev
```

Commands:
- `npm run dev` — starts Express + Vite in development mode on port `3000`
- `npm run build` — builds frontend assets into `dist/`
- `npm run lint` — runs TypeScript type checks (`tsc --noEmit`)
- `npm start` — starts the built production server

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons, PDF.js (for compatibility with older PDF snapshots)
- **Backend:** Node.js 22, Express, `better-sqlite3` (WAL), `yt-dlp` + FFmpeg (included in the Docker image), Cheerio, `@mozilla/readability`, `linkedom`, `fflate`, `https-proxy-agent`, `socks-proxy-agent`
- **Optional:** any OpenAI-compatible LLM API, Telegram Bot API

## Repository Policy

> [!NOTE]
> Please note! This project was originally built for personal needs, which shows in some features that are unusual for standard bookmark managers (like the GitHub tracker and notes), though I figured someone else might still find it useful. Because of this, PRs are not accepted. If you like the project and want to build something on top of it, I recommend forking it.

Changelog: [CHANGELOG.md](CHANGELOG.md) ([Русский](CHANGELOG.ru.md)).
