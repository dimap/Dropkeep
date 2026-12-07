import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import { unzipSync } from 'fflate';
import { saveUploadedCoverImage } from './screenshot.ts';
import type { BookmarkType, CardColor, TodoItem } from './types.ts';

const MAX_ZIP_BYTES = 25 * 1024 * 1024; // 25 MB compressed upload cap
const MAX_ZIP_ENTRIES = 2500;
const MAX_TEXT_ENTRY_BYTES = 2 * 1024 * 1024; // 2 MB per note/json
const MAX_IMAGE_ENTRY_BYTES = 5 * 1024 * 1024; // 5 MB per image attachment
const MAX_TOTAL_UNCOMPRESSED_BYTES = 60 * 1024 * 1024; // 60 MB total uncompressed cap

export interface ParsedNoteImportItem {
  title: string;
  note: string;
  cover: string;
  type: Extract<BookmarkType, 'note' | 'todo'>;
  card_color: CardColor;
  todo_items: TodoItem[];
  is_favorite: boolean;
  tags: string[];
  folderPath: string[];
  created_at?: string;
}

export interface NotesImportResult {
  items: ParsedNoteImportItem[];
  skippedTrashed: number;
  attachmentsSaved: number;
  source: 'google_keep' | 'markdown' | 'mixed';
}

interface GoogleKeepJson {
  color?: string;
  isTrashed?: boolean;
  isPinned?: boolean;
  isArchived?: boolean;
  title?: string;
  textContent?: string;
  textContentHtml?: string;
  listContent?: Array<{ text?: string; isChecked?: boolean }>;
  annotations?: Array<{ title?: string; url?: string; description?: string; source?: string }>;
  labels?: Array<{ name?: string }>;
  attachments?: Array<{ filePath?: string; mimetype?: string }>;
  createdTimestampUsec?: number;
  userEditedTimestampUsec?: number;
}

function mapKeepColor(raw?: string): CardColor {
  switch ((raw || '').toUpperCase()) {
    case 'YELLOW':
    case 'ORANGE':
      return 'amber';
    case 'GREEN':
      return 'sage';
    case 'TEAL':
    case 'BLUE':
    case 'CERULEAN':
      return 'sky';
    case 'PURPLE':
      return 'lavender';
    case 'PINK':
    case 'RED':
      return 'rose';
    case 'BROWN':
      return 'sand';
    case 'GRAY':
      return 'slate';
    default:
      return '';
  }
}

function usecToIso(usec?: number): string | undefined {
  if (typeof usec !== 'number' || !Number.isFinite(usec) || usec <= 0) return undefined;
  const ms = usec > 1e14 ? Math.floor(usec / 1000) : usec > 1e11 ? Math.floor(usec) : Math.floor(usec * 1000);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function stemFromFilename(name: string): string {
  const base = name.split('/').pop() || name;
  return base.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
}

function normalizeTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .slice(0, 40);
}

export function isGoogleKeepNoteJson(obj: unknown): obj is GoogleKeepJson {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const rec = obj as Record<string, unknown>;
  return (
    typeof rec.userEditedTimestampUsec === 'number' ||
    typeof rec.createdTimestampUsec === 'number' ||
    typeof rec.textContent === 'string' ||
    Array.isArray(rec.listContent) ||
    (typeof rec.isTrashed === 'boolean' && typeof rec.isPinned === 'boolean')
  );
}

function inferTitleFromBody(body: string, fallbackName: string): string {
  const firstLine = body
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^#+\s*/, ''))
    .find(Boolean);
  if (firstLine) return firstLine.slice(0, 120);
  return stemFromFilename(fallbackName).slice(0, 120) || 'Заметка';
}

function detectMimeFromBuffer(buf: Uint8Array): string | null {
  if (buf.byteLength < 12) return null;
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  return null;
}

export function parseGoogleKeepNote(
  data: GoogleKeepJson,
  options?: {
    fallbackFilename?: string;
    resolveAttachment?: (filePath: string) => Uint8Array | null;
  }
): { item: ParsedNoteImportItem | null; skippedTrashed: boolean; savedAttachment: boolean } {
  if (data.isTrashed) {
    return { item: null, skippedTrashed: true, savedAttachment: false };
  }

  const rawTitle = typeof data.title === 'string' ? data.title.trim() : '';
  const listItemsRaw = Array.isArray(data.listContent) ? data.listContent : [];
  const todoItems: TodoItem[] = listItemsRaw
    .map((entry): TodoItem | null => {
      const text = typeof entry?.text === 'string' ? entry.text.trim() : '';
      if (!text) return null;
      return {
        id: crypto.randomUUID(),
        text: text.slice(0, 400),
        progress: entry.isChecked ? 100 : 0,
        priority: 'medium',
      };
    })
    .filter((x): x is TodoItem => x !== null);

  const isTodo = todoItems.length > 0;

  let textBody = typeof data.textContent === 'string' ? data.textContent.trim() : '';

  // Append web link annotations if they aren't already in textContent
  if (Array.isArray(data.annotations) && data.annotations.length > 0) {
    const extraLinks: string[] = [];
    for (const ann of data.annotations) {
      const u = typeof ann?.url === 'string' ? ann.url.trim() : '';
      if (!u || (!u.startsWith('http://') && !u.startsWith('https://'))) continue;
      if (textBody.includes(u)) continue;
      const label = typeof ann.title === 'string' && ann.title.trim() ? `${ann.title.trim()} — ${u}` : u;
      extraLinks.push(label);
    }
    if (extraLinks.length > 0) {
      textBody = textBody ? `${textBody}\n\n${extraLinks.join('\n')}` : extraLinks.join('\n');
    }
  }

  // Try to persist first image attachment (if provided from ZIP archive)
  let cover = '';
  let savedAttachment = false;
  if (Array.isArray(data.attachments) && options?.resolveAttachment) {
    for (const att of data.attachments) {
      const fp = typeof att?.filePath === 'string' ? att.filePath.trim() : '';
      if (!fp) continue;
      const bytes = options.resolveAttachment(fp);
      if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_ENTRY_BYTES) continue;
      const mime = detectMimeFromBuffer(bytes);
      if (!mime) continue;
      try {
        const dataUrl = `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
        cover = saveUploadedCoverImage(dataUrl);
        savedAttachment = true;
        break;
      } catch {
        // Ignore invalid image attachment
      }
    }
  }

  // Skip completely empty notes with no text, no list items, no title, and no image
  if (!rawTitle && !textBody && !isTodo && !cover) {
    return { item: null, skippedTrashed: false, savedAttachment };
  }

  const tagsSet = new Set<string>();
  if (Array.isArray(data.labels)) {
    for (const lbl of data.labels) {
      if (typeof lbl?.name === 'string') {
        const clean = normalizeTag(lbl.name);
        if (clean) tagsSet.add(clean);
      }
    }
  }
  if (data.isArchived) {
    tagsSet.add('архив');
  }

  const title =
    rawTitle.slice(0, 240) ||
    (isTodo
      ? todoItems[0]?.text.slice(0, 120) || stemFromFilename(options?.fallbackFilename || '') || 'Список задач'
      : inferTitleFromBody(textBody, options?.fallbackFilename || ''));

  const createdAt =
    usecToIso(data.createdTimestampUsec) || usecToIso(data.userEditedTimestampUsec);

  return {
    item: {
      title,
      note: textBody.slice(0, 10_000),
      cover,
      type: isTodo ? 'todo' : 'note',
      card_color: mapKeepColor(data.color),
      todo_items: todoItems,
      is_favorite: Boolean(data.isPinned),
      tags: Array.from(tagsSet),
      folderPath: ['Google Keep'],
      created_at: createdAt,
    },
    skippedTrashed: false,
    savedAttachment,
  };
}

/**
 * Fallback parser for legacy Google Keep HTML exports (when Takeout ZIP has only .html files without .json).
 */
function parseGoogleKeepHtml(
  html: string,
  fallbackFilename: string
): ParsedNoteImportItem | null {
  const $ = cheerio.load(html);
  const noteRoot = $('.note').first();
  if (!noteRoot.length) return null;
  if (noteRoot.hasClass('trashed')) return null;

  const titleText = noteRoot.find('.title').first().text().trim();
  const listEls = noteRoot.find('ul.list > li.listitem');
  const todoItems: TodoItem[] = [];
  listEls.each((_, el) => {
    const $li = $(el);
    const checked = $li.hasClass('checked') || $li.find('.bullet').text().includes('☑');
    const text = $li.find('.text').text().trim() || $li.text().replace(/^[☐☑]\s*/, '').trim();
    if (text) {
      todoItems.push({
        id: crypto.randomUUID(),
        text: text.slice(0, 400),
        progress: checked ? 100 : 0,
        priority: 'medium',
      });
    }
  });

  const contentEl = noteRoot.find('.content').first().clone();
  contentEl.find('br').replaceWith('\n');
  const textBody = contentEl.text().trim();

  const tags: string[] = [];
  noteRoot.find('.chips .label, .labels .label').each((_, el) => {
    const t = normalizeTag($(el).text());
    if (t && !tags.includes(t)) tags.push(t);
  });
  if (noteRoot.hasClass('archived') && !tags.includes('архив')) {
    tags.push('архив');
  }

  const isTodo = todoItems.length > 0;
  if (!titleText && !textBody && !isTodo) return null;

  const classAttr = (noteRoot.attr('class') || '').toUpperCase();
  let color: CardColor = '';
  for (const name of ['YELLOW', 'ORANGE', 'GREEN', 'TEAL', 'BLUE', 'CERULEAN', 'PURPLE', 'PINK', 'RED', 'BROWN', 'GRAY']) {
    if (classAttr.includes(name)) {
      color = mapKeepColor(name);
      break;
    }
  }

  return {
    title:
      titleText.slice(0, 240) ||
      (isTodo ? todoItems[0].text.slice(0, 120) : inferTitleFromBody(textBody, fallbackFilename)),
    note: isTodo ? '' : textBody.slice(0, 10_000),
    cover: '',
    type: isTodo ? 'todo' : 'note',
    card_color: color,
    todo_items: todoItems,
    is_favorite: noteRoot.hasClass('pinned'),
    tags,
    folderPath: ['Google Keep'],
  };
}

/**
 * Parses a Markdown (.md) or plain text (.txt) note, extracting optional YAML frontmatter
 * (title, tags, date), H1 heading, and Markdown checklists (- [ ] / - [x]).
 */
export function parseMarkdownOrTextNote(
  rawText: string,
  filename: string,
  folderPath: string[] = []
): ParsedNoteImportItem | null {
  let content = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  let frontTitle = '';
  let frontDate: string | undefined;
  const tags = new Set<string>();

  // Parse optional YAML frontmatter
  const fmMatch = /^---\n([\s\S]*?)\n---\n?/.exec(content);
  if (fmMatch) {
    const fmBody = fmMatch[1];
    content = content.slice(fmMatch[0].length);
    let inTagsList = false;

    for (const line of fmBody.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      if (inTagsList && trimmed.startsWith('- ')) {
        const clean = normalizeTag(trimmed.slice(2).replace(/^["']|["']$/g, ''));
        if (clean) tags.add(clean);
        continue;
      }
      inTagsList = false;

      const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(trimmed);
      if (!kv) continue;
      const key = kv[1].toLowerCase();
      const val = kv[2].trim().replace(/^["']|["']$/g, '');

      if (key === 'title' && val) {
        frontTitle = val;
      } else if ((key === 'date' || key === 'created' || key === 'created_at') && val) {
        const d = new Date(val);
        if (!Number.isNaN(d.getTime())) frontDate = d.toISOString();
      } else if (key === 'tags' || key === 'labels') {
        if (!val) {
          inTagsList = true;
        } else {
          const cleaned = val.replace(/^\[|\]$/g, '');
          for (const part of cleaned.split(/[,;]+/)) {
            const t = normalizeTag(part.replace(/^["']|["']$/g, ''));
            if (t) tags.add(t);
          }
        }
      }
    }
  }

  content = content.trim();
  if (!content && !frontTitle) return null;

  // Extract leading # H1 title if no frontmatter title
  let title = frontTitle;
  let body = content;
  if (!title) {
    const h1Match = /^#\s+(.+?)\s*(?:\n|$)/.exec(body);
    if (h1Match) {
      title = h1Match[1].trim();
      body = body.slice(h1Match[0].length).trim();
    } else {
      title = stemFromFilename(filename) || inferTitleFromBody(body, filename);
    }
  }

  // Detect if note is primarily a Markdown checklist (- [ ] / - [x])
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean);
  const checklistRe = /^[-*]\s+\[([ xX])\]\s+(.+)$/;
  const todoItems: TodoItem[] = [];
  let nonChecklistLines = 0;

  for (const line of lines) {
    const m = checklistRe.exec(line);
    if (m) {
      todoItems.push({
        id: crypto.randomUUID(),
        text: m[2].trim().slice(0, 400),
        progress: m[1].toLowerCase() === 'x' ? 100 : 0,
        priority: 'medium',
      });
    } else {
      nonChecklistLines++;
    }
  }

  const isTodo = todoItems.length >= 2 && todoItems.length >= nonChecklistLines;

  return {
    title: title.slice(0, 240) || 'Заметка',
    note: isTodo ? '' : body.slice(0, 10_000),
    cover: '',
    type: isTodo ? 'todo' : 'note',
    card_color: '',
    todo_items: isTodo ? todoItems : [],
    is_favorite: false,
    tags: Array.from(tags),
    folderPath,
    created_at: frontDate,
  };
}

/**
 * Safely parses a ZIP archive of notes (Google Takeout Keep ZIP or Markdown/TXT notes ZIP)
 * with strict ZIP-bomb caps and zero raw-path filesystem writes.
 */
export function parseNotesZipArchive(zipBuffer: Buffer): NotesImportResult {
  if (zipBuffer.byteLength === 0) {
    throw new Error('Архив пуст');
  }
  if (zipBuffer.byteLength > MAX_ZIP_BYTES) {
    throw new Error('Размер архива превышает допустимый лимит (25 МБ)');
  }

  let entryCount = 0;
  let totalUncompressed = 0;

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(zipBuffer.buffer, zipBuffer.byteOffset, zipBuffer.byteLength), {
      filter(file) {
        const name = file.name.replace(/\\/g, '/');
        // Ignore directories & macOS metadata junk
        if (!name || name.endsWith('/') || name.includes('__MACOSX/') || name.split('/').pop()?.startsWith('._')) {
          return false;
        }
        entryCount++;
        if (entryCount > MAX_ZIP_ENTRIES) {
          return false;
        }
        const lower = name.toLowerCase();
        const isText =
          lower.endsWith('.json') ||
          lower.endsWith('.md') ||
          lower.endsWith('.txt') ||
          lower.endsWith('.html') ||
          lower.endsWith('.htm');
        const isImage =
          lower.endsWith('.png') ||
          lower.endsWith('.jpg') ||
          lower.endsWith('.jpeg') ||
          lower.endsWith('.webp') ||
          lower.endsWith('.gif');

        if (!isText && !isImage) return false;

        const maxAllowed = isImage ? MAX_IMAGE_ENTRY_BYTES : MAX_TEXT_ENTRY_BYTES;
        if (file.originalSize > maxAllowed) return false;
        if (totalUncompressed + file.originalSize > MAX_TOTAL_UNCOMPRESSED_BYTES) return false;

        totalUncompressed += file.originalSize;
        return true;
      },
    });
  } catch {
    throw new Error('Не удалось распаковать ZIP-архив. Убедитесь, что файл не повреждён.');
  }

  const normalizedMap = new Map<string, Uint8Array>();
  const byBasename = new Map<string, Uint8Array>();

  for (const [rawName, data] of Object.entries(entries)) {
    const clean = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    normalizedMap.set(clean, data);
    const base = clean.split('/').pop()?.toLowerCase();
    if (base && !byBasename.has(base)) {
      byBasename.set(base, data);
    }
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const items: ParsedNoteImportItem[] = [];
  let skippedTrashed = 0;
  let attachmentsSaved = 0;
  let keepJsonCount = 0;
  let markdownCount = 0;

  // 1. Parse Google Keep JSON files first
  for (const [entryPath, data] of normalizedMap.entries()) {
    if (!entryPath.toLowerCase().endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(decoder.decode(data)) as unknown;
      if (!isGoogleKeepNoteJson(parsed)) continue;

      const dirPrefix = entryPath.includes('/')
        ? entryPath.slice(0, entryPath.lastIndexOf('/') + 1)
        : '';

      const res = parseGoogleKeepNote(parsed, {
        fallbackFilename: entryPath,
        resolveAttachment: (relPath) => {
          const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
          const exact = normalizedMap.get(`${dirPrefix}${cleanRel}`) || normalizedMap.get(cleanRel);
          if (exact) return exact;
          const base = cleanRel.split('/').pop()?.toLowerCase() || '';
          return base ? byBasename.get(base) || null : null;
        },
      });

      if (res.skippedTrashed) {
        skippedTrashed++;
      } else if (res.item) {
        items.push(res.item);
        keepJsonCount++;
        if (res.savedAttachment) attachmentsSaved++;
      }
    } catch {
      // Skip non-Keep or malformed JSON files in archive
    }
  }

  // 2. Fallback: if archive has no Keep JSON files, check for legacy Keep HTML files
  if (keepJsonCount === 0) {
    for (const [entryPath, data] of normalizedMap.entries()) {
      const lower = entryPath.toLowerCase();
      if (!lower.endsWith('.html') && !lower.endsWith('.htm')) continue;
      if (lower.endsWith('archive_browser.html') || lower.endsWith('index.html')) continue;
      const parsed = parseGoogleKeepHtml(decoder.decode(data), entryPath);
      if (parsed) {
        items.push(parsed);
        keepJsonCount++;
      }
    }
  }

  // 3. Parse Markdown (.md) and plain text (.txt) notes inside the ZIP
  for (const [entryPath, data] of normalizedMap.entries()) {
    const lower = entryPath.toLowerCase();
    if (!lower.endsWith('.md') && !lower.endsWith('.txt')) continue;
    // Skip Takeout readme/archive summary text files
    const base = lower.split('/').pop() || '';
    if (base === 'archive_browser.txt' || base === 'labels.txt') continue;

    const parts = entryPath.split('/').filter(Boolean);
    const fileName = parts.pop() || entryPath;
    // Drop top-level "Takeout" wrapper if present
    const folderPath = parts.filter((seg) => seg.toLowerCase() !== 'takeout').slice(0, 4);

    const parsed = parseMarkdownOrTextNote(
      decoder.decode(data),
      fileName,
      folderPath.length > 0 ? folderPath : ['Импорт заметок']
    );
    if (parsed) {
      items.push(parsed);
      markdownCount++;
    }
  }

  const source: NotesImportResult['source'] =
    keepJsonCount > 0 && markdownCount > 0
      ? 'mixed'
      : keepJsonCount > 0
        ? 'google_keep'
        : 'markdown';

  return { items, skippedTrashed, attachmentsSaved, source };
}
