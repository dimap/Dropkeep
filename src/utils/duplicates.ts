import type { Bookmark } from '../types';
import { trStatic } from '../i18n';

export interface DuplicateDiffFlags {
  collectionDiffers: boolean;
  tagsDiffer: boolean;
  highlightsDiffer: boolean;
  offlineDiffers: boolean;
  noteDiffers: boolean;
  titleDiffers: boolean;
  favoriteDiffers: boolean;
}

export interface DuplicateItemAnalysis {
  bookmark: Bookmark;
  collectionLabel: string;
  uniqueTags: string[];
  sharedTags: string[];
  hasSnapshot: boolean;
  hasVideo: boolean;
  highlightCount: number;
  hasNote: boolean;
  isRecommendedKeep: boolean;
}

export interface DuplicateGroup {
  url: string;
  domain: string;
  title: string;
  favicon: string;
  items: DuplicateItemAnalysis[];
  diffFlags: DuplicateDiffFlags;
  diffLabels: string[];
  commonTags: string[];
  anyTags: boolean;
  recommendedKeepId: string;
  extraIds: string[];
}

function scoreBookmarkForKeep(bm: Bookmark): number {
  let score = 0;
  if (bm.snapshot_size > 0) score += 100;
  if (bm.video_size > 0) score += 100;
  if (bm.highlights.length > 0) score += 40 + bm.highlights.length * 10;
  if ((bm.note || '').trim().length > 0) score += 30;
  if (bm.is_favorite) score += 25;
  if (bm.collection_id) score += 15;
  if (bm.tags.length > 0) score += 10 + bm.tags.length * 2;
  if ((bm.ai_summary || '').trim().length > 0) score += 5;
  return score;
}

function pickRecommendedKeepId(items: Bookmark[]): string {
  if (items.length === 0) return '';
  let best = items[0];
  let bestScore = scoreBookmarkForKeep(best);
  let bestTs = Date.parse(best.created_at) || Number.MAX_SAFE_INTEGER;

  for (let i = 1; i < items.length; i++) {
    const cand = items[i];
    const candScore = scoreBookmarkForKeep(cand);
    const candTs = Date.parse(cand.created_at) || Number.MAX_SAFE_INTEGER;
    if (candScore > bestScore || (candScore === bestScore && candTs < bestTs)) {
      best = cand;
      bestScore = candScore;
      bestTs = candTs;
    }
  }
  return best.id;
}

export function groupDuplicateBookmarks(
  bookmarks: Bookmark[],
  collectionMap: Map<string, string>
): { groups: DuplicateGroup[]; singles: Bookmark[] } {
  const byUrl = new Map<string, Bookmark[]>();
  const orderedUrls: string[] = [];
  const singles: Bookmark[] = [];

  for (const bm of bookmarks) {
    const key = (bm.url || '').trim();
    if (!key) {
      singles.push(bm);
      continue;
    }
    let list = byUrl.get(key);
    if (!list) {
      list = [];
      byUrl.set(key, list);
      orderedUrls.push(key);
    }
    list.push(bm);
  }

  const groups: DuplicateGroup[] = [];

  for (const url of orderedUrls) {
    const items = byUrl.get(url) || [];
    if (items.length < 2) {
      singles.push(...items);
      continue;
    }

    const collectionKeys = new Set(items.map((b) => b.collection_id || ''));
    const tagSignatures = new Set(
      items.map((b) =>
        Array.from(new Set(b.tags.map((t) => t.trim()).filter(Boolean)))
          .sort((a, bTag) => a.localeCompare(bTag))
          .join('\u0000')
      )
    );
    const highlightSignatures = new Set(
      items.map(
        (b) => `${b.highlights.length}:${b.highlights.map((h) => h.text.trim()).join('\u0001')}`
      )
    );
    const offlineSignatures = new Set(
      items.map((b) => `${b.snapshot_size > 0 ? 1 : 0}:${b.video_size > 0 ? 1 : 0}`)
    );
    const noteSignatures = new Set(items.map((b) => (b.note || '').trim()));
    const titleSignatures = new Set(items.map((b) => (b.title || '').trim()));
    const favoriteSignatures = new Set(items.map((b) => (b.is_favorite ? '1' : '0')));

    const diffFlags: DuplicateDiffFlags = {
      collectionDiffers: collectionKeys.size > 1,
      tagsDiffer: tagSignatures.size > 1,
      highlightsDiffer: highlightSignatures.size > 1,
      offlineDiffers: offlineSignatures.size > 1,
      noteDiffers: noteSignatures.size > 1,
      titleDiffers: titleSignatures.size > 1,
      favoriteDiffers: favoriteSignatures.size > 1,
    };

    const diffLabels: string[] = [];
    if (diffFlags.collectionDiffers) diffLabels.push(trStatic('категория', 'collection'));
    if (diffFlags.tagsDiffer) diffLabels.push(trStatic('теги', 'tags'));
    if (diffFlags.highlightsDiffer) diffLabels.push(trStatic('цитаты', 'highlights'));
    if (diffFlags.offlineDiffers) diffLabels.push(trStatic('офлайн-копия', 'offline copy'));
    if (diffFlags.noteDiffers) diffLabels.push(trStatic('заметка', 'note'));
    if (diffFlags.favoriteDiffers) diffLabels.push(trStatic('избранное', 'favorite'));
    if (diffFlags.titleDiffers) diffLabels.push(trStatic('название', 'title'));

    // Compute tags common to EVERY copy in the group
    const firstTagSet = new Set(items[0].tags.map((t) => t.trim()).filter(Boolean));
    const commonTagsSet = new Set<string>();
    for (const tag of firstTagSet) {
      if (items.every((b) => b.tags.some((t) => t.trim() === tag))) {
        commonTagsSet.add(tag);
      }
    }
    const commonTags = Array.from(commonTagsSet);
    const anyTags = items.some((b) => b.tags.length > 0);

    const recommendedKeepId = pickRecommendedKeepId(items);
    const extraIds = items.filter((b) => b.id !== recommendedKeepId).map((b) => b.id);

    const analyzedItems: DuplicateItemAnalysis[] = items.map((bm) => {
      const uniqueTags = bm.tags.filter((t) => !commonTagsSet.has(t.trim()));
      const sharedTags = bm.tags.filter((t) => commonTagsSet.has(t.trim()));
      const collectionLabel = bm.collection_id
        ? collectionMap.get(bm.collection_id) || trStatic('Папка', 'Folder')
        : trStatic('Несортированные', 'Unsorted');

      return {
        bookmark: bm,
        collectionLabel,
        uniqueTags,
        sharedTags,
        hasSnapshot: bm.snapshot_size > 0,
        hasVideo: bm.video_size > 0,
        highlightCount: bm.highlights.length,
        hasNote: (bm.note || '').trim().length > 0,
        isRecommendedKeep: bm.id === recommendedKeepId,
      };
    });

    const preferredTitle =
      items.find((b) => (b.title || '').trim() && b.title.trim() !== b.domain)?.title ||
      items[0].title ||
      items[0].domain ||
      url;

    const favicon = items.find((b) => Boolean(b.favicon))?.favicon || '';

    groups.push({
      url,
      domain: items[0].domain || '',
      title: preferredTitle,
      favicon,
      items: analyzedItems,
      diffFlags,
      diffLabels,
      commonTags,
      anyTags,
      recommendedKeepId,
      extraIds,
    });
  }

  return { groups, singles };
}
