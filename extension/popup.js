const STORAGE_KEYS = ['serverUrl', 'apiToken', 'lastCollectionId'];

const state = {
  serverUrl: '',
  apiToken: '',
  lastCollectionId: '',
  collections: [],
  tags: [],
  aiConfigured: false,
  isFavorite: false,
  isSaving: false,
  aiLoading: false,
  currentView: 'save',
  activeTabId: null,
  capturedCover: '',
  capturedFavicon: '',
  capturedType: '',
  capturedReaderContent: '',
  highlightColor: 'yellow',
  existingBookmark: null,
};

const els = {
  openAppBtn: document.getElementById('openAppBtn'),
  toggleSettingsBtn: document.getElementById('toggleSettingsBtn'),

  saveView: document.getElementById('saveView'),
  duplicateBanner: document.getElementById('duplicateBanner'),
  appendQuoteBtn: document.getElementById('appendQuoteBtn'),
  updateSnapshotBtn: document.getElementById('updateSnapshotBtn'),
  openExistingBtn: document.getElementById('openExistingBtn'),
  saveError: document.getElementById('saveError'),
  saveForm: document.getElementById('saveForm'),
  coverPreviewRow: document.getElementById('coverPreviewRow'),
  coverPreviewImg: document.getElementById('coverPreviewImg'),
  clearCoverBtn: document.getElementById('clearCoverBtn'),
  faviconImg: document.getElementById('faviconImg'),
  urlInput: document.getElementById('urlInput'),
  titleInput: document.getElementById('titleInput'),
  excerptInput: document.getElementById('excerptInput'),
  toggleHighlightBtn: document.getElementById('toggleHighlightBtn'),
  highlightField: document.getElementById('highlightField'),
  highlightInput: document.getElementById('highlightInput'),
  aiSuggestBtn: document.getElementById('aiSuggestBtn'),
  collectionSelect: document.getElementById('collectionSelect'),
  favoriteBtn: document.getElementById('favoriteBtn'),
  tagsInput: document.getElementById('tagsInput'),
  suggestedTags: document.getElementById('suggestedTags'),
  saveOfflineCheckbox: document.getElementById('saveOfflineCheckbox'),
  saveSubmitBtn: document.getElementById('saveSubmitBtn'),

  successView: document.getElementById('successView'),
  successTitle: document.getElementById('successTitle'),
  successSummary: document.getElementById('successSummary'),
  successOpenBtn: document.getElementById('successOpenBtn'),
  successCloseBtn: document.getElementById('successCloseBtn'),

  settingsView: document.getElementById('settingsView'),
  settingsStatus: document.getElementById('settingsStatus'),
  settingsForm: document.getElementById('settingsForm'),
  serverUrlInput: document.getElementById('serverUrlInput'),
  apiTokenInput: document.getElementById('apiTokenInput'),
  toggleTokenVisBtn: document.getElementById('toggleTokenVisBtn'),
  settingsBackBtn: document.getElementById('settingsBackBtn'),
  settingsSaveBtn: document.getElementById('settingsSaveBtn'),
};

function normalizeServerUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

function isHttpUrl(raw) {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeUrlForCompare(raw) {
  try {
    const u = new URL(raw.trim());
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.protocol}//${u.host.toLowerCase()}${pathname}${u.search}`;
  } catch {
    return raw.trim();
  }
}

function parseTags(raw) {
  return Array.from(
    new Set(
      String(raw || '')
        .split(',')
        .map((t) => t.trim().replace(/^#+/, ''))
        .filter(Boolean)
    )
  );
}

function setNotice(el, text, variant) {
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    el.className = 'notice';
    return;
  }
  el.textContent = text;
  el.className = `notice notice-${variant}`;
  el.hidden = false;
}

function showView(view) {
  state.currentView = view;
  els.saveView.hidden = view !== 'save';
  els.successView.hidden = view !== 'success';
  els.settingsView.hidden = view !== 'settings';
  els.toggleSettingsBtn.classList.toggle('active', view === 'settings');
  els.openAppBtn.hidden = !state.serverUrl;
  els.settingsBackBtn.hidden = !state.serverUrl;
}

function updateCoverPreview(url) {
  if (url && isHttpUrl(url)) {
    state.capturedCover = url;
    els.coverPreviewImg.src = url;
    els.coverPreviewRow.hidden = false;
    els.coverPreviewImg.onerror = () => {
      state.capturedCover = '';
      els.coverPreviewRow.hidden = true;
    };
  } else {
    state.capturedCover = '';
    els.coverPreviewImg.removeAttribute('src');
    els.coverPreviewRow.hidden = true;
  }
}

function syncAppendQuoteButton() {
  const hasExisting = Boolean(state.existingBookmark && state.existingBookmark.id);
  const hasQuote = Boolean(els.highlightInput.value.trim());
  els.appendQuoteBtn.hidden = !(hasExisting && hasQuote);
}

async function apiRequest(path, options = {}, overrideConfig = null) {
  const serverUrl = overrideConfig ? overrideConfig.serverUrl : state.serverUrl;
  const apiToken = overrideConfig ? overrideConfig.apiToken : state.apiToken;
  if (!serverUrl) {
    throw new Error('Не указан адрес сервера Dropkeep');
  }

  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (apiToken) {
    headers.set('Authorization', `Bearer ${apiToken}`);
  }

  let res;
  try {
    res = await fetch(`${serverUrl}${path}`, {
      ...options,
      headers,
      credentials: 'omit',
    });
  } catch {
    throw new Error('Не удалось связаться с сервером. Проверьте адрес и доступность сети.');
  }

  if (!res.ok) {
    let msg = `Ошибка сервера (${res.status})`;
    try {
      const data = await res.json();
      if (data && typeof data.error === 'string' && data.error) {
        msg = data.error;
      }
    } catch {
      // keep fallback error message
    }
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }

  return await res.json();
}

function renderCollectionOptions(collections, selectedId) {
  while (els.collectionSelect.firstChild) {
    els.collectionSelect.removeChild(els.collectionSelect.firstChild);
  }

  const defaultOpt = document.createElement('option');
  defaultOpt.value = '';
  defaultOpt.textContent = 'Без сортировки';
  els.collectionSelect.appendChild(defaultOpt);

  const byParent = new Map();
  for (const col of collections) {
    const key = col.parent_id || '__root__';
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(col);
  }

  const appendBranch = (parentKey, depth) => {
    const children = byParent.get(parentKey) || [];
    for (const col of children) {
      const opt = document.createElement('option');
      opt.value = col.id;
      const prefix = depth > 0 ? `${'— '.repeat(Math.min(depth, 4))}` : '';
      opt.textContent = `${prefix}${col.title}`;
      els.collectionSelect.appendChild(opt);
      appendBranch(col.id, depth + 1);
    }
  };

  appendBranch('__root__', 0);

  if (selectedId && collections.some((c) => c.id === selectedId)) {
    els.collectionSelect.value = selectedId;
  } else {
    els.collectionSelect.value = '';
  }
}

function renderTagSuggestions(tags) {
  while (els.suggestedTags.firstChild) {
    els.suggestedTags.removeChild(els.suggestedTags.firstChild);
  }

  const topTags = tags.slice(0, 8);
  if (topTags.length === 0) {
    els.suggestedTags.hidden = true;
    return;
  }

  for (const item of topTags) {
    const tagName = typeof item === 'string' ? item : item.name || item.tag;
    if (!tagName) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tag-btn';
    btn.textContent = `#${tagName}`;
    btn.addEventListener('click', () => {
      const current = parseTags(els.tagsInput.value);
      if (!current.some((t) => t.toLowerCase() === tagName.toLowerCase())) {
        current.push(tagName);
        els.tagsInput.value = current.join(', ');
      }
      els.tagsInput.focus();
    });
    els.suggestedTags.appendChild(btn);
  }

  els.suggestedTags.hidden = false;
}

async function captureActiveTabContext() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  if (!tab) return;

  state.activeTabId = tab.id ?? null;

  if (tab.url && isHttpUrl(tab.url)) {
    els.urlInput.value = tab.url;
  }
  if (tab.title) {
    els.titleInput.value = tab.title;
  }
  if (tab.favIconUrl && isHttpUrl(tab.favIconUrl)) {
    state.capturedFavicon = tab.favIconUrl;
    els.faviconImg.src = tab.favIconUrl;
    els.faviconImg.hidden = false;
    els.faviconImg.onerror = () => {
      els.faviconImg.hidden = true;
    };
  }

  if (tab.id && tab.url && isHttpUrl(tab.url) && chrome.scripting?.executeScript) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const resolveUrl = (val) => {
            if (!val || typeof val !== 'string') return '';
            const t = val.trim();
            if (!t || t.startsWith('data:') || t.startsWith('javascript:')) return '';
            try {
              const u = new URL(t, location.href);
              return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
            } catch {
              return '';
            }
          };

          const getMeta = (selectors) => {
            for (const sel of selectors) {
              const el = document.querySelector(sel);
              const content = el ? el.getAttribute('content') || el.getAttribute('href') : '';
              if (content && content.trim()) return content.trim();
            }
            return '';
          };

          let selection = '';
          try {
            selection = (window.getSelection ? window.getSelection().toString() : '').trim();
          } catch {
            selection = '';
          }

          const title = (
            getMeta(['meta[property="og:title"]', 'meta[name="twitter:title"]']) ||
            document.title ||
            ''
          )
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 240);

          const description = getMeta([
            'meta[property="og:description"]',
            'meta[name="description"]',
            'meta[name="twitter:description"]',
          ])
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 480);

          const cover = resolveUrl(
            getMeta([
              'meta[property="og:image"]',
              'meta[property="og:image:secure_url"]',
              'meta[name="twitter:image"]',
              'meta[name="twitter:image:src"]',
              'meta[property="og:image:url"]',
              'link[rel="image_src"]',
            ])
          );

          const favicon =
            resolveUrl(
              getMeta([
                'link[rel="icon"]',
                'link[rel="shortcut icon"]',
                'link[rel="apple-touch-icon"]',
              ])
            ) || `${location.origin}/favicon.ico`;

          const ogType = getMeta(['meta[property="og:type"]']).toLowerCase();
          const host = location.hostname.toLowerCase();
          let type = 'link';
          if (
            host.includes('youtube.com') ||
            host === 'youtu.be' ||
            host.includes('vimeo.com') ||
            host.includes('twitch.tv') ||
            host.includes('rutube.ru') ||
            ogType.includes('video')
          ) {
            type = 'video';
          } else if (ogType.includes('article') || document.querySelector('article')) {
            type = 'article';
          }

          let readerContent = '';
          try {
            const root =
              document.querySelector('article') ||
              document.querySelector('main') ||
              document.body;
            if (root) {
              const blocks = [];
              const seen = new Set();
              const nodes = root.querySelectorAll('h1, h2, h3, p, blockquote, li, pre');
              for (const node of nodes) {
                if (blocks.length >= 140) break;
                if (node.closest('nav, footer, header, aside, script, style, noscript')) continue;
                const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
                if (!txt) continue;
                const tag = node.tagName.toLowerCase();
                if (tag === 'p' && txt.length < 20) continue;
                if (tag === 'li' && txt.length < 8) continue;
                if (seen.has(txt)) continue;
                seen.add(txt);
                blocks.push(txt.slice(0, 2000));
              }
              readerContent = blocks.join('\n\n').slice(0, 15000);
            }
          } catch {
            readerContent = '';
          }

          return {
            title,
            selection: selection.slice(0, 2000),
            description,
            cover,
            favicon,
            type,
            reader_content: readerContent,
          };
        },
      });

      const payload = results && results[0] && results[0].result;
      if (payload) {
        if (payload.title && !els.titleInput.value.trim()) {
          els.titleInput.value = payload.title;
        }
        // Keep description strictly for Описание, and place selected text strictly into Цитата (highlights)
        if (payload.description && !els.excerptInput.value.trim()) {
          els.excerptInput.value = payload.description;
        }
        if (payload.selection) {
          els.highlightInput.value = payload.selection;
          els.highlightField.hidden = false;
          els.toggleHighlightBtn.textContent = 'Скрыть цитату';
        }
        if (payload.cover && isHttpUrl(payload.cover)) {
          updateCoverPreview(payload.cover);
        }
        if (payload.favicon && isHttpUrl(payload.favicon)) {
          state.capturedFavicon = payload.favicon;
          if (els.faviconImg.hidden) {
            els.faviconImg.src = payload.favicon;
            els.faviconImg.hidden = false;
          }
        }
        if (payload.type) {
          state.capturedType = payload.type;
        }
        if (payload.reader_content) {
          state.capturedReaderContent = payload.reader_content;
        }
      }
    } catch {
      // Restricted pages (chrome://, Chrome Web Store, etc.) disallow script injection
    }
  }
}

async function captureActiveTabHtml() {
  if (!state.activeTabId || !chrome.scripting?.executeScript) return '';
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: state.activeTabId },
      func: () => {
        try {
          // 1. Snapshot live rendered CSS rules (including CSS-in-JS / adoptedStyleSheets)
          const capturedCssBlocks = [];
          let capturedCssBytes = 0;
          const MAX_CSS_BYTES = 2_000_000;

          const collectSheet = (sheet) => {
            if (!sheet || capturedCssBytes >= MAX_CSS_BYTES) return;
            try {
              const rules = sheet.cssRules;
              if (!rules || !rules.length) return;
              const baseHref = sheet.href || location.href;
              const parts = [];
              for (let i = 0; i < rules.length; i++) {
                parts.push(rules[i].cssText);
              }
              let cssText = parts.join('\n');
              // Resolve relative url(...) against stylesheet's href before moving into <head>
              if (baseHref && cssText.includes('url(')) {
                cssText = cssText.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, _q, raw) => {
                  const val = String(raw || '').trim();
                  if (!val || val.startsWith('data:') || val.startsWith('#') || /^https?:/i.test(val)) {
                    return full;
                  }
                  try {
                    return `url("${new URL(val, baseHref).href}")`;
                  } catch {
                    return full;
                  }
                });
              }
              if (capturedCssBytes + cssText.length <= MAX_CSS_BYTES) {
                capturedCssBytes += cssText.length;
                capturedCssBlocks.push({
                  href: sheet.href || '',
                  media: sheet.media && sheet.media.mediaText ? sheet.media.mediaText : '',
                  cssText,
                });
              }
            } catch {
              // Cross-origin stylesheet without CORS headers: server will fetch its <link rel="stylesheet">
            }
          };

          for (const sheet of Array.from(document.styleSheets || [])) {
            collectSheet(sheet);
          }
          if (Array.isArray(document.adoptedStyleSheets)) {
            for (const sheet of document.adoptedStyleSheets) {
              collectSheet(sheet);
            }
          }

          // 2. Map live <img currentSrc> and <canvas> data URLs before cloning
          const liveImgs = Array.from(document.querySelectorAll('img'));
          const imgSrcList = liveImgs.map((img) => img.currentSrc || img.getAttribute('src') || '');

          const liveCanvases = Array.from(document.querySelectorAll('canvas'));
          const canvasDataList = liveCanvases.map((c) => {
            try {
              if (c.width > 0 && c.height > 0 && c.width * c.height <= 2_500_000) {
                return c.toDataURL('image/png');
              }
            } catch {
              // Tainted cross-origin canvas
            }
            return '';
          });

          // 3. Clone full document and bake live state
          const clone = document.documentElement.cloneNode(true);
          if (!clone || !clone.querySelectorAll) return '';

          const clonedImgs = Array.from(clone.querySelectorAll('img'));
          for (let i = 0; i < clonedImgs.length && i < imgSrcList.length; i++) {
            const liveSrc = imgSrcList[i];
            if (liveSrc) {
              clonedImgs[i].setAttribute('src', liveSrc);
              clonedImgs[i].removeAttribute('srcset');
              clonedImgs[i].removeAttribute('loading');
            }
          }

          const clonedCanvases = Array.from(clone.querySelectorAll('canvas'));
          for (let i = 0; i < clonedCanvases.length && i < canvasDataList.length; i++) {
            const png = canvasDataList[i];
            if (png) {
              const imgEl = document.createElement('img');
              imgEl.setAttribute('src', png);
              if (clonedCanvases[i].className) imgEl.className = clonedCanvases[i].className;
              const styleAttr = clonedCanvases[i].getAttribute('style');
              if (styleAttr) imgEl.setAttribute('style', styleAttr);
              clonedCanvases[i].replaceWith(imgEl);
            }
          }

          // Inject captured same-origin / CSS-in-JS styles into cloned <head> and remove redundant <link>s
          const clonedHead = clone.querySelector('head') || clone.insertBefore(document.createElement('head'), clone.firstChild);
          const capturedHrefs = new Set(capturedCssBlocks.map((b) => b.href).filter(Boolean));
          clone.querySelectorAll('link[rel~="stylesheet"]').forEach((lnk) => {
            try {
              const abs = new URL(lnk.getAttribute('href') || '', location.href).href;
              if (capturedHrefs.has(abs)) {
                lnk.remove();
              }
            } catch {
              // keep
            }
          });
          for (const block of capturedCssBlocks) {
            const st = document.createElement('style');
            st.setAttribute('data-dk-tab-css', '1');
            if (block.media && block.media !== 'all') st.setAttribute('media', block.media);
            st.textContent = block.cssText;
            clonedHead.appendChild(st);
          }

          clone.querySelectorAll('script, noscript, iframe, object, embed').forEach((el) => el.remove());

          return `<!doctype html>\n${clone.outerHTML}`.slice(0, 5_500_000);
        } catch {
          return '';
        }
      },
    });
    return (results && results[0] && typeof results[0].result === 'string' && results[0].result) || '';
  } catch {
    return '';
  }
}

async function checkDuplicateUrl(url) {
  els.duplicateBanner.hidden = true;
  state.existingBookmark = null;
  syncAppendQuoteButton();
  if (!isHttpUrl(url)) return;
  try {
    const parsed = new URL(url);
    const query = `${parsed.hostname}${parsed.pathname}`.slice(0, 120);
    const items = await apiRequest(
      `/api/bookmarks?scope=all&search=${encodeURIComponent(query)}&sort=newest`
    );
    if (!Array.isArray(items)) return;
    const normalizedTarget = normalizeUrlForCompare(url);
    const match = items.find(
      (item) => item && item.url && normalizeUrlForCompare(item.url) === normalizedTarget
    );
    if (match) {
      state.existingBookmark = match;
      els.duplicateBanner.hidden = false;
      syncAppendQuoteButton();
    }
  } catch {
    // non-fatal duplicate check
  }
}

async function handleAppendQuoteToExisting() {
  if (!state.existingBookmark || !state.existingBookmark.id) return;
  const quoteText = els.highlightInput.value.trim();
  if (!quoteText) return;

  els.appendQuoteBtn.disabled = true;
  setNotice(els.saveError, '', 'error');
  try {
    await apiRequest(`/api/bookmarks/${encodeURIComponent(state.existingBookmark.id)}/highlights`, {
      method: 'POST',
      body: JSON.stringify({
        text: quoteText,
        color: state.highlightColor,
      }),
    });
    els.successTitle.textContent = 'Цитата добавлена';
    els.successSummary.textContent = `${state.existingBookmark.title || state.existingBookmark.url}`;
    showView('success');
  } catch (err) {
    setNotice(
      els.saveError,
      err instanceof Error ? err.message : 'Не удалось добавить цитату',
      'error'
    );
  } finally {
    els.appendQuoteBtn.disabled = false;
  }
}

async function handleUpdateExistingSnapshot() {
  if (!state.existingBookmark || !state.existingBookmark.id) return;
  els.updateSnapshotBtn.disabled = true;
  els.updateSnapshotBtn.textContent = 'Сохранение…';
  setNotice(els.saveError, '', 'error');
  try {
    const html = await captureActiveTabHtml();
    await apiRequest(`/api/bookmarks/${encodeURIComponent(state.existingBookmark.id)}/snapshot`, {
      method: 'POST',
      body: JSON.stringify(html ? { html } : {}),
    });
    els.successTitle.textContent = 'Офлайн-копия обновлена';
    els.successSummary.textContent = `${state.existingBookmark.title || state.existingBookmark.url}`;
    showView('success');
  } catch (err) {
    setNotice(
      els.saveError,
      err instanceof Error ? err.message : 'Не удалось сохранить офлайн-копию',
      'error'
    );
  } finally {
    els.updateSnapshotBtn.disabled = false;
    els.updateSnapshotBtn.textContent = 'Копия';
  }
}

async function loadWorkspace() {
  setNotice(els.saveError, '', 'error');
  try {
    const workspace = await apiRequest('/api/workspace');
    state.collections = Array.isArray(workspace.collections) ? workspace.collections : [];
    state.tags = Array.isArray(workspace.tags) ? workspace.tags : [];
    state.aiConfigured = Boolean(workspace.aiConfigured);

    renderCollectionOptions(state.collections, state.lastCollectionId);
    renderTagSuggestions(state.tags);
    els.aiSuggestBtn.hidden = !state.aiConfigured;

    if (els.urlInput.value.trim()) {
      checkDuplicateUrl(els.urlInput.value.trim());
    }
  } catch (err) {
    if (err && err.status === 401) {
      setNotice(
        els.settingsStatus,
        'API-токен недействителен или требуется авторизация. Обновите токен.',
        'error'
      );
      showView('settings');
      return;
    }
    setNotice(els.saveError, err instanceof Error ? err.message : 'Не удалось загрузить данные', 'error');
  }
}

async function handleAiSuggest() {
  if (state.aiLoading) return;
  const url = els.urlInput.value.trim();
  const title = els.titleInput.value.trim();
  const excerpt = els.excerptInput.value.trim();
  const existingTags = parseTags(els.tagsInput.value);
  const hasCollection = Boolean(els.collectionSelect.value);

  const fields = {
    tags: existingTags.length === 0,
    collection: !hasCollection,
    excerpt: !excerpt,
  };

  if (!fields.tags && !fields.collection && !fields.excerpt) {
    fields.tags = true;
  }

  state.aiLoading = true;
  els.aiSuggestBtn.disabled = true;
  els.aiSuggestBtn.textContent = 'ИИ думает…';
  setNotice(els.saveError, '', 'error');

  try {
    const res = await apiRequest('/api/ai/suggest', {
      method: 'POST',
      body: JSON.stringify({
        url: url || undefined,
        title: title || undefined,
        excerpt: excerpt || undefined,
        reader_content: state.capturedReaderContent || undefined,
        fields,
      }),
    });

    if (fields.excerpt && res.excerpt && !els.excerptInput.value.trim()) {
      els.excerptInput.value = res.excerpt;
    }
    if (fields.collection && res.collection_id && !els.collectionSelect.value) {
      if (state.collections.some((c) => c.id === res.collection_id)) {
        els.collectionSelect.value = res.collection_id;
      }
    }
    if (Array.isArray(res.tags) && res.tags.length > 0) {
      const merged = Array.from(new Set([...parseTags(els.tagsInput.value), ...res.tags]));
      els.tagsInput.value = merged.join(', ');
    }
  } catch (err) {
    setNotice(els.saveError, err instanceof Error ? err.message : 'Ошибка ИИ-подбора', 'error');
  } finally {
    state.aiLoading = false;
    els.aiSuggestBtn.disabled = false;
    els.aiSuggestBtn.textContent = 'Заполнить с ИИ';
  }
}

async function handleSaveBookmark(e) {
  e.preventDefault();
  if (state.isSaving) return;

  const url = els.urlInput.value.trim();
  if (!isHttpUrl(url)) {
    setNotice(els.saveError, 'Укажите корректную ссылку, начинающуюся с http:// или https://', 'error');
    return;
  }

  state.isSaving = true;
  els.saveSubmitBtn.disabled = true;
  els.saveSubmitBtn.textContent = 'Сохранение…';
  setNotice(els.saveError, '', 'error');

  const collectionId = els.collectionSelect.value || null;
  const tags = parseTags(els.tagsInput.value);
  const title = els.titleInput.value.trim();
  const excerpt = els.excerptInput.value.trim();
  const highlightText = els.highlightInput.value.trim();
  const wantOfflineCopy = Boolean(els.saveOfflineCheckbox.checked);

  try {
    const created = await apiRequest('/api/bookmarks', {
      method: 'POST',
      body: JSON.stringify({
        url,
        title: title || undefined,
        excerpt: excerpt || undefined,
        cover: state.capturedCover || undefined,
        favicon: state.capturedFavicon || undefined,
        type: state.capturedType || undefined,
        reader_content: state.capturedReaderContent || undefined,
        collection_id: collectionId,
        is_favorite: state.isFavorite,
        tags,
        user_edited_excerpt: Boolean(excerpt),
        highlights: highlightText
          ? [{ text: highlightText, color: state.highlightColor }]
          : undefined,
      }),
    });

    let offlineSaved = false;
    if (wantOfflineCopy && created && created.id) {
      try {
        const html = await captureActiveTabHtml();
        await apiRequest(`/api/bookmarks/${encodeURIComponent(created.id)}/snapshot`, {
          method: 'POST',
          body: JSON.stringify(html ? { html } : {}),
        });
        offlineSaved = true;
      } catch {
        // Non-fatal: bookmark itself is already saved
      }
    }

    state.lastCollectionId = collectionId || '';
    await chrome.storage.local.set({ lastCollectionId: state.lastCollectionId });

    const collectionTitle =
      state.collections.find((c) => c.id === collectionId)?.title || 'Без сортировки';
    const extras = [];
    if (highlightText) extras.push('цитата');
    if (offlineSaved) extras.push('офлайн-копия');
    const extraLabel = extras.length ? ` · + ${extras.join(', ')}` : '';
    els.successTitle.textContent = 'Закладка сохранена';
    els.successSummary.textContent = `${created.title || url} · ${collectionTitle}${extraLabel}`;
    showView('success');
  } catch (err) {
    if (err && err.status === 401) {
      setNotice(els.settingsStatus, 'Сессия или API-токен недействительны. Проверьте токен.', 'error');
      showView('settings');
    } else {
      setNotice(
        els.saveError,
        err instanceof Error ? err.message : 'Не удалось сохранить закладку',
        'error'
      );
    }
  } finally {
    state.isSaving = false;
    els.saveSubmitBtn.disabled = false;
    els.saveSubmitBtn.textContent = 'Сохранить закладку';
  }
}

async function handleSaveSettings(e) {
  e.preventDefault();
  setNotice(els.settingsStatus, '', 'info');

  const normalizedUrl = normalizeServerUrl(els.serverUrlInput.value);
  if (!normalizedUrl) {
    setNotice(
      els.settingsStatus,
      'Укажите корректный адрес сервера (http:// или https://).',
      'error'
    );
    return;
  }

  const token = els.apiTokenInput.value.trim();
  els.settingsSaveBtn.disabled = true;
  els.settingsSaveBtn.textContent = 'Проверка…';

  try {
    const status = await apiRequest('/api/auth/status', {}, { serverUrl: normalizedUrl, apiToken: token });
    if (status.authEnabled && !status.authenticated) {
      setNotice(
        els.settingsStatus,
        'Сервер защищён паролем: укажите действующий API-токен из Настройки → Доступ.',
        'error'
      );
      return;
    }
    if (token && !status.authenticated) {
      setNotice(
        els.settingsStatus,
        'Указанный API-токен недействителен или был отозван.',
        'error'
      );
      return;
    }

    const workspace = await apiRequest('/api/workspace', {}, { serverUrl: normalizedUrl, apiToken: token });

    state.serverUrl = normalizedUrl;
    state.apiToken = token;
    state.collections = Array.isArray(workspace.collections) ? workspace.collections : [];
    state.tags = Array.isArray(workspace.tags) ? workspace.tags : [];
    state.aiConfigured = Boolean(workspace.aiConfigured);

    await chrome.storage.local.set({
      serverUrl: normalizedUrl,
      apiToken: token,
    });

    renderCollectionOptions(state.collections, state.lastCollectionId);
    renderTagSuggestions(state.tags);
    els.aiSuggestBtn.hidden = !state.aiConfigured;
    setNotice(els.settingsStatus, 'Подключение успешно сохранено.', 'success');

    showView('save');
    if (els.urlInput.value.trim()) {
      checkDuplicateUrl(els.urlInput.value.trim());
    }
  } catch (err) {
    setNotice(
      els.settingsStatus,
      err instanceof Error ? err.message : 'Не удалось подключиться к серверу',
      'error'
    );
  } finally {
    els.settingsSaveBtn.disabled = false;
    els.settingsSaveBtn.textContent = 'Проверить и сохранить';
  }
}

function openDropkeepApp() {
  if (!state.serverUrl) return;
  chrome.tabs.create({ url: `${state.serverUrl}/` });
}

function wireEvents() {
  els.openAppBtn.addEventListener('click', openDropkeepApp);
  els.successOpenBtn.addEventListener('click', openDropkeepApp);
  els.openExistingBtn.addEventListener('click', openDropkeepApp);
  els.appendQuoteBtn.addEventListener('click', handleAppendQuoteToExisting);
  els.updateSnapshotBtn.addEventListener('click', handleUpdateExistingSnapshot);
  els.successCloseBtn.addEventListener('click', () => window.close());

  els.clearCoverBtn.addEventListener('click', () => {
    updateCoverPreview('');
  });

  els.toggleHighlightBtn.addEventListener('click', () => {
    const isHidden = els.highlightField.hidden;
    els.highlightField.hidden = !isHidden;
    els.toggleHighlightBtn.textContent = isHidden ? 'Скрыть цитату' : '+ Цитата';
    if (isHidden) {
      els.highlightInput.focus();
    }
  });

  els.highlightInput.addEventListener('input', syncAppendQuoteButton);

  document.querySelectorAll('.color-dot').forEach((btn) => {
    btn.addEventListener('click', () => {
      const color = btn.getAttribute('data-color') || 'yellow';
      state.highlightColor = color;
      document.querySelectorAll('.color-dot').forEach((item) => {
        const isActive = item === btn;
        item.classList.toggle('active', isActive);
        item.setAttribute('aria-pressed', String(isActive));
      });
    });
  });

  els.toggleSettingsBtn.addEventListener('click', () => {
    if (state.currentView === 'settings' && state.serverUrl) {
      showView('save');
    } else {
      els.serverUrlInput.value = state.serverUrl;
      els.apiTokenInput.value = state.apiToken;
      setNotice(els.settingsStatus, '', 'info');
      showView('settings');
    }
  });

  els.settingsBackBtn.addEventListener('click', () => {
    if (state.serverUrl) showView('save');
  });

  els.toggleTokenVisBtn.addEventListener('click', () => {
    const isPassword = els.apiTokenInput.type === 'password';
    els.apiTokenInput.type = isPassword ? 'text' : 'password';
    els.toggleTokenVisBtn.textContent = isPassword ? 'Скрыть' : 'Показать';
  });

  els.favoriteBtn.addEventListener('click', () => {
    state.isFavorite = !state.isFavorite;
    els.favoriteBtn.setAttribute('aria-pressed', String(state.isFavorite));
  });

  els.aiSuggestBtn.addEventListener('click', handleAiSuggest);
  els.saveForm.addEventListener('submit', handleSaveBookmark);
  els.settingsForm.addEventListener('submit', handleSaveSettings);

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && state.currentView === 'save') {
      e.preventDefault();
      els.saveForm.requestSubmit();
    }
  });
}

async function init() {
  wireEvents();

  const stored = await chrome.storage.local.get(STORAGE_KEYS);
  state.serverUrl = normalizeServerUrl(stored.serverUrl || '');
  state.apiToken = typeof stored.apiToken === 'string' ? stored.apiToken.trim() : '';
  state.lastCollectionId = typeof stored.lastCollectionId === 'string' ? stored.lastCollectionId : '';

  els.serverUrlInput.value = state.serverUrl;
  els.apiTokenInput.value = state.apiToken;

  await captureActiveTabContext();

  if (!state.serverUrl) {
    showView('settings');
    els.serverUrlInput.focus();
    return;
  }

  showView('save');
  await loadWorkspace();
}

init();
