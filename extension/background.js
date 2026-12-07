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

function normalizeUrlForCompare(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.protocol}//${u.host.toLowerCase()}${pathname}${u.search}`;
  } catch {
    return String(raw || '').trim();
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

async function extractTabMetadata(tabId) {
  if (!tabId || !chrome.scripting?.executeScript) return null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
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

        // Extract clean readable text from the live DOM (bypasses server-side blocks)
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
          description,
          cover,
          favicon,
          type,
          reader_content: readerContent,
        };
      },
    });
    return (results && results[0] && results[0].result) || null;
  } catch {
    return null;
  }
}

async function findExistingBookmark(serverUrl, headers, targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    const query = `${parsed.hostname}${parsed.pathname}`.slice(0, 120);
    const res = await fetch(
      `${serverUrl}/api/bookmarks?scope=all&search=${encodeURIComponent(query)}&sort=newest`,
      { headers, credentials: 'omit' }
    );
    if (!res.ok) return null;
    const items = await res.json();
    if (!Array.isArray(items)) return null;
    const normalizedTarget = normalizeUrlForCompare(targetUrl);
    return (
      items.find(
        (item) => item && item.url && normalizeUrlForCompare(item.url) === normalizedTarget
      ) || null
    );
  } catch {
    return null;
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
      title: 'Сохранить цитату в Dropkeep',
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

  const headers = {
    'Content-Type': 'application/json',
  };
  if (apiToken) {
    headers.Authorization = `Bearer ${apiToken}`;
  }

  let targetUrl = '';
  let title = '';
  let excerpt = '';
  let cover = '';
  let favicon = '';
  let type = undefined;
  let readerContent = '';
  let highlightText = '';

  if (info.menuItemId === 'dropkeep-save-link' && info.linkUrl) {
    targetUrl = info.linkUrl;
    title = (info.selectionText || '').trim();
  } else {
    targetUrl = info.pageUrl || tab?.url || '';
    title = tab?.title || '';
    if (tab?.favIconUrl && isHttpUrl(tab.favIconUrl)) {
      favicon = tab.favIconUrl;
    }

    const domMeta = tab?.id ? await extractTabMetadata(tab.id) : null;
    if (domMeta) {
      if (domMeta.title) title = domMeta.title;
      if (domMeta.description) excerpt = domMeta.description;
      if (domMeta.cover && isHttpUrl(domMeta.cover)) cover = domMeta.cover;
      if (domMeta.favicon && isHttpUrl(domMeta.favicon)) favicon = domMeta.favicon;
      if (domMeta.type) type = domMeta.type;
      if (domMeta.reader_content) readerContent = domMeta.reader_content;
    }

    if (info.menuItemId === 'dropkeep-save-selection') {
      highlightText = (info.selectionText || '').trim().slice(0, 2000);
    }
  }

  if (!isHttpUrl(targetUrl)) {
    await flashBadge('!', '#DC2626');
    return;
  }

  try {
    // When saving a highlighted quote, append directly to an existing bookmark for this page if one exists
    if (highlightText) {
      const existing = await findExistingBookmark(serverUrl, headers, targetUrl);
      if (existing && existing.id) {
        const hlRes = await fetch(
          `${serverUrl}/api/bookmarks/${encodeURIComponent(existing.id)}/highlights`,
          {
            method: 'POST',
            headers,
            credentials: 'omit',
            body: JSON.stringify({
              text: highlightText,
              color: 'yellow',
            }),
          }
        );
        if (hlRes.ok) {
          await flashBadge('✓', '#16A34A');
          return;
        }
      }
    }

    const res = await fetch(`${serverUrl}/api/bookmarks`, {
      method: 'POST',
      headers,
      credentials: 'omit',
      body: JSON.stringify({
        url: targetUrl,
        title: title || undefined,
        excerpt: excerpt || undefined,
        cover: cover || undefined,
        favicon: favicon || undefined,
        type,
        reader_content: readerContent || undefined,
        collection_id: lastCollectionId,
        highlights: highlightText ? [{ text: highlightText, color: 'yellow' }] : undefined,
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
