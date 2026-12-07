<div align="center">

<img alt="Dropkeep" src="public/logo.svg" width="108" height="108" />

<h1>Dropkeep</h1>

<p>
  <strong>Self-hosted визуальный менеджер закладок, заметок и списков задач в стиле Raindrop.io</strong><br />
  Вложенные коллекции, умные фильтры, заметки с картинками, To-Do листы с прогрессом и приоритетами, полные офлайн-копии веб-страниц, расширение для браузера, импорт из Google Keep, локальная база SQLite и подключение собственных ИИ-моделей.
</p>


<p>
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
- **Вложенные коллекции**
- **Умные фильтры** по типу контента (статьи, видео, изображения, ссылки, документы, заметки, списки задач), избранному, цитатам, офлайн-копиям, записям без тегов и дубликатам.
- **Расширенный поиск** — поиск по заголовкам, описаниям, заметкам, пунктам задач, цитатам, тегам, доменам и сохранённому тексту страниц.
- **Массовые действия** — массовое обновление превью, переименование, удаление, перенос и тегирование.

### Заметки и списки задач (To-Do)
- **Встроенные заметки** с выбором цвета карточки, обложками/изображениями и тегами.
- **Списки задач (To-Do)** — у каждой отдельной задачи настраиваются **прогресс выполнения в процентах** и **приоритет**.

### Расширение браузера, быстрое добавление и букмарклет
- **Собственное расширение браузера (v1.2.0)** — скачивается готовым ZIP-архивом прямо из *Настройки → Инструменты* (подходит для Chrome, Edge, Brave, Vivaldi и Firefox):
  - Извлекает заголовок, описание, обложку (`og:image`), иконку и текст статьи прямо из открытой вкладки (в обход серверных блокировок и Cloudflare).
  - Сохраняет выделенный текст на странице напрямую в **Цитаты** (с выбором цвета маркера и возможностью добавить цитату к уже существующей закладке без дубликатов).
  - Умеет сохранять и обновлять **полную офлайн-копию страницы прямо со вкладки** (включая активные CSS-стили, загруженные изображения и `<canvas>`-графику — идеально для сайтов с авторизацией и SPA).
- **Автовставка URL из буфера обмена** при открытии окна добавления ссылки (плюс кнопка вставки в один клик).
- **Браузерный букмарклет** (*Настройки → Инструменты*) — перетащите кнопку на панель закладок, скопируйте JS-код (удобно для телефона) или скачайте `.html` для импорта.
- **Пакетное добавление** — вставка сразу списка URL.

### Офлайн-копии страниц, цитаты и обложки
- **Полные автономные HTML-копии страниц (в стиле SingleFile / Wayback Machine)** — сохраняется исходная веб-страница с оригинальной вёрсткой, таблицами стилей CSS, изображениями, SVG-графикой и веб-шрифтами внутри одного `.html`-файла, с очисткой от скриптов, cookie-баннеров и рекламных блоков. **Контейнер Gotenberg больше не требуется.**
- **Встроенный просмотрщик** — отображает сохранённую веб-страницу на десктопной ширине в изолированном окне с переключателем ПК / мобильный вид, скачиванием `.html` и быстрой ссылкой на историю страницы в Wayback Machine. Ранее сохранённые PDF-снимки также продолжают открываться.
- **Прокси для сборщика (`SCRAPER_PROXY_URL`)** — опциональная поддержка HTTP/HTTPS/SOCKS5-прокси для обхода сетевых блокировок (режим `fallback` по умолчанию подключает прокси только при таймауте/блокировке, либо `always`).
- **Скриншоты обложек (опционально)** — если подключён Gotenberg (`GOTENBERG_URL`) и у страницы нет обложки, автоматически сохраняется лёгкий скриншот.
- **Режим чтения и выделения** — встроенный офлайн-текст статьи, цветные цитаты и личные заметки.

### Подключение собственных ИИ-моделей (опционально)
Работает с любым OpenAI-совместимым API: **OpenAI, OpenRouter, DeepSeek, LiteLLM, Ollama, vLLM, LM Studio**.
- **Автозаполнение по запросу** — подбор 2–3 тегов (в первую очередь из уже существующих), выбор подходящей коллекции и составление краткого описания для закладок, заметок и списков задач.
- **Умный поиск по смыслу** — встроен прямо в основную строку поиска.
- **Краткая выжимка (TL;DR)** — 3–5 ключевых тезисов по странице или YouTube-ролику с кэшированием в SQLite.
- **Авто-описание YouTube-роликов по содержимому** — при сохранении ссылки на YouTube (вручную, списком, через расширение или букмарклет) Dropkeep извлекает субтитры, главы, канал и полное описание видео, а ИИ автоматически собирает краткое описание на русском прямо по сути ролика (опцию можно включать/выключать в окне добавления). Извлечённый текст видео также используется в поиске, TL;DR и офлайн-копиях.
- Если переменные ИИ не заданы, все кнопки ИИ автоматически скрываются и не перегружают интерфейс.

### Импорт, экспорт и защита доступа
- **Импорт и экспорт закладок** в форматах **Netscape HTML** (совместим с Raindrop.io, Chrome, Firefox, Safari с сохранением дерева папок), **CSV** и полный бэкап **JSON**.
- **Импорт заметок из Google Keep и Markdown/TXT** — поддерживаются архивы Google Takeout (`.zip`), отдельные `.json`/`.html` из Keep, а также `.md`/`.txt` файлы с сохранением списков дел (чекбоксов), цветов карточек, закреплённых заметок, тегов и прикреплённых изображений (заметки из корзины пропускаются).
- **Опциональный мастер-пароль и API-токены** — можно оставить открытым для домашней сети / Tailscale или включить защиту через интерфейс либо переменную `APP_PASSWORD`. Для браузерного расширения и внешних клиентов поддерживаются персональные API-токены (*Настройки → Доступ*).

---

## Быстрый старт (Docker)

Все данные (база SQLite, офлайн-копии страниц, загруженные изображения заметок и обложки) хранятся в одном Docker-томе `/data`.

### Вариант 1. Установка готового образа с GitHub (GHCR) — рекомендуется

[![Publish Docker Image to GHCR](https://github.com/dimap/Dropkeep/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/dimap/Dropkeep/actions/workflows/docker-publish.yml)

При публикации каждого нового релиза в GitHub Actions автоматически собираются и публикуются мультиархитектурные образы (`linux/amd64` и `linux/arm64` — подходит для x86_64-серверов, Apple Silicon и Raspberry Pi).

#### Запуск через `docker compose`

Создайте файл `docker-compose.yml`:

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
      # Опционально: HTTP/HTTPS/SOCKS5 прокси для загрузки сайтов и офлайн-копий
      # - SCRAPER_PROXY_URL=http://192.168.1.1:8080
      # - SCRAPER_PROXY_MODE=fallback
      # Опционально: собственный OpenAI-совместимый ИИ (умный поиск, TL;DR, теги, описание YouTube)
      # - AI_API_URL=https://openrouter.ai/api/v1
      # - AI_API_KEY=sk-...
      # - AI_MODEL=openai/gpt-4o-mini
      # Опционально: Gotenberg нужен только для скриншотов обложек сайтов без og:image
      # (полные офлайн-копии страниц работают встроенно без Gotenberg)
      # - GOTENBERG_URL=http://gotenberg:3000
    volumes:
      - dropkeep_data:/data

  # Необязательный контейнер: только для скриншотов обложек (запуск: docker compose --profile screenshots up -d)
  gotenberg:
    image: gotenberg/gotenberg:8
    container_name: dropkeep-gotenberg
    profiles: ["screenshots"]
    restart: unless-stopped
    # Если нужен прокси и для Chromium:
    # command: ["gotenberg", "--chromium-proxy-server=http://your-proxy:8080"]

volumes:
  dropkeep_data:
    driver: local
```

Запустите контейнер:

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
# Обновление до последнего релиза
docker compose pull && docker compose up -d
```

Можно зафиксировать конкретный релиз по тегу версии, например:
- `ghcr.io/dimap/dropkeep:latest` — последний стабильный релиз
- `ghcr.io/dimap/dropkeep:1.2.0` — точная версия релиза
- `ghcr.io/dimap/dropkeep:1.2` или `:1` — последняя версия в ветке `1.2.x` / `1.x`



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
| `DATA_DIR` | `./data` (`/data` в Docker) | Каталог для `dropkeep.db`, `snapshots/` и `covers/` |
| `APP_PASSWORD` | *(пусто)* | Мастер-пароль для входа. Если не задан — можно оставить без пароля или установить в интерфейсе |
| `SESSION_SECRET` | *(авто)* | Секрет для подписи сессий (при отсутствии генерируется в памяти) |
| `SCRAPER_PROXY_URL` | *(пусто)* | HTTP/HTTPS/SOCKS5-прокси для серверной загрузки страниц, метаданных и офлайн-копий (например `http://192.168.1.1:8080` или `socks5h://gluetun:1080`) |
| `SCRAPER_PROXY_MODE` | `fallback` | Режим работы прокси: `fallback` (только при ошибке/блокировке прямого запроса) или `always` (всегда через прокси) |
| `GOTENBERG_URL` | *(пусто)* | Опциональный URL контейнера Gotenberg 8 (`http://gotenberg:3000`) только для скриншотов обложек сайтов без `og:image` |
| `AI_API_URL` | *(пусто)* | Базовый URL OpenAI-совместимого API (например `https://openrouter.ai/api/v1` или `http://host.docker.internal:11434/v1`) |
| `AI_API_KEY` | *(пусто)* | API-ключ модели (не обязателен для локальной Ollama) |
| `AI_MODEL` | *(пусто)* | Идентификатор модели (например `openai/gpt-4o-mini` или `qwen2.5:7b`) |
| `CORS_ALLOWED_ORIGINS` | *(пусто)* | Дополнительные разрешённые веб-источники через запятую (расширение браузера работает из коробки через API-токен) |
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
- **Backend:** Node.js 22, Express, `better-sqlite3` (WAL), Cheerio, `@mozilla/readability`, `linkedom`, `fflate`, `https-proxy-agent`, `socks-proxy-agent`
- **Опционально:** Gotenberg 8 (Chromium) только для скриншотов обложек, любой OpenAI-совместимый LLM API
