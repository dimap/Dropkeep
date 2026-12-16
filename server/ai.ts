import { isGitHubRepoUrl } from './github.ts';
import type { BookmarkRecord } from './types.ts';
import { isYouTubeUrl } from './youtube.ts';

export interface AiStatus {
  configured: boolean;
  endpointHost: string;
  model: string;
  hasApiKey: boolean;
}

export interface SmartSearchAiResult {
  matchedIds: string[];
  reasons: Record<string, string>;
  model: string;
  scannedCount: number;
}

export interface BookmarkSummaryAiResult {
  tldr: string;
  bullets: string[];
  model: string;
}

export interface CollectionOption {
  id: string;
  title: string;
  parent_id: string | null;
}

export interface SuggestTagsInput {
  url: string;
  title: string;
  excerpt: string;
  readerContent: string;
  existingTags: string[];
  lang?: 'ru' | 'en';
}

export interface SuggestTagsResult {
  tags: string[];
  existingMatches: string[];
  newTags: string[];
  model: string;
}

export interface SuggestEnrichmentInput {
  url: string;
  title: string;
  excerpt: string;
  readerContent: string;
  existingTags: string[];
  collections: CollectionOption[];
  fields: {
    tags?: boolean;
    collection?: boolean;
    excerpt?: boolean;
  };
  lang?: 'ru' | 'en';
}

export interface SuggestEnrichmentResult {
  tags: string[];
  existingMatches: string[];
  newTags: string[];
  excerpt: string | null;
  collection_id: string | null;
  collection_title: string | null;
  model: string;
}

function getAiConfig(): { apiUrl: string; apiKey: string; model: string } {
  const apiUrl = (process.env.AI_API_URL || '').trim();
  const apiKey = (process.env.AI_API_KEY || '').trim();
  const model = (process.env.AI_MODEL || '').trim();
  return { apiUrl, apiKey, model };
}

function resolveCompletionsUrl(rawBaseUrl: string): URL {
  const parsed = new URL(rawBaseUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('AI_API_URL должен начинаться с http:// или https://');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath.endsWith('/chat/completions')) {
    parsed.pathname = `${cleanPath}/chat/completions`;
  }
  return parsed;
}

export function getAiStatus(): AiStatus {
  const { apiUrl, apiKey, model } = getAiConfig();
  let endpointHost = '';
  let validUrl = false;
  if (apiUrl) {
    try {
      const parsed = resolveCompletionsUrl(apiUrl);
      endpointHost = parsed.host;
      validUrl = true;
    } catch {
      validUrl = false;
    }
  }
  return {
    configured: validUrl && Boolean(model),
    endpointHost,
    model,
    hasApiKey: Boolean(apiKey),
  };
}

function normalizeTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[.,;:!?()[\]{}"'`]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

function stripThinkingBlocks(rawText: string): string {
  return rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[\s\S]*<\/think>/i, '')
    .trim();
}

function tryParseJsonCandidate(candidate: string): unknown {
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    // Retry after removing trailing commas before } or ]
    try {
      const noTrailingCommas = candidate.replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(noTrailingCommas) as unknown;
    } catch {
      return undefined;
    }
  }
}

function parseJsonValueLoose(rawText: string): unknown {
  const cleaned = stripThinkingBlocks(rawText);
  if (!cleaned) return undefined;

  const unfenced = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const candidates: string[] = [unfenced];

  // Extract fenced JSON blocks if model added surrounding prose
  const fencedMatches = Array.from(cleaned.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi));
  for (let i = fencedMatches.length - 1; i >= 0; i--) {
    const inner = fencedMatches[i][1]?.trim();
    if (inner) candidates.push(inner);
  }

  // Greedy outer object & backwards '{' scan
  const objMatch = unfenced.match(/\{[\s\S]*\}/);
  if (objMatch) candidates.push(objMatch[0]);

  const lastClose = unfenced.lastIndexOf('}');
  if (lastClose !== -1) {
    let searchFrom = lastClose;
    for (let attempt = 0; attempt < 6; attempt++) {
      const openIdx = unfenced.lastIndexOf('{', searchFrom);
      if (openIdx === -1) break;
      candidates.push(unfenced.slice(openIdx, lastClose + 1));
      if (openIdx === 0) break;
      searchFrom = openIdx - 1;
    }
  }

  // Top-level array fallback
  const arrMatch = unfenced.match(/\[[\s\S]*\]/);
  if (arrMatch) candidates.push(arrMatch[0]);

  for (const candidate of candidates) {
    const parsed = tryParseJsonCandidate(candidate);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

export function parseJsonObjectLoose(rawText: string): Record<string, unknown> | null {
  const parsed = parseJsonValueLoose(rawText);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return null;
}

function parseTagsFromModelText(rawText: string): string[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const obj = parseJsonObjectLoose(trimmed);
  if (obj && Array.isArray(obj.tags)) {
    return obj.tags.map((item) => String(item));
  }

  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const arrMatch = unfenced.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    try {
      const parsed = JSON.parse(arrMatch[0]) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item));
      }
    } catch {
      // ignore
    }
  }

  return unfenced
    .split(/[,\n;]+/)
    .map((part) => part.replace(/^[-*\d.)\s]+/, '').trim())
    .filter(Boolean);
}

function buildCollectionPaths(
  collections: CollectionOption[]
): Array<{ id: string; title: string; fullPath: string }> {
  const byId = new Map(collections.map((c) => [c.id, c]));
  return collections.map((col) => {
    const parts: string[] = [col.title];
    let currParent = col.parent_id;
    let depth = 0;
    while (currParent && depth < 12) {
      const p = byId.get(currParent);
      if (!p) break;
      parts.unshift(p.title);
      currParent = p.parent_id;
      depth++;
    }
    return {
      id: col.id,
      title: col.title,
      fullPath: parts.join(' / '),
    };
  });
}

function normalizeCollectionLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/^[-•*]\s+/, '')
    .replace(/^\[?\d+\]?[.):-]?\s+/, '')
    .replace(/^["'«`]+|["'»`.,;]+$/g, '')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripNonWordPrefix(raw: string): string {
  return raw.replace(/^[^\p{L}\p{N}]+/gu, '').trim();
}

function matchCollectionFromModelValue(
  rawChoice: unknown,
  collectionEntries: Array<{ id: string; title: string; fullPath: string }>
): { id: string; title: string } | null {
  if (collectionEntries.length === 0 || rawChoice === null || rawChoice === undefined) {
    return null;
  }

  // 1. Direct numeric index (1-based)
  if (typeof rawChoice === 'number' && Number.isInteger(rawChoice)) {
    const byIdx = collectionEntries[rawChoice - 1];
    if (byIdx) return { id: byIdx.id, title: byIdx.fullPath };
    return null;
  }

  if (typeof rawChoice !== 'string') return null;

  const trimmed = rawChoice.trim();
  if (!trimmed) return null;

  // 2. Numeric string like "2", "[2]", "#2", or "[2] Работа / Инструменты"
  const leadingNum = trimmed.match(/^\[?#?(\d{1,3})\]?(?:[.):-]|\s|$)/);
  if (leadingNum) {
    const idx = Number.parseInt(leadingNum[1], 10);
    if (idx >= 1 && idx <= collectionEntries.length) {
      const byIdx = collectionEntries[idx - 1];
      if (byIdx) return { id: byIdx.id, title: byIdx.fullPath };
    }
  }

  // 3. Exact ID match
  const byId = collectionEntries.find((c) => c.id === trimmed);
  if (byId) return { id: byId.id, title: byId.fullPath };

  const lower = normalizeCollectionLabel(trimmed);
  if (
    !lower ||
    lower === 'null' ||
    lower === 'none' ||
    lower === 'нет' ||
    lower === 'несортированные' ||
    lower === 'unsorted' ||
    lower === 'без коллекции'
  ) {
    return null;
  }

  const lowerNoEmoji = stripNonWordPrefix(lower);

  // 4. Exact normalized fullPath match
  const exactPath = collectionEntries.find(
    (c) => normalizeCollectionLabel(c.fullPath) === lower
  );
  if (exactPath) return { id: exactPath.id, title: exactPath.fullPath };

  // 5. Exact normalized title match (with or without leading emoji)
  const exactTitle = collectionEntries.find((c) => {
    const normTitle = normalizeCollectionLabel(c.title);
    return normTitle === lower || (lowerNoEmoji && stripNonWordPrefix(normTitle) === lowerNoEmoji);
  });
  if (exactTitle) return { id: exactTitle.id, title: exactTitle.fullPath };

  // 6. Leaf segment match if model returned "Parent / Child" or "Parent > Child"
  const leafRaw = lower.split(/[/>→]+/).pop()?.trim() || '';
  const leafNoEmoji = stripNonWordPrefix(leafRaw);
  if (leafRaw) {
    const byLeaf = collectionEntries.find((c) => {
      const normTitle = normalizeCollectionLabel(c.title);
      return (
        normTitle === leafRaw ||
        (leafNoEmoji && stripNonWordPrefix(normTitle) === leafNoEmoji)
      );
    });
    if (byLeaf) return { id: byLeaf.id, title: byLeaf.fullPath };
  }

  // 7. Partial/contains match if unambiguous (handles slight wording/emoji differences)
  if (lowerNoEmoji.length >= 3) {
    const containsMatch = collectionEntries.find((c) => {
      const normTitle = stripNonWordPrefix(normalizeCollectionLabel(c.title));
      const normPath = stripNonWordPrefix(normalizeCollectionLabel(c.fullPath));
      return (
        (normTitle.length >= 3 && (normTitle.includes(lowerNoEmoji) || lowerNoEmoji.includes(normTitle))) ||
        (normPath.length >= 3 && normPath.includes(lowerNoEmoji))
      );
    });
    if (containsMatch) return { id: containsMatch.id, title: containsMatch.fullPath };
  }

  return null;
}

function matchCollectionFromParsedObject(
  parsedObj: Record<string, unknown> | null,
  rawContent: string,
  allowRawFallback: boolean,
  collectionEntries: Array<{ id: string; title: string; fullPath: string }>
): { id: string; title: string } | null {
  if (collectionEntries.length === 0) return null;

  if (parsedObj) {
    const candidates = [
      parsedObj.collection_index,
      parsedObj.collection_idx,
      parsedObj.collection,
      parsedObj.collection_id,
      parsedObj.collectionId,
      parsedObj.category,
      parsedObj.folder,
      parsedObj.index,
    ];
    for (const candidate of candidates) {
      const matched = matchCollectionFromModelValue(candidate, collectionEntries);
      if (matched) return matched;
    }
  }

  if (allowRawFallback) {
    const stripped = stripThinkingBlocks(rawContent)
      .replace(/^```(?:json|text)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    return matchCollectionFromModelValue(stripped, collectionEntries);
  }

  return null;
}

function sanitizeExcerpt(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^["'«]+|["'»]+$/g, '')
    .trim()
    .slice(0, 320);
  return cleaned.length >= 8 ? cleaned : null;
}

function extractMessageText(rawContent: unknown): string {
  if (typeof rawContent === 'string') return rawContent;
  if (Array.isArray(rawContent)) {
    return rawContent
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const obj = part as { text?: unknown; content?: unknown; value?: unknown };
          if (typeof obj.text === 'string') return obj.text;
          if (obj.text && typeof obj.text === 'object' && 'value' in obj.text) {
            return String((obj.text as { value?: unknown }).value || '');
          }
          if (typeof obj.content === 'string') return obj.content;
          if (typeof obj.value === 'string') return obj.value;
        }
        return '';
      })
      .join('');
  }
  if (rawContent && typeof rawContent === 'object' && 'text' in rawContent) {
    return String((rawContent as { text?: unknown }).text || '');
  }
  return '';
}

async function callOpenAiCompatibleChat(
  messages: Array<{ role: 'system' | 'user'; content: string }>,
  maxTokens = 512,
  timeoutMs = 25_000,
  options?: { allowReasoningOnly?: boolean; fallbackToReasoningIfJson?: boolean }
): Promise<{ content: string; model: string }> {
  const { apiUrl, apiKey, model } = getAiConfig();
  if (!apiUrl || !model) {
    throw new Error(
      'ИИ-модель не настроена. Задайте переменные AI_API_URL, AI_API_KEY и AI_MODEL в .env или docker-compose.yml (см. Настройки → ИИ).'
    );
  }

  const endpoint = resolveCompletionsUrl(apiUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const response = await fetch(endpoint.toString(), {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages,
    }),
  });

  const rawBodyText = await response.text();
  let parsedBody: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(rawBodyText) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      parsedBody = parsed as Record<string, unknown>;
    }
  } catch {
    parsedBody = null;
  }

  if (!response.ok) {
    let detail = '';
    const errVal = parsedBody?.error;
    if (typeof errVal === 'string') {
      detail = errVal;
    } else if (errVal && typeof errVal === 'object' && 'message' in errVal) {
      detail = String((errVal as { message?: unknown }).message || '');
    } else if (typeof parsedBody?.message === 'string') {
      detail = parsedBody.message;
    }
    const safeDetail = detail ? `: ${detail.slice(0, 180)}` : '';
    throw new Error(`Ошибка ответа ИИ-сервера (HTTP ${response.status})${safeDetail}`);
  }

  // Some OpenAI-compatible gateways (e.g. OpenRouter) can return HTTP 200 with an error object
  if (parsedBody && parsedBody.error) {
    const errVal = parsedBody.error;
    const errMsg =
      typeof errVal === 'string'
        ? errVal
        : typeof (errVal as { message?: unknown }).message === 'string'
          ? String((errVal as { message?: unknown }).message)
          : '';
    throw new Error(`Ошибка ИИ-сервера${errMsg ? `: ${errMsg.slice(0, 180)}` : ''}`);
  }

  const data = (parsedBody || {}) as {
    id?: unknown;
    model?: unknown;
    output_text?: unknown;
    response?: unknown;
    message?: { content?: unknown };
    choices?: Array<{
      text?: unknown;
      finish_reason?: string | null;
      message?: {
        content?: unknown;
        reasoning_content?: unknown;
        reasoning?: unknown;
        refusal?: unknown;
      };
    }>;
  };

  const choice = Array.isArray(data.choices) ? data.choices[0] : undefined;
  const content = (
    extractMessageText(choice?.message?.content) ||
    extractMessageText(choice?.text) ||
    extractMessageText(data.message?.content) ||
    extractMessageText(data.output_text) ||
    (typeof data.response === 'string' ? data.response : '')
  ).trim();

  const reasoning = extractMessageText(
    choice?.message?.reasoning_content ??
      choice?.message?.reasoning ??
      choice?.message?.refusal
  ).trim();

  if (!content) {
    if (options?.fallbackToReasoningIfJson && reasoning) {
      const recovered = parseJsonValueLoose(reasoning);
      if (recovered !== undefined) {
        return { content: reasoning, model };
      }
    }
    if (options?.allowReasoningOnly && (reasoning || choice || data.id || data.model)) {
      return { content: reasoning || 'OK', model };
    }
    const keys = parsedBody ? Object.keys(parsedBody).slice(0, 6).join(', ') : 'non-json';
    const choicesCount = Array.isArray(data.choices) ? String(data.choices.length) : 'нет';
    const finishReason = choice?.finish_reason ? `, finish_reason: ${choice.finish_reason}` : '';
    throw new Error(
      `ИИ-модель вернула пустой ответ (choices: ${choicesCount}${finishReason}, поля: ${keys})`
    );
  }

  return { content, model };
}

function finalizeTags(rawList: string[], existingSet: Set<string>): {
  tags: string[];
  existingMatches: string[];
  newTags: string[];
} {
  const uniqueNormalized: string[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    const clean = normalizeTag(item);
    if (!clean || clean.length < 2 || seen.has(clean)) continue;
    seen.add(clean);
    uniqueNormalized.push(clean);
  }

  const matchedExisting = uniqueNormalized.filter((t) => existingSet.has(t));
  const newlyCoined = uniqueNormalized.filter((t) => !existingSet.has(t));
  const finalTags = [...matchedExisting, ...newlyCoined].slice(0, 3);

  return {
    tags: finalTags,
    existingMatches: finalTags.filter((t) => existingSet.has(t)),
    newTags: finalTags.filter((t) => !existingSet.has(t)),
  };
}

export async function suggestBookmarkEnrichment(
  input: SuggestEnrichmentInput
): Promise<SuggestEnrichmentResult> {
  const wantTags = Boolean(input.fields.tags);
  const wantCollection = Boolean(input.fields.collection);
  const wantExcerpt = Boolean(input.fields.excerpt);

  const existingClean = Array.from(
    new Set(input.existingTags.map(normalizeTag).filter(Boolean))
  ).slice(0, 150);
  const existingSet = new Set(existingClean);

  const collectionEntries = buildCollectionPaths(input.collections).slice(0, 80);

  const isVideoTranscript =
    input.readerContent.includes('Расшифровка видео') ||
    input.readerContent.startsWith('YouTube видео');

  const pageSummaryParts: string[] = [];
  if (input.url) pageSummaryParts.push(`URL: ${input.url.slice(0, 400)}`);
  if (input.title) pageSummaryParts.push(`Title: ${input.title.slice(0, 240)}`);
  if (input.excerpt) pageSummaryParts.push(`Current description: ${input.excerpt.slice(0, 600)}`);
  if (input.readerContent) {
    const contentLabel = isVideoTranscript ? 'Video content & transcript' : 'Content excerpt';
    const maxLen = isVideoTranscript ? 5500 : 3200;
    pageSummaryParts.push(`${contentLabel}:\n${input.readerContent.slice(0, maxLen)}`);
  }

  const targetLang = input.lang === 'en' ? 'English' : 'Russian';
  const jsonShapeParts: string[] = [];
  const rules: string[] = [
    'You are an assistant for a personal bookmark, note, and to-do list manager.',
    'Analyze the bookmark, video transcript, note, or to-do list content and respond ONLY with a valid JSON object (no markdown, no extra commentary).',
  ];

  if (wantExcerpt) {
    jsonShapeParts.push(`"excerpt": "1-3 concise sentences in ${targetLang}"`);
    rules.push(
      isVideoTranscript
        ? `For "excerpt": write a clear, informative summary in 2-3 concise sentences in ${targetLang} (max 340 chars) capturing what the video actually covers and its main takeaways based on the transcript and description. Avoid generic filler like "${input.lang === 'en' ? 'In this video the author talks about...' : 'В этом видео автор рассказывает...'}".`
        : `For "excerpt": write a clear, factual summary in 1-2 short sentences in ${targetLang} (max 240 chars) explaining what this item is about. Avoid marketing fluff.`
    );
  }

  if (wantCollection) {
    jsonShapeParts.push('"collection_index": 1');
    jsonShapeParts.push('"collection": "exact existing collection path or null"');
    rules.push(
      'For "collection_index" and "collection": choose the single best-fitting collection from the numbered Existing collections list (return its 1-based integer number in "collection_index" and its exact path in "collection"). Always prefer picking the closest relevant or broader matching folder instead of null; return null ONLY if the Existing collections list is empty or literally no folder is even loosely related. Never invent new collection names.'
    );
  }

  if (wantTags) {
    jsonShapeParts.push('"tags": ["tag1", "tag2"]');
    rules.push(
      'For "tags": return strictly 2 to 3 concise lowercase tags (1-2 short words, hyphen for multi-word, no # symbol). STRICT PRIORITY: reuse matching tags from the Existing user tags list first, and only invent a new tag if no existing tag covers a key topic.'
    );
  }

  rules.push(`Exact JSON response format: {${jsonShapeParts.join(', ')}}`);

  const userLines: string[] = [];
  if (wantCollection) {
    userLines.push(
      collectionEntries.length > 0
        ? `Existing collections (choose the closest matching number):\n${collectionEntries
            .map((c, idx) => `[${idx + 1}] ${c.fullPath}`)
            .join('\n')}`
        : 'Existing collections: (none)'
    );
    userLines.push('');
  }
  if (wantTags) {
    userLines.push(
      existingClean.length > 0
        ? `Existing user tags (prefer these first): ${existingClean.join(', ')}`
        : 'Existing user tags: (none yet)'
    );
    userLines.push('');
  }
  userLines.push('Bookmark to analyze:');
  userLines.push(pageSummaryParts.join('\n'));

  const maxTokens = wantExcerpt ? 900 : 500;
  const { content, model } = await callOpenAiCompatibleChat(
    [
      { role: 'system', content: rules.join('\n') },
      { role: 'user', content: userLines.join('\n') },
    ],
    maxTokens
  );

  const parsedObj = parseJsonObjectLoose(content);

  let tagResult = { tags: [] as string[], existingMatches: [] as string[], newTags: [] as string[] };
  if (wantTags) {
    const rawTags = parsedObj && Array.isArray(parsedObj.tags)
      ? parsedObj.tags.map((item) => String(item))
      : !wantExcerpt && !wantCollection
        ? parseTagsFromModelText(content)
        : [];
    tagResult = finalizeTags(rawTags, existingSet);
  }

  const matchedCol = wantCollection
    ? matchCollectionFromParsedObject(
        parsedObj,
        content,
        !wantExcerpt && !wantTags,
        collectionEntries
      )
    : null;

  const cleanExcerpt =
    wantExcerpt && parsedObj ? sanitizeExcerpt(parsedObj.excerpt) : null;

  return {
    tags: tagResult.tags,
    existingMatches: tagResult.existingMatches,
    newTags: tagResult.newTags,
    excerpt: cleanExcerpt,
    collection_id: matchedCol?.id ?? null,
    collection_title: matchedCol?.title ?? null,
    model,
  };
}

export async function suggestTagsWithAi(input: SuggestTagsInput): Promise<SuggestTagsResult> {
  const res = await suggestBookmarkEnrichment({
    url: input.url,
    title: input.title,
    excerpt: input.excerpt,
    readerContent: input.readerContent,
    existingTags: input.existingTags,
    collections: [],
    fields: { tags: true },
    lang: input.lang,
  });
  return {
    tags: res.tags,
    existingMatches: res.existingMatches,
    newTags: res.newTags,
    model: res.model,
  };
}

export async function testAiConnection(): Promise<{ ok: boolean; model: string; latencyMs: number }> {
  const started = Date.now();
  const { model } = await callOpenAiCompatibleChat(
    [
      {
        role: 'system',
        content: 'You are a helpful assistant. Respond ONLY with a valid JSON object: {"status": "ok"}',
      },
      {
        role: 'user',
        content: 'Confirm connection by replying with {"status": "ok"}.',
      },
    ],
    512,
    25_000,
    { allowReasoningOnly: true }
  );
  return {
    ok: true,
    model,
    latencyMs: Date.now() - started,
  };
}

const SEARCH_STOPWORDS = new Set([
  'все',
  'всех',
  'всё',
  'закладки',
  'закладок',
  'закладку',
  'ссылки',
  'ссылок',
  'ссылка',
  'найди',
  'найти',
  'покажи',
  'показать',
  'выведи',
  'где',
  'про',
  'для',
  'или',
  'как',
  'что',
  'это',
  'кроме',
  'без',
  'исключая',
  'исключить',
  'не',
  'all',
  'bookmark',
  'bookmarks',
  'link',
  'links',
  'find',
  'show',
  'get',
  'about',
  'for',
  'with',
  'the',
  'and',
  'except',
  'excluding',
  'without',
  'minus',
  'not',
]);

interface SmartSearchQueryPlan {
  mode: 'filter' | 'semantic';
  excludeTerms: string[];
  excludeDomains: string[];
  excludeTypes: string[];
  includeTerms: string[];
  includeDomains: string[];
  includeTypes: string[];
  onlyFavorites: boolean;
  onlyUntagged: boolean;
  onlyOffline: boolean;
  semanticQuery: string;
  reason: string;
}

function expandKnownExclusionAlias(
  raw: string,
  excludeTerms: Set<string>,
  excludeDomains: Set<string>,
  excludeTypes: Set<string>
) {
  const clean = raw.toLowerCase().replace(/^[@#]+/, '').trim();
  if (!clean || clean.length < 2) return;
  if (clean === 'github' || clean === 'гитхаб' || clean.includes('github.com')) {
    excludeDomains.add('github.com');
    excludeTerms.add('github');
  } else if (clean === 'youtube' || clean === 'ютуб' || clean.includes('youtube.com') || clean === 'youtu.be') {
    excludeDomains.add('youtube.com');
    excludeDomains.add('youtu.be');
    excludeTerms.add('youtube');
  } else if (clean === 'reddit' || clean === 'реддит') {
    excludeDomains.add('reddit.com');
    excludeDomains.add('redd.it');
    excludeTerms.add('reddit');
  } else if (clean === 'notion' || clean === 'ноушн') {
    excludeDomains.add('notion.so');
    excludeDomains.add('notion.site');
    excludeTerms.add('notion');
  } else if (clean === 'видео' || clean === 'video' || clean === 'videos') {
    excludeTypes.add('video');
  } else if (clean === 'заметки' || clean === 'заметка' || clean === 'notes' || clean === 'note') {
    excludeTypes.add('note');
  } else if (clean === 'задачи' || clean === 'todo' || clean === 'todos') {
    excludeTypes.add('todo');
  } else if (clean === 'статьи' || clean === 'article' || clean === 'articles') {
    excludeTypes.add('article');
  } else if (clean === 'картинки' || clean === 'изображения' || clean === 'images' || clean === 'image') {
    excludeTypes.add('image');
  } else if (clean === 'документы' || clean === 'documents' || clean === 'document') {
    excludeTypes.add('document');
  } else if (clean.includes('.')) {
    excludeDomains.add(clean.replace(/^https?:\/\//, '').split('/')[0]);
  } else {
    excludeTerms.add(clean);
  }
}

export function analyzeSmartSearchQueryFallback(query: string, lang: 'ru' | 'en' = 'ru'): SmartSearchQueryPlan {
  const excludeTerms = new Set<string>();
  const excludeDomains = new Set<string>();
  const excludeTypes = new Set<string>();
  const includeTerms: string[] = [];
  const includeDomains: string[] = [];
  const includeTypes: string[] = [];

  let working = query.trim();
  // Capture exclusion segments like "кроме github и youtube", "без видео", "except github"
  const exclMatch = working.match(
    /(?:^|\s)(?:кроме|за\s+исключением|исключая|без|except(?:\s+for)?|excluding|without|minus)\s+([^,;]+)$/i
  );
  if (exclMatch) {
    const rawExcl = exclMatch[1];
    working = working.slice(0, exclMatch.index).trim();
    const parts = rawExcl
      .split(/(?:\s+(?:и|или|and|or)\s+|[,/]+)/i)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      expandKnownExclusionAlias(part, excludeTerms, excludeDomains, excludeTypes);
    }
  }

  // Also capture inline -token exclusions
  const remainingWords: string[] = [];
  for (const tok of working.split(/\s+/)) {
    if (!tok) continue;
    if (tok.startsWith('-') && tok.length > 1) {
      expandKnownExclusionAlias(tok.slice(1), excludeTerms, excludeDomains, excludeTypes);
    } else {
      remainingWords.push(tok);
    }
  }

  const meaningfulWords = remainingWords
    .map((w) => w.replace(/^[.,;:!?()[\]{}"'`]+|[.,;:!?()[\]{}"'`]+$/g, '').trim())
    .filter((w) => w.length >= 2 && !SEARCH_STOPWORDS.has(w.toLowerCase()));

  const hasExclusions =
    excludeTerms.size > 0 || excludeDomains.size > 0 || excludeTypes.size > 0;
  const isFilterOnly = hasExclusions && meaningfulWords.length === 0;

  return {
    mode: isFilterOnly ? 'filter' : 'semantic',
    excludeTerms: Array.from(excludeTerms),
    excludeDomains: Array.from(excludeDomains),
    excludeTypes: Array.from(excludeTypes),
    includeTerms,
    includeDomains,
    includeTypes,
    onlyFavorites: /\b(избранн\w*|favorite|favorites)\b/i.test(query),
    onlyUntagged: /\b(без\s+тегов|untagged)\b/i.test(query),
    onlyOffline: /\b(офлайн|offline)\b/i.test(query),
    semanticQuery: meaningfulWords.join(' '),
    reason: isFilterOnly
      ? lang === 'en'
        ? 'Matched filter criteria'
        : 'Соответствует условиям фильтра'
      : '',
  };
}

function normalizeStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => String(item || '').trim().toLowerCase())
    .filter((s) => s.length >= 2)
    .slice(0, 12);
}

async function planSmartSearchWithAi(
  query: string,
  lang: 'ru' | 'en'
): Promise<{ plan: SmartSearchQueryPlan; model: string } | null> {
  const hasFilterOrNegationCue =
    /(?:^|\s)(?:кроме|без|исключая|за\s+исключением|все|всех|всё|только|не|except|excluding|without|minus|all|only|not|-\w)/i.test(
      query
    );
  if (!hasFilterOrNegationCue) return null;

  const systemPrompt = [
    'You convert a bookmark search query into structured filter/exclusion constraints plus optional semantic topic.',
    'Respond ONLY with a valid JSON object (no markdown, no commentary):',
    '{"mode":"filter"|"semantic","exclude_domains":[],"exclude_terms":[],"exclude_types":[],"include_domains":[],"include_terms":[],"include_types":[],"only_favorites":false,"only_untagged":false,"only_offline":false,"semantic_query":"","reason":""}',
    'Rules:',
    '- Use "mode": "filter" when the user wants ALL bookmarks matching structural/exclusion rules (e.g. "Все закладки кроме github", "All bookmarks except youtube", "Only favorites without tags", "Everything except notes"). Leave "semantic_query": "" in that case.',
    '- Use "mode": "semantic" when there is a topic/meaning to search for (e.g. "статьи про docker кроме youtube" -> exclude_domains: ["youtube.com", "youtu.be"], exclude_terms: ["youtube"], semantic_query: "docker").',
    '- Allowed types in include_types / exclude_types: link, article, image, video, document, note, todo.',
    '- For domain exclusions like "github" -> exclude_domains: ["github.com"], exclude_terms: ["github"]. For "youtube" -> ["youtube.com", "youtu.be"].',
    lang === 'en'
      ? '- "reason": brief 3-6 word explanation in English.'
      : '- "reason": краткое пояснение 3-6 слов на русском.',
  ].join('\n');

  try {
    const { content, model } = await callOpenAiCompatibleChat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `Query: ${query}` },
      ],
      900,
      20_000,
      { fallbackToReasoningIfJson: true }
    );
    const parsed = parseJsonObjectLoose(content);
    if (!parsed) return null;

    const excludeDomains = new Set<string>(normalizeStringArray(parsed.exclude_domains));
    const excludeTerms = new Set<string>(normalizeStringArray(parsed.exclude_terms));
    const excludeTypes = new Set<string>(normalizeStringArray(parsed.exclude_types));

    // Expand aliases inside excludeTerms (e.g. if LLM returned only exclude_terms: ["github"])
    for (const t of Array.from(excludeTerms)) {
      expandKnownExclusionAlias(t, excludeTerms, excludeDomains, excludeTypes);
    }

    const includeDomains = normalizeStringArray(parsed.include_domains);
    const includeTerms = normalizeStringArray(parsed.include_terms);
    const includeTypes = normalizeStringArray(parsed.include_types);
    const onlyFavorites = Boolean(parsed.only_favorites);
    const onlyUntagged = Boolean(parsed.only_untagged);
    const onlyOffline = Boolean(parsed.only_offline);
    const semanticQuery =
      typeof parsed.semantic_query === 'string' ? parsed.semantic_query.trim() : '';
    const hasRule =
      excludeDomains.size > 0 ||
      excludeTerms.size > 0 ||
      excludeTypes.size > 0 ||
      includeDomains.length > 0 ||
      includeTerms.length > 0 ||
      includeTypes.length > 0 ||
      onlyFavorites ||
      onlyUntagged ||
      onlyOffline;

    const mode: 'filter' | 'semantic' =
      (parsed.mode === 'filter' || (!semanticQuery && hasRule)) ? 'filter' : 'semantic';

    const reason =
      typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim().slice(0, 120)
        : lang === 'en'
          ? 'Matched filter criteria'
          : 'Соответствует условиям запроса';

    return {
      plan: {
        mode,
        excludeTerms: Array.from(excludeTerms),
        excludeDomains: Array.from(excludeDomains),
        excludeTypes: Array.from(excludeTypes),
        includeTerms,
        includeDomains,
        includeTypes,
        onlyFavorites,
        onlyUntagged,
        onlyOffline,
        semanticQuery: semanticQuery || (mode === 'semantic' ? query : ''),
        reason,
      },
      model,
    };
  } catch {
    return null;
  }
}

export function applySmartSearchPlanFilters(
  bookmarks: BookmarkRecord[],
  plan: SmartSearchQueryPlan
): BookmarkRecord[] {
  return bookmarks.filter((bm) => {
    const domain = bm.domain.toLowerCase();
    const url = bm.url.toLowerCase();
    const title = bm.title.toLowerCase();
    const tags = bm.tags.map((t) => t.toLowerCase());
    const metaHaystack = `${title} ${domain} ${url} ${tags.join(' ')} ${bm.excerpt.toLowerCase()} ${bm.note.toLowerCase()}`;

    if (plan.onlyFavorites && !bm.is_favorite) return false;
    if (plan.onlyUntagged && bm.tags.length > 0) return false;
    if (plan.onlyOffline && !(bm.snapshot_size > 0)) return false;

    if (plan.includeTypes.length > 0 && !plan.includeTypes.includes(bm.type)) return false;
    if (plan.excludeTypes.includes(bm.type)) return false;

    if (
      plan.includeDomains.length > 0 &&
      !plan.includeDomains.some((d) => domain.includes(d) || url.includes(d))
    ) {
      return false;
    }

    for (const exDom of plan.excludeDomains) {
      if (exDom === 'github.com' && isGitHubRepoUrl(bm.url)) return false;
      if ((exDom === 'youtube.com' || exDom === 'youtu.be') && isYouTubeUrl(bm.url)) return false;
      if (domain === exDom || domain.endsWith(`.${exDom}`) || domain.includes(exDom) || url.includes(exDom)) {
        return false;
      }
    }

    for (const exTerm of plan.excludeTerms) {
      if (exTerm === 'github' && isGitHubRepoUrl(bm.url)) return false;
      if (exTerm === 'youtube' && isYouTubeUrl(bm.url)) return false;
      if (metaHaystack.includes(exTerm)) return false;
    }

    if (plan.includeTerms.length > 0) {
      const fullHaystack = `${metaHaystack} ${bm.reader_content.slice(0, 1200).toLowerCase()}`;
      if (!plan.includeTerms.some((t) => fullHaystack.includes(t))) return false;
    }

    return true;
  });
}

function shortlistBookmarksForSmartSearch(
  bookmarks: BookmarkRecord[],
  query: string,
  limit = 70
): BookmarkRecord[] {
  if (bookmarks.length <= limit) return bookmarks;

  const rawTokens = query
    .toLowerCase()
    .split(/[\s,.;:!?()[\]{}"'`/\\-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !SEARCH_STOPWORDS.has(t));
  const stems = rawTokens.map((t) => (t.length >= 5 ? t.slice(0, -1) : t));

  const scored = bookmarks.map((bm, idx) => {
    const titleDomainTags = `${bm.title} ${bm.domain} ${bm.tags.join(' ')}`.toLowerCase();
    const secondary = [
      bm.excerpt,
      bm.note,
      bm.todo_items.map((t) => t.text).join(' '),
      bm.highlights.map((h) => `${h.text} ${h.note}`).join(' '),
    ]
      .join(' ')
      .toLowerCase();
    const readerHead = bm.reader_content.slice(0, 1200).toLowerCase();

    let score = 0;
    for (let i = 0; i < rawTokens.length; i++) {
      const tok = rawTokens[i];
      const stem = stems[i];
      if (titleDomainTags.includes(tok)) score += 8;
      else if (secondary.includes(tok)) score += 4;
      else if (readerHead.includes(tok)) score += 1.5;
      else if (stem.length >= 3) {
        if (titleDomainTags.includes(stem)) score += 4;
        else if (secondary.includes(stem)) score += 2;
        else if (readerHead.includes(stem)) score += 0.8;
      }
    }
    if (bm.is_favorite) score += 0.5;
    // Slight recency bias as tie-breaker
    score += Math.max(0, 1 - idx / Math.max(bookmarks.length, 1));
    return { bm, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.bm);
}

function extractSmartSearchMatchesFromContent(
  content: string,
  candidates: BookmarkRecord[]
): { matchedIds: string[]; reasons: Record<string, string>; parsedSuccessfully: boolean } {
  const parsedVal = parseJsonValueLoose(content);
  if (parsedVal === undefined) {
    return { matchedIds: [], reasons: {}, parsedSuccessfully: false };
  }

  let rawMatches: unknown[] = [];
  if (Array.isArray(parsedVal)) {
    rawMatches = parsedVal;
  } else if (parsedVal && typeof parsedVal === 'object') {
    const obj = parsedVal as Record<string, unknown>;
    if (Array.isArray(obj.matches)) rawMatches = obj.matches;
    else if (Array.isArray(obj.results)) rawMatches = obj.results;
    else if (Array.isArray(obj.items)) rawMatches = obj.items;
    else if (Array.isArray(obj.ids)) rawMatches = obj.ids;
    else {
      return { matchedIds: [], reasons: {}, parsedSuccessfully: false };
    }
  } else {
    return { matchedIds: [], reasons: {}, parsedSuccessfully: false };
  }

  const matchedIds: string[] = [];
  const reasons: Record<string, string> = {};
  const seen = new Set<string>();

  for (const item of rawMatches) {
    let idxNum: number | null = null;
    let reasonText = '';

    if (typeof item === 'number' && Number.isInteger(item)) {
      idxNum = item;
    } else if (typeof item === 'string' && /^\d+$/.test(item.trim())) {
      idxNum = Number.parseInt(item.trim(), 10);
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const rawIdx = obj.idx ?? obj.index ?? obj.id;
      if (typeof rawIdx === 'number' && Number.isInteger(rawIdx)) {
        idxNum = rawIdx;
      } else if (typeof rawIdx === 'string' && /^\d+$/.test(rawIdx.trim())) {
        idxNum = Number.parseInt(rawIdx.trim(), 10);
      }
      if (typeof obj.reason === 'string') {
        reasonText = obj.reason.replace(/\s+/g, ' ').trim().slice(0, 120);
      }
    }

    if (idxNum === null || idxNum < 1 || idxNum > candidates.length) continue;
    const bm = candidates[idxNum - 1];
    if (!bm || seen.has(bm.id)) continue;
    seen.add(bm.id);
    matchedIds.push(bm.id);
    if (reasonText) {
      reasons[bm.id] = reasonText;
    }
    if (matchedIds.length >= 25) break;
  }

  return { matchedIds, reasons, parsedSuccessfully: true };
}

export async function smartSearchBookmarksWithAi(input: {
  query: string;
  bookmarks: BookmarkRecord[];
  lang?: 'ru' | 'en';
}): Promise<SmartSearchAiResult> {
  const cleanQuery = input.query.trim().slice(0, 300);
  if (!cleanQuery || input.bookmarks.length === 0) {
    return { matchedIds: [], reasons: {}, model: getAiStatus().model, scannedCount: 0 };
  }

  const lang: 'ru' | 'en' = input.lang === 'en' ? 'en' : 'ru';
  const fallbackPlan = analyzeSmartSearchQueryFallback(cleanQuery, lang);
  const aiPlanResult = await planSmartSearchWithAi(cleanQuery, lang);
  const activePlan = aiPlanResult?.plan || fallbackPlan;

  const filteredPool = applySmartSearchPlanFilters(input.bookmarks, activePlan);

  // Filter-only / exclusion-only query (e.g. "Все закладки кроме github"): return ALL matching bookmarks cleanly
  if (activePlan.mode === 'filter') {
    const reasons: Record<string, string> = {};
    const label = activePlan.reason || (lang === 'en' ? 'Matched filter' : 'Соответствует фильтру');
    for (const bm of filteredPool) {
      reasons[bm.id] = label;
    }
    return {
      matchedIds: filteredPool.map((b) => b.id),
      reasons,
      model: aiPlanResult?.model || getAiStatus().model,
      scannedCount: input.bookmarks.length,
    };
  }

  const topicQuery = activePlan.semanticQuery || cleanQuery;
  const candidates = shortlistBookmarksForSmartSearch(filteredPool, topicQuery, 70);
  if (candidates.length === 0) {
    return {
      matchedIds: [],
      reasons: {},
      model: aiPlanResult?.model || getAiStatus().model,
      scannedCount: filteredPool.length,
    };
  }

  const catalogLines = candidates.map((bm, i) => {
    const snippetSource = [bm.excerpt, bm.note, bm.reader_content.slice(0, 260)]
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' — ')
      .slice(0, 220);
    const tagStr = bm.tags.length > 0 ? ` #${bm.tags.slice(0, 6).join(' #')}` : '';
    const titleStr = bm.title.replace(/\s+/g, ' ').trim().slice(0, 110);
    return `[${i + 1}] ${titleStr} (${bm.domain})${tagStr}${snippetSource ? ` | ${snippetSource}` : ''}`;
  });

  const isEn = lang === 'en';
  const systemPrompt = [
    'You are a semantic search engine for a personal bookmark library.',
    'Find bookmarks from the numbered catalog that match the user query by meaning, topic, synonyms, Russian/English equivalents, or intent — not only exact words.',
    'Respect any negative/exclusion words in the query strictly (if the user says except/without X, NEVER include X).',
    'Respond ONLY with a valid JSON object (no markdown fences, no commentary outside JSON):',
    isEn
      ? '{"matches": [{"idx": 1, "reason": "brief 3-7 word explanation in English"}]}'
      : '{"matches": [{"idx": 1, "reason": "краткое пояснение 3-7 слов на русском"}]}',
    'Rules:',
    '- Order matches from most relevant to least relevant.',
    '- Include only genuinely relevant bookmarks (up to 20). If nothing fits, return {"matches": []}.',
    '- "idx" MUST be an integer index from the catalog.',
    isEn
      ? '- Keep "reason" concise in English (max 70 chars).'
      : '- Keep "reason" concise in Russian (max 70 chars).',
  ].join('\n');

  const userPrompt = `User search query: ${cleanQuery}\n\nBookmarks catalog (${candidates.length} items):\n${catalogLines.join('\n')}`;

  let finalModel = aiPlanResult?.model || getAiStatus().model;
  let extracted: { matchedIds: string[]; reasons: Record<string, string>; parsedSuccessfully: boolean } | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const messages: Array<{ role: 'system' | 'user'; content: string }> = [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content:
            attempt === 0
              ? userPrompt
              : `${userPrompt}\n\nIMPORTANT: Return ONLY strict valid JSON matching {"matches": [{"idx": 1, "reason": "..."}]} or {"matches": []}. No markdown, no extra text.`,
        },
      ];
      const { content, model } = await callOpenAiCompatibleChat(messages, 2400, 42_000, {
        fallbackToReasoningIfJson: true,
      });
      finalModel = model;
      const attemptParsed = extractSmartSearchMatchesFromContent(content, candidates);
      if (attemptParsed.parsedSuccessfully) {
        extracted = attemptParsed;
        break;
      }
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : '';
      // Do not retry fatal config or HTTP auth/4xx errors
      if (msg.includes('AI_API_URL') || msg.includes('HTTP 401') || msg.includes('HTTP 403')) {
        throw err;
      }
    }
  }

  if (extracted && extracted.parsedSuccessfully) {
    return {
      matchedIds: extracted.matchedIds,
      reasons: extracted.reasons,
      model: finalModel,
      scannedCount: candidates.length,
    };
  }

  // Deterministic keyword fallback if model returned non-JSON or exhausted tokens twice
  const positiveTokens = topicQuery
    .toLowerCase()
    .split(/[\s,.;:!?()[\]{}"'`/\\-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !SEARCH_STOPWORDS.has(t));

  if (positiveTokens.length > 0) {
    const kwMatched: string[] = [];
    const reasons: Record<string, string> = {};
    for (const bm of candidates) {
      const hay = `${bm.title} ${bm.domain} ${bm.tags.join(' ')} ${bm.excerpt} ${bm.note}`.toLowerCase();
      if (positiveTokens.some((t) => hay.includes(t))) {
        kwMatched.push(bm.id);
        reasons[bm.id] = isEn ? 'Keyword match' : 'Совпадение по ключевым словам';
        if (kwMatched.length >= 20) break;
      }
    }
    return {
      matchedIds: kwMatched,
      reasons,
      model: finalModel,
      scannedCount: candidates.length,
    };
  }

  if (lastError instanceof Error) {
    throw lastError;
  }

  return {
    matchedIds: [],
    reasons: {},
    model: finalModel,
    scannedCount: candidates.length,
  };
}

export async function summarizeBookmarkWithAi(input: {
  url: string;
  title: string;
  excerpt: string;
  note: string;
  readerContent: string;
  highlights?: string[];
  lang?: 'ru' | 'en';
}): Promise<BookmarkSummaryAiResult> {
  const parts: string[] = [];
  if (input.title) parts.push(`Title: ${input.title.slice(0, 240)}`);
  if (input.url) parts.push(`URL: ${input.url.slice(0, 400)}`);
  if (input.excerpt) parts.push(`Description: ${input.excerpt.slice(0, 600)}`);
  if (input.note) parts.push(`User note: ${input.note.slice(0, 600)}`);
  if (input.highlights && input.highlights.length > 0) {
    parts.push(
      `User highlights:\n${input.highlights
        .slice(0, 8)
        .map((h) => `- ${h.slice(0, 240)}`)
        .join('\n')}`
    );
  }
  if (input.readerContent) {
    const isVideo =
      input.readerContent.includes('Расшифровка видео') ||
      input.readerContent.startsWith('YouTube видео');
    parts.push(`${isVideo ? 'Video content & transcript' : 'Article text'}:\n${input.readerContent.slice(0, 7500)}`);
  }

  const isEn = input.lang === 'en';
  const systemPrompt = [
    'You are an expert reading and video-analysis assistant for a personal bookmark manager.',
    `Create a concise, factual TL;DR summary in ${isEn ? 'English' : 'Russian'} based strictly on the provided webpage or video transcript content.`,
    'Respond ONLY with a valid JSON object (no markdown fences, no commentary):',
    isEn
      ? '{"tldr": "1-2 short sentences capturing the core takeaway", "bullets": ["Key point 1", "Key point 2", "Key point 3"]}'
      : '{"tldr": "1-2 коротких предложения с главной сутью материала", "bullets": ["Ключевой тезис 1", "Ключевой тезис 2", "Ключевой тезис 3"]}',
    'Rules:',
    `- Language: ${isEn ? 'English' : 'Russian'}.`,
    '- "tldr": 1-2 clear sentences summarizing the main takeaway (max 340 chars).',
    '- "bullets": 3 to 5 concise, concrete key points (each max 200 chars, no leading dashes or bullets).',
    isEn
      ? '- Avoid filler phrases like "This article talks about..." or "In this video the author...". Get straight to the facts.'
      : '- Avoid filler phrases like "В этой статье рассказывается о..." or "В этом видео автор рассказывает...". Get straight to the facts.',
  ].join('\n');

  const { content, model } = await callOpenAiCompatibleChat(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: parts.join('\n\n') },
    ],
    1100,
    35_000
  );

  const parsed = parseJsonObjectLoose(content);
  let tldr = '';
  let bullets: string[] = [];

  if (parsed) {
    if (typeof parsed.tldr === 'string') {
      tldr = parsed.tldr.replace(/\s+/g, ' ').trim().slice(0, 420);
    } else if (typeof parsed.summary === 'string') {
      tldr = parsed.summary.replace(/\s+/g, ' ').trim().slice(0, 420);
    }
    const rawBullets = Array.isArray(parsed.bullets)
      ? parsed.bullets
      : Array.isArray(parsed.points)
        ? parsed.points
        : [];
    bullets = rawBullets
      .map((item) =>
        String(item)
          .replace(/^[-•*\d.)\s]+/, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 240)
      )
      .filter((s) => s.length >= 4)
      .slice(0, 5);
  } else {
    // Graceful fallback if model returned plain text / bullet lines
    const lines = content
      .replace(/^```(?:json|markdown)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const bulletLines = lines.filter((l) => /^[-•*\d.)]+\s+/.test(l));
    const plainLines = lines.filter((l) => !/^[-•*\d.)]+\s+/.test(l));
    tldr = (plainLines[0] || lines[0] || '').replace(/\s+/g, ' ').trim().slice(0, 420);
    bullets = bulletLines
      .map((l) => l.replace(/^[-•*\d.)]+\s+/, '').trim().slice(0, 240))
      .filter((s) => s.length >= 4)
      .slice(0, 5);
  }

  if (!tldr && bullets.length === 0) {
    throw new Error('ИИ не смог сформировать краткую выжимку для этой страницы');
  }

  return { tldr, bullets, model };
}

export async function summarizeYouTubeExcerptWithAi(input: {
  url: string;
  title: string;
  excerpt: string;
  readerContent: string;
  lang?: 'ru' | 'en';
}): Promise<{ excerpt: string; model: string }> {
  const parts: string[] = [];
  if (input.title) parts.push(`Video title: ${input.title.slice(0, 240)}`);
  if (input.url) parts.push(`URL: ${input.url.slice(0, 400)}`);
  if (input.excerpt && !input.readerContent.includes(input.excerpt.slice(0, 80))) {
    parts.push(`Short description: ${input.excerpt.slice(0, 500)}`);
  }
  if (input.readerContent) {
    parts.push(`Video metadata & transcript:\n${input.readerContent.slice(0, 7500)}`);
  }

  const isEn = input.lang === 'en';
  const systemPrompt = [
    'You are an assistant for a personal bookmark manager.',
    `Based on the YouTube video transcript and metadata, write a crisp, factual summary in ${isEn ? 'English' : 'Russian'} for the bookmark description field.`,
    'Respond ONLY with a valid JSON object (no markdown fences, no commentary):',
    isEn
      ? '{"excerpt": "2-3 concise sentences in English summarizing the video"}'
      : '{"excerpt": "2-3 ёмких предложения на русском о сути ролика"}',
    'Rules:',
    `- Language: ${isEn ? 'English' : 'Russian'} (even if the video is in another language).`,
    '- Length: 2-3 concise sentences, max 380 characters.',
    '- Focus on concrete topics, solutions, arguments, or takeaways actually covered in the video.',
    isEn
      ? '- Avoid generic filler like "In this video the author talks about..." or "This video is about...". Start directly with the substance.'
      : '- Avoid generic filler like "В этом видео автор рассказывает..." or "Ролик посвящён...". Start directly with the substance.',
  ].join('\n');

  const { content, model } = await callOpenAiCompatibleChat(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: parts.join('\n\n') },
    ],
    700,
    22_000
  );

  const parsed = parseJsonObjectLoose(content);
  let rawExcerpt = '';
  if (parsed && typeof parsed.excerpt === 'string') {
    rawExcerpt = parsed.excerpt;
  } else if (parsed && typeof parsed.summary === 'string') {
    rawExcerpt = parsed.summary;
  } else {
    rawExcerpt = content
      .replace(/^```(?:json|text)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }

  const cleaned = rawExcerpt
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^["'«]+|["'»]+$/g, '')
    .trim()
    .slice(0, 440);

  if (cleaned.length < 10) {
    throw new Error('ИИ не смог сформировать описание ролика');
  }

  return { excerpt: cleaned, model };
}
