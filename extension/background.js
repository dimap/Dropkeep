const STORAGE_KEYS = ['serverUrl', 'apiToken', 'lastCollectionId'];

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
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function flashBadge(text, color) {
  try {
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color });
    setTimeout(() => {
      chrome.action.setBadgeText({ text: '' }).catch(() => {});
    }, 2600);
  } catch {
    // ignore badge errors in restricted contexts
  }
}

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'dropkeep-save-page',
      title: 'Сохранить страницу в Dropkeep',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: 'dropkeep-save-link',
      title: 'Сохранить ссылку в Dropkeep',
      contexts: ['link'],
    });
    chrome.contextMenus.create({
      id: 'dropkeep-save-selection',
      title: 'Сохранить выделенный текст в Dropkeep',
      contexts: ['selection'],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenus();
});

chrome.runtime.onStartup?.addListener(() => {
  setupContextMenus();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const stored = await chrome.storage.local.get(STORAGE_KEYS);
  const serverUrl = normalizeServerUrl(stored.serverUrl);
  const apiToken = typeof stored.apiToken === 'string' ? stored.apiToken.trim() : '';
  const lastCollectionId =
    typeof stored.lastCollectionId === 'string' && stored.lastCollectionId
      ? stored.lastCollectionId
      : null;

  if (!serverUrl) {
    await flashBadge('!', '#DC2626');
    return;
  }

  let targetUrl = '';
  let title = '';
  let excerpt = '';
  let note = '';

  if (info.menuItemId === 'dropkeep-save-link' && info.linkUrl) {
    targetUrl = info.linkUrl;
    title = (info.selectionText || '').trim();
  } else if (info.menuItemId === 'dropkeep-save-selection') {
    targetUrl = info.pageUrl || tab?.url || '';
    title = tab?.title || '';
    const selected = (info.selectionText || '').trim().slice(0, 1000);
    excerpt = selected;
    note = selected;
  } else {
    targetUrl = info.pageUrl || tab?.url || '';
    title = tab?.title || '';
  }

  if (!isHttpUrl(targetUrl)) {
    await flashBadge('!', '#DC2626');
    return;
  }

  const headers = {
    'Content-Type': 'application/json',
  };
  if (apiToken) {
    headers.Authorization = `Bearer ${apiToken}`;
  }

  try {
    const res = await fetch(`${serverUrl}/api/bookmarks`, {
      method: 'POST',
      headers,
      credentials: 'omit',
      body: JSON.stringify({
        url: targetUrl,
        title: title || undefined,
        excerpt: excerpt || undefined,
        note: note || undefined,
        collection_id: lastCollectionId,
      }),
    });

    if (!res.ok) {
      await flashBadge('!', '#DC2626');
      return;
    }

    await flashBadge('✓', '#16A34A');
  } catch {
    await flashBadge('!', '#DC2626');
  }
});
