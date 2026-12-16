# Changelog

All notable changes to Dropkeep are documented in this file.  
[Русская версия (CHANGELOG.ru.md)](CHANGELOG.ru.md)

## [1.6.0] — 2026-12-16

Quality-of-life and reliability release adding **pinned sidebar filters**, **System theme support**, **inline To-Do quick-add**, **weighted search relevance ranking**, **exclusion support in AI smart search**, **Reddit/Notion/SPA offline snapshot extraction**, and **much smoother sidebar resizing** on large bookmark libraries.

### Added

- **Pinned Smart Filters in Sidebar**:
  - Any filter in the **Filters** section (such as *Notes* or *To-Do*) can now be pinned via its pin button to appear in the top navigation block right below *Trash*.
  - Pinned list starts empty by default so the top section stays minimal, persists across sessions in user preferences, and supports unpinning from either location.
- **System Theme**:
  - Added a **System** theme option in *Settings → App* that automatically follows your OS light/dark appearance (`prefers-color-scheme`) in real time alongside *Light*, *Dark*, *Dark sidebar*, and *Sepia*.
- **Inline To-Do Quick-Add in Preview**:
  - Added a quick-add task input with priority selector directly inside the To-Do bookmark preview modal so new checklist items can be added immediately without opening the full editor.
- **AI Smart Search Exclusions & Negation**:
  - Smart Search now reliably handles exclusion queries (e.g., *"All bookmarks except github"*, *"without videos"*, `-domain:...`, `-is:...`, `-type:...`), with robust structured JSON fallback and deterministic parsing when LLM responses are empty or malformed.

### Improved

- **Weighted Search Relevance Ranking**:
  - Under default sorting, search queries now rank exact and prefix matches in **title**, **tags**, and **domain** significantly higher than matches in **notes/excerpts** and **offline page body text**, keeping primary results (e.g., Steam bookmarks when searching `steam`) at the top.
- **Reddit, Notion & SPA Offline Snapshots**:
  - Added specialized extractors and structured payload fallbacks (`__NEXT_DATA__`, JSON-LD, Reddit JSON / `old.reddit.com`, Notion public page data) so pages that initially return a JavaScript loading shell produce readable offline HTML snapshots and accurate metadata.
- **Context-Aware Quick Search Operator Hints**:
  - The search operator hint popover now hides automatically while typing normal search terms and stays visible only when the search input is empty or while typing a matching operator prefix (`is:`, `type:`, `domain:`, or `-`).
- **Sidebar & Panel Resize Performance**:
  - Replaced global CSS variable updates during drag with direct target panel width updates in `requestAnimationFrame`, added `content-visibility: auto` and layout containment for cards/rows, froze grid wrapper width during drag on large collections, and removed permanent `backdrop-blur` on static card badges.

### Fixed

- **Resize Handle Double-Click & Narrow Header**:
  - Added a drag movement threshold on resize handles so double-clicking reliably resets panel width to default, and adjusted sidebar header controls so the collapse button never clips at minimum sidebar width (`210px`).

---

## [1.5.0] — 2026-12-15

Major release adding **full English & Russian localization** across the web app, AI prompts, Telegram bot, and documentation, alongside the GitHub Releases tracker, Telegram bot integration, dual link availability checker with proxy/Wayback recovery, grouped duplicate comparison, per-filter view settings, PWA support, and customizable themes.

### Added

- **Full English & Russian Localization (Web UI, AI, Bot, Docs)**:
  - Interactive **Language** switcher (`Русский` | `English`) in *Settings → App* with automatic browser language detection (`navigator.language`) and persistence (`dropkeep_lang`).
  - Localized all UI screens, smart filters, duplicate diff badges, task priorities, date/file-size formatting, error toasts, browser bookmarklet export, and offline/PWA prompts.
  - Propagates active language (`X-Dropkeep-Lang` / `?lang=`) to AI smart search, tagging, TL;DR summaries, YouTube summaries, and server proxy error pages.
  - Added bilingual support to the Telegram bot: automatic detection from Telegram `language_code`, interactive `/lang` command (`/lang`, `/lang ru`, `/lang en`, inline picker buttons), localized reply keyboards & command menus, and SQLite per-user/chat language persistence.
  - English primary `README.md` and `CHANGELOG.md` paired with Russian `README.ru.md` and `CHANGELOG.ru.md`.
- **GitHub Releases Tracker**:
  - Dedicated **GitHub** smart filter (`is:github`) in the sidebar with tracked repository count and unread badge.
  - **Release Feed** split panel with unread filter, stable vs. pre-release filter, repository metadata (stars, forks, language, license), changelog notes, and per-release or bulk read actions.
  - Background and manual sync via GitHub API (with optional `GITHUB_TOKEN`) or automatic public Atom feeds & HTML fallback, `SCRAPER_PROXY_URL` support, and deduplication across identical repo URLs.
  - Environment variables `GITHUB_TOKEN` and `GITHUB_SYNC_INTERVAL_MINUTES` (default `360`).
- **Telegram Bot**:
  - Long-polling bot for browsing bookmarks (`/list`, `/fav`, `/search`, `/collections`, `/tags`, `/stats`), inline search (`@bot query`), and adding links or `/note` items (with `#tags`, metadata scraping, and YouTube AI summaries).
  - Configurable in *Settings → Tools → Telegram Bot* or via `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALLOWED_USERS`, including 6-digit pairing codes (`/pair`) and connection diagnostics.
- **Dual Link Availability Checker & Quick Recovery**:
  - Concurrent link checks from your server and external probes (`Globalping` / `check-host.net`), individually or in bulk.
  - Smart filters **Broken links** and **Available externally (blocked locally)**.
  - Direct **Wayback Machine** link on broken bookmarks and safe **Open via proxy** (`/api/bookmarks/:id/proxy-open`) for externally reachable links when `SCRAPER_PROXY_URL` is configured.
- **PWA & Web Share Target**:
  - Installable Progressive Web App with offline shell caching and quick-add shortcut (`/?add=1`).
  - Receives URLs, titles, and plain-text notes directly from the Android/mobile system Share sheet.
- **Workspace Appearance & Flexibility**:
  - 4 themes (**Light**, **Dark**, **Dark sidebar**, **Sepia**), 5 fallback cover styles, large font mode, configurable click actions, and custom card buttons.
  - Resizable left sidebar and right inspector / GitHub panel with persisted widths.

### Improved

- **Grouped Duplicate Comparison**:
  - The **Duplicates** filter now groups identical URLs together (2, 3, or more copies) instead of displaying a flat list.
  - Highlights differences between copies (folders, tags, highlights, notes, favorites, offline snapshots) with a **Best copy** badge and **Select extras** actions.
- **Per-Filter & Per-Collection View Settings**:
  - View mode (`List`, `Cards`, `Headlines`, `Masonry`), column count, and visible fields are saved independently for each smart filter, collection, and tag, with a reset-to-default action.
- **GitHub Sync Pagination**:
  - Fixed release sync completeness across large bookmark libraries (e.g., syncing all tracked GitHub bookmarks without pagination truncation).

### Security & Reliability

- Enforced authentication, strict per-redirect SSRF validation, HTML script stripping, and isolated CSP sandboxing (`sandbox`, `no-store`, `nosniff`, `no-referrer`) when serving externally blocked pages via server proxy.
- Fixed React hook ordering in `BookmarkViews` when transitioning out of the loading state.

---

## [1.4.0] — Previous Release

- Built-in self-contained offline HTML snapshots (SingleFile / Wayback style).
- Dedicated YouTube player modal and offline MP4 + subtitle downloader via `yt-dlp`.
- `SCRAPER_PROXY_URL` proxy support (`fallback` / `always`).
- Browser extension (v1.2.0), Google Keep & Markdown/TXT import, built-in Notes and To-Do lists, optional AI features, and master password auth.
