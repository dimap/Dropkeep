<div align="center">

<img alt="Dropkeep" src="public/logo.svg" width="108" height="108" />

<h1>Dropkeep</h1>

<p>
  <a href="README.md">English</a> | <strong>Русский</strong>
</p>

<p>
  <strong>Self-hosted визуальный менеджер закладок, заметок и списков задач в стиле Raindrop.io</strong><br />
</p>

<p>
  <img src="https://img.shields.io/badge/Версия-1.5.0-0B72E7?style=flat-square" alt="Версия 1.5.0" />
  <img src="https://img.shields.io/badge/Self--Hosted-Docker-0B72E7?style=flat-square" alt="Docker Self-Hosted" />
  <img src="https://img.shields.io/badge/Database-SQLite%20WAL-334155?style=flat-square" alt="SQLite WAL" />
  <img src="https://img.shields.io/badge/Frontend-React%2019%20%2B%20Tailwind%20v4-0EA5E9?style=flat-square" alt="React 19" />
  <img src="https://img.shields.io/badge/AI-OpenAI--Compatible%20%2F%20Ollama-10B981?style=flat-square" alt="OpenAI Compatible AI" />
</p>

</div>

---

## Скриншоты

<table>
  <tr>
    <td width="30%"><img src="docs/screenshots/workspace-light.png" alt="Основной экран"></td>
    <td width="30%"><img src="docs/screenshots/workspace-dark-inspector.png" alt="Список и инспектор"></td>
    <td width="30%"><img src="docs/screenshots/add-bookmark-ai.png" alt="Добавление закладки"></td>
  </tr>
  <tr>
    <td align="center">Основной экран</td>
    <td align="center">Список, краткая выжимка (TL;DR) и офлайн-копия</td>
    <td align="center">Добавление закладки</td>
  </tr>
</table>

---

## Возможности

### Закладки, организация и поиск
- **Много способов добавить закладки**
  - Через веб-интерфейс
  - Импорт из браузера или другого сервиса закладок
  - [Букмарклет для браузера](#расширение-браузера-букмарклет-и-pwa)
  - [Расширение для браузера](#расширение-браузера-букмарклет-и-pwa)
  - [Telegram-бот](#telegram-бот)
  - Android-приложение
  - [PWA приложение](#расширение-браузера-букмарклет-и-pwa)
- **Много свойств закладок**
  - Превью (берётся автоматически)
  - Заголовок (берётся автоматически)
  - Описание (берётся автоматически)
  - Личная заметка
  - Цитата
  - Краткая выжимка (используя [ИИ](#подключение-собственных-ии-моделей-опционально))
  - Коллекция и теги
- **Вложенные коллекции** с выбором иконок или эмодзи, перетаскиванием и опцией включения подпапок.
- **Умные фильтры** по типу контента или особенностям закладки. Некоторые фильтры имеют отдельный интерфейс, который позволяет удобнее управлять этим содержимым.
- **Расширенный поиск** - поиск по всем данным закладки и поддержка поиска с помощью ИИ. Поддержка операторов (`is:favorite`, `is:github`, `is:offline`, `is:untagged`, `type:note`, `type:todo`, `domain:github.com`).
- **Массовые действия** - массовое обновление превью, проверка доступности ссылок, перенос, тегирование, избранное, восстановление и удаление.

### Двойная проверка доступности ссылок и восстановление
- Одновременная проверка ссылок с вашего **сервера** и через **внешние зонды** (`Globalping` / `check-host.net`) — по одной или массово.
- Разделение на **«Сломанные ссылки»** и **«Доступны извне (блок локально)»** для удобства отсеивания мёртвых ссылок или тех, которые заблокированы конкретно у вас.
- Быстрая кнопка **Wayback Machine** на сломанных закладках в списке и инспекторе, чтобы вспомнить что было по этой ссылке.
- Безопасное открытие через серверный прокси (**«Через прокси»**, маршрут `/api/bookmarks/:id/proxy-open`) при настроенном `SCRAPER_PROXY_URL` со строгой защитой от SSRF и CSP-песочницей.

### Офлайн-копии страниц
- **Полные автономные HTML-копии страниц** прямо как у Wayback Machine — сохраняются стили CSS, изображения, SVG и веб-шрифты в одном `.html`-файле. Потому что информация в интернете сейчас быстро теряется.
- **Встроенный просмотрщик** с переключателем ПК / мобильный вид, скачиванием `.html` и ссылкой на Wayback Machine (плюс поддержка старых `.pdf`-снимков).

### Трекер релизов GitHub
- **Отдельный умный фильтр для GitHub репозиториев** со счётчиком отслеживаемых репозиториев и непрочитанных релизов.
- **«Лента релизов»**. Аналог ленты на главной GitHub для сохранённых репозиториев.
- **Краткая информация о проектах**
- Работает через GitHub API (при наличии `GITHUB_TOKEN`) или автоматически через публичные Atom-ленты и HTML-фолбэк, с поддержкой `SCRAPER_PROXY_URL` и фоновой синхронизацией (`GITHUB_SYNC_INTERVAL_MINUTES`).

### Работа с YouTube
- **Отдельный умный фильтр для YouTube роликов**
- **Просмотр видео во всплывающем окне** с основной информацией о видео, поддержкой глав, таймкодов
- **Скачивание видео** используя yt-dlp. Выбор качества, скачивание субтитров (обычных или автоматически созданных).
- **Плеер для офлайн-видео** с собственным враппером, поддержкой субтитров, картинки в картинке, глав и таймкодов
- **Краткое содержание видео** с помощью подключаемого [ИИ](#подключение-собственных-ии-моделей-опционально)

### Заметки и списки задач (To-Do)
- **Встроенные заметки** с обложками/изображениями, Markdown-разметкой и тегами.
- **Списки задач (To-Do)** — у каждой отдельной задачи настраиваются **прогресс выполнения в процентах** и **приоритет**.

### Telegram-бот
- Встроенный бот настраивается в *Настройки → Инструменты → Telegram-бот* или через `TELEGRAM_BOT_TOKEN` / `TELEGRAM_ALLOWED_USERS` (с одноразовыми 6-значными кодами привязки `/pair`).
- Сохранение ссылок и пересланных постов (с `#тегами`, заметками, метаданными и AI-выжимкой для YouTube), создание заметок обычным текстом или `/note`, команды `/list`, `/fav`, `/collections`, `/tags`, `/stats`, `/search`, inline-поиск (`@бот запрос`).

### Расширение браузера, букмарклет и PWA
- **Собственное расширение браузера** — скачивается готовым ZIP-архивом прямо из *Настройки → Инструменты* (Chrome, Edge, Brave, Vivaldi и Firefox):
  - Извлекает заголовок, описание, обложку (`og:image`), иконку и текст статьи прямо из открытой вкладки (в обход блокировок и Cloudflare).
  - Сохраняет выделенный текст напрямую в **Цитаты**
  - Сохраняет и обновляет **полную офлайн-копию страницы прямо со вкладки**.
- **PWA и системное меню «Поделиться» (Web Share Target)** — для быстрой установки на смартфон. Офлайн-кеш оболочки, ярлык быстрого добавления и приём ссылок/текста из системного меню «Поделиться».
- **Браузерный букмарклет** для быстрого добавления текущей вкладки без установки чего-либо.

### Подключение собственных ИИ-моделей (опционально)
Работает с любым OpenAI-совместимым API: **OpenAI, OpenRouter, DeepSeek, LiteLLM, Ollama, vLLM, LM Studio**.
- **Автозаполнение по запросу** — подбор тегов, подходящей коллекции и краткого описания.
- **Умный поиск по смыслу** прямо в строке поиска.
- **Краткая выжимка (TL;DR)** с кэшированием в SQLite.
- **Авто-описание YouTube-роликов по содержимому**.
- Подключение абсолютно опциональное, а его функционал только вспомогательный. Если не подключить ИИ-модель, весь основной функционал остаётся полностью доступным, а все кнопки с упоминанием ИИ даже не появятся.

### Импорт, экспорт и защита доступа
- **Импорт и экспорт закладок** в форматах **Netscape HTML** (Raindrop.io, Chrome, Firefox, Safari с сохранением дерева папок), **CSV** и полный бэкап **JSON**.
- **Импорт заметок из Google Keep и Markdown/TXT** — архивы Google Takeout (`.zip`), отдельные `.json`/`.html` и `.md`/`.txt` файлы с сохранением чекбоксов, цветов, тегов и вложений.
- **Опциональный мастер-пароль и API-токены** — `APP_PASSWORD` для веб-доступа и персональные API-токены (*Настройки → Доступ*) для расширения браузера и скриптов.

---

## Быстрый старт (Docker)

Все данные (база SQLite, офлайн-копии страниц, скачанные видео YouTube и субтитры, изображения заметок и обложки) хранятся в одном Docker-томе `/data`.

### Вариант 1. Установка готового образа с GitHub (GHCR) — рекомендуется

[![Publish Docker Image to GHCR](https://github.com/dimap/Dropkeep/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/dimap/Dropkeep/actions/workflows/docker-publish.yml)

При публикации каждого нового релиза автоматически собираются мультиархитектурные образы (`linux/amd64` и `linux/arm64` — для x86_64, Apple Silicon и Raspberry Pi).

#### Запуск через `docker compose`

Создайте `docker-compose.yml`:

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
      # Опционально: защита мастер-паролем
      # - APP_PASSWORD=your-strong-password
      # - SESSION_SECRET=your-long-random-hex-secret
      # Опционально: HTTP/HTTPS/SOCKS5 прокси для загрузки сайтов, офлайн-копий и прокси-просмотра
      # - SCRAPER_PROXY_URL=http://192.168.1.1:8080
      # - SCRAPER_PROXY_MODE=fallback
      # Опционально: токен GitHub для увеличения лимитов при отслеживании релизов
      # - GITHUB_TOKEN=ghp_...
      # - GITHUB_SYNC_INTERVAL_MINUTES=360
      # Опционально: Telegram-бот (или настройте в интерфейсе Настройки -> Инструменты)
      # - TELEGRAM_BOT_TOKEN=123456789:ABC...
      # - TELEGRAM_ALLOWED_USERS=123456789
      # Опционально: собственный OpenAI-совместимый ИИ
      # - AI_API_URL=https://openrouter.ai/api/v1
      # - AI_API_KEY=sk-...
      # - AI_MODEL=openai/gpt-4o-mini
      # Опционально: Gotenberg только для скриншотов обложек без og:image
      # - GOTENBERG_URL=http://gotenberg:3000
    volumes:
      - dropkeep_data:/data

  # Необязательный контейнер: только для скриншотов обложек (docker compose --profile screenshots up -d).
  # Использовался в ранних версиях для PDF снимков и сейчас не рекомендуется.
  #gotenberg:
  #  image: gotenberg/gotenberg:8
  #  container_name: dropkeep-gotenberg
  #  profiles: ["screenshots"]
  #  restart: unless-stopped
  #  # Если нужен прокси и для Chromium:
  #  # command: ["gotenberg", "--chromium-proxy-server=http://your-proxy:8080"]

volumes:
  dropkeep_data:
    driver: local
```

Запуск:

```bash
docker compose up -d
```

#### Быстрый запуск одной командой (`docker run`)

```bash
docker run -d \
  --name dropkeep \
  --restart unless-stopped \
  -p 3000:3000 \
  -v dropkeep_data:/data \
  ghcr.io/dimap/dropkeep:latest
```

Приложение будет доступно по адресу `http://localhost:3000`.

#### Обновление и выбор версии

```bash
docker compose pull && docker compose up -d
```

Доступные теги образа:
- `ghcr.io/dimap/dropkeep:latest` — последний стабильный релиз
- `ghcr.io/dimap/dropkeep:1.5.0` — точная версия релиза
- `ghcr.io/dimap/dropkeep:1.5` или `:1` — последняя версия в ветке `1.5.x` / `1.x`
- `ghcr.io/dimap/dropkeep:preview` — тестовый образ из ручной сборки. В preview проверяется новый функционал, но возможны неожиданные баги.

### Вариант 2. Сборка из исходников

```bash
git clone https://github.com/dimap/Dropkeep.git dropkeep
cd dropkeep
cp .env.example .env

# Запуск (x86_64 / ARM64 / Raspberry Pi, без Gotenberg)
docker compose up -d --build

# Если также нужны скриншоты обложек через Gotenberg:
docker compose --profile screenshots up -d --build
```

---

## Переменные окружения

Настраиваются в `.env` или секции `environment` файла `docker-compose.yml`:

| Переменная | По умолчанию | Описание |
| --- | --- | --- |
| `PORT` | `3000` | Порт веб-сервера |
| `DATA_DIR` | `./data` (`/data` в Docker) | Каталог для `dropkeep.db`, `snapshots/`, `covers/` и `videos/` |
| `APP_PASSWORD` | *(пусто)* | Мастер-пароль для входа |
| `SESSION_SECRET` | *(авто)* | Секрет для подписи сессий |
| `SCRAPER_PROXY_URL` | *(пусто)* | HTTP/HTTPS/SOCKS5-прокси для загрузки страниц, офлайн-копий и прокси-просмотра (`http://192.168.1.1:8080` или `socks5h://gluetun:1080`) |
| `SCRAPER_PROXY_MODE` | `fallback` | Режим прокси: `fallback` (только при сбое прямого запроса) или `always` |
| `GITHUB_TOKEN` | *(пусто)* | Опциональный PAT-токен GitHub (повышает лимит до 5000 req/hr; без токена работают Atom-ленты и HTML-фолбэк) |
| `GITHUB_SYNC_INTERVAL_MINUTES` | `360` | Интервал фоновой проверки релизов GitHub в минутах (`0` — отключить) |
| `TELEGRAM_BOT_TOKEN` | *(пусто)* | Токен бота от `@BotFather` (можно также задать в интерфейсе) |
| `TELEGRAM_ALLOWED_USERS` | *(пусто)* | Список числовых Telegram ID пользователей/чатов через запятую |
| `GOTENBERG_URL` | *(пусто)* | Опциональный URL Gotenberg 8 (`http://gotenberg:3000`) для скриншотов обложек без `og:image` |
| `AI_API_URL` | *(пусто)* | Базовый URL OpenAI-совместимого API |
| `AI_API_KEY` | *(пусто)* | API-ключ модели (не обязателен для локальной Ollama) |
| `AI_MODEL` | *(пусто)* | Идентификатор модели (`openai/gpt-4o-mini`, `qwen2.5:7b` и др.) |
| `CORS_ALLOWED_ORIGINS` | *(пусто)* | Дополнительные разрешённые веб-источники через запятую |
| `APP_URL` | `http://localhost:3000` | Публичный URL вашего экземпляра Dropkeep |

---

## Локальная разработка

Требуется **Node.js 22+**.

```bash
npm install
cp .env.example .env
npm run dev
```

Команды:
- `npm run dev` — запуск Express + Vite в режиме разработки на порту `3000`
- `npm run build` — сборка фронтенда в `dist/`
- `npm run lint` — проверка типов TypeScript (`tsc --noEmit`)
- `npm start` — запуск собранного production-сервера

---

## Стек

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons, PDF.js (для совместимости со старыми PDF-снимками)
- **Backend:** Node.js 22, Express, `better-sqlite3` (WAL), `yt-dlp` + FFmpeg (в Docker-образе), Cheerio, `@mozilla/readability`, `linkedom`, `fflate`, `https-proxy-agent`, `socks-proxy-agent`
- **Опционально:** Gotenberg 8 (Chromium) для скриншотов обложек, любой OpenAI-совместимый LLM API, Telegram Bot API

## Политика репозитория

> [!NOTE]
> Обратите внимание! Данный проект изначально создавался под личные нужды, что заметно по некоторому функционалу, который непривычен для стандартных менеджеров закладок (вроде GitHub и заметок), но я подумал, что он всё ещё может быть кому-то интересен. В связи с этим PR не принимаются. Если вам интересен проект и вы хотите сделать что-то на его основе - рекомендую сделать форк.

История изменений: [CHANGELOG.ru.md](CHANGELOG.ru.md) ([English](CHANGELOG.md)).
