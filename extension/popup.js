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
};

const els = {
  openAppBtn: document.getElementById('openAppBtn'),
  toggleSettingsBtn: document.getElementById('toggleSettingsBtn'),

  saveView: document.getElementById('saveView'),
  duplicateBanner: document.getElementById('duplicateBanner'),
  openExistingBtn: document.getElementById('openExistingBtn'),
  saveError: document.getElementById('saveError'),
  saveForm: document.getElementById('saveForm'),
  faviconImg: document.getElementById('faviconImg'),
  urlInput: document.getElementById('urlInput'),
  titleInput: document.getElementById('titleInput'),
  excerptInput: document.getElementById('excerptInput'),
  aiSuggestBtn: document.getElementById('aiSuggestBtn'),
  collectionSelect: document.getElementById('collectionSelect'),
  favoriteBtn: document.getElementById('favoriteBtn'),
  tagsInput: document.getElementById('tagsInput'),
  suggestedTags: document.getElementById('suggestedTags'),
  saveSubmitBtn: document.getElementById('saveSubmitBtn'),

  successView: document.getElementById('successView'),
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
    const tagName = typeof item === 'string' ? item : item.name;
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

  if (tab.url && isHttpUrl(tab.url)) {
    els.urlInput.value = tab.url;
  }
  if (tab.title) {
    els.titleInput.value = tab.title;
  }
  if (tab.favIconUrl && isHttpUrl(tab.favIconUrl)) {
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
          let selection = '';
          try {
            selection = (window.getSelection ? window.getSelection().toString() : '').trim();
          } catch {
            selection = '';
          }
          const meta = document.querySelector(
            'meta[name="description"], meta[property="og:description"], meta[name="twitter:description"]'
          );
          const description = meta && meta.getAttribute('content') ? meta.getAttribute('content').trim() : '';
          return {
            selection: selection.slice(0, 600),
            description: description.slice(0, 500),
          };
        },
      });
      const payload = results && results[0] && results[0].result;
      if (payload && !els.excerptInput.value.trim()) {
        els.excerptInput.value = payload.selection || payload.description || '';
      }
    } catch {
      // Restricted pages (chrome://, Chrome Web Store, etc.) disallow script injection
    }
  }
}

async function checkDuplicateUrl(url) {
  els.duplicateBanner.hidden = true;
  if (!isHttpUrl(url)) return;
  try {
    const parsed = new URL(url);
    const query = `${parsed.hostname}${parsed.pathname}`.slice(0, 120);
    const items = await apiRequest(
      `/api/bookmarks?scope=all&search=${encodeURIComponent(query)}&sort=newest`
    );
    if (!Array.isArray(items)) return;
    const normalizedTarget = normalizeUrlForCompare(url);
    const match = items.find((item) => item && item.url && normalizeUrlForCompare(item.url) === normalizedTarget);
    if (match) {
      els.duplicateBanner.hidden = false;
    }
  } catch {
    // non-fatal duplicate check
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

  try {
    const created = await apiRequest('/api/bookmarks', {
      method: 'POST',
      body: JSON.stringify({
        url,
        title: title || undefined,
        excerpt: excerpt || undefined,
        collection_id: collectionId,
        is_favorite: state.isFavorite,
        tags,
        user_edited_excerpt: Boolean(excerpt),
      }),
    });

    state.lastCollectionId = collectionId || '';
    await chrome.storage.local.set({ lastCollectionId: state.lastCollectionId });

    const collectionTitle =
      state.collections.find((c) => c.id === collectionId)?.title || 'Без сортировки';
    els.successSummary.textContent = `${created.title || url} · ${collectionTitle}`;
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
  els.successCloseBtn.addEventListener('click', () => window.close());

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
