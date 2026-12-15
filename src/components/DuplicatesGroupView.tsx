import { memo } from 'react';
import {
  Check,
  CheckSquare,
  ExternalLink,
  FileCheck2,
  Film,
  Folder,
  Globe,
  Highlighter,
  History,
  Pencil,
  Sparkles,
  Square,
  Star,
  StickyNote,
  Tag,
  Trash2,
} from 'lucide-react';
import { useI18n, pluralRuEn, type Lang } from '../i18n';
import type { Bookmark } from '../types';
import type { DuplicateGroup } from '../utils/duplicates';
import {
  formatBytes,
  formatShortDate,
  getProxyOpenUrl,
  getWaybackMachineUrl,
  isSafeExternalHref,
} from '../utils/icons';

interface DuplicatesGroupViewProps {
  groups: DuplicateGroup[];
  selectedSet: Set<string>;
  activeBookmarkId: string | null;
  scraperProxyConfigured: boolean;
  onSelectBookmark: (bookmark: Bookmark) => void;
  onEditBookmark: (bookmark: Bookmark) => void;
  onToggleSelectId: (id: string) => void;
  onSetIdsSelected: (ids: string[], selected: boolean) => void;
  onOpenPdf: (bookmark: Bookmark) => void;
  onTrashBookmark: (bookmark: Bookmark) => void;
  onClickTag: (tag: string) => void;
}

function formatCopiesLabel(count: number, lang: Lang): string {
  return `${count} ${pluralRuEn(count, 'копия', 'копии', 'копий', 'copy', 'copies', lang)}`;
}

export const DuplicatesGroupView = memo(function DuplicatesGroupView({
  groups,
  selectedSet,
  activeBookmarkId,
  scraperProxyConfigured,
  onSelectBookmark,
  onEditBookmark,
  onToggleSelectId,
  onSetIdsSelected,
  onOpenPdf,
  onTrashBookmark,
  onClickTag,
}: DuplicatesGroupViewProps) {
  const { lang, tr } = useI18n();
  const totalCopies = groups.reduce((sum, g) => sum + g.items.length, 0);
  const allExtraIds = groups.flatMap((g) => g.extraIds);
  const allExtrasSelected =
    allExtraIds.length > 0 && allExtraIds.every((id) => selectedSet.has(id));

  return (
    <div className="space-y-4">
      {/* Top summary & one-click select extras bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-[#E6E8EC] dark:border-[#2E3138] bg-[#FAFBFD] dark:bg-[#1D1E22] text-[12.5px]">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[#5F6672] dark:text-[#A1A7B3] tabular-nums">
          <span>
            {tr('Групп с одинаковыми ссылками:', 'Duplicate URL groups:')}{' '}
            <strong className="font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
              {groups.length}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {tr('Всего копий:', 'Total copies:')}{' '}
            <strong className="font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
              {totalCopies}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {tr('Лишних:', 'Extra copies:')}{' '}
            <strong className="font-semibold text-[#181A1F] dark:text-[#F1F3F5]">
              {allExtraIds.length}
            </strong>
          </span>
        </div>

        {allExtraIds.length > 0 && (
          <button
            type="button"
            onClick={() => onSetIdsSelected(allExtraIds, !allExtrasSelected)}
            title={tr(
              'Оставить самую полную копию в каждой группе и выделить остальные для удаления',
              'Keep the fullest copy in each group and select the extras for removal'
            )}
            className="h-7 px-3 rounded-md border border-[#D4DCE6] dark:border-[#3A3D46] bg-white dark:bg-[#26282C] hover:border-[#0B72E7] text-[12px] font-medium text-[#181A1F] dark:text-[#F1F3F5] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#0B72E7] dark:text-[#58A6FF] shrink-0" />
            <span>
              {allExtrasSelected
                ? tr('Снять выделение с лишних', 'Deselect extras')
                : tr(`Выбрать все лишние (${allExtraIds.length})`, `Select all extras (${allExtraIds.length})`)}
            </span>
          </button>
        )}
      </div>

      {/* Duplicate URL Groups */}
      <div className="space-y-4">
        {groups.map((group) => {
          const safeGroupHref = isSafeExternalHref(group.url);
          const groupExtrasSelected =
            group.extraIds.length > 0 && group.extraIds.every((id) => selectedSet.has(id));
          const hasAnyDifferences = group.diffLabels.length > 0;

          return (
            <section
              key={group.url}
              className="rounded-lg border border-[#E6E8EC] dark:border-[#2E3138] bg-white dark:bg-[#222428] overflow-hidden"
            >
              {/* Group Header */}
              <div className="px-4 py-3 bg-[#FAFBFD] dark:bg-[#1D1E22] border-b border-[#ECEEF2] dark:border-[#2B2D32] flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <span className="mt-0.5 w-5 h-5 rounded-xs bg-[#F1F3F6] dark:bg-[#2F3239] flex items-center justify-center text-[11px] font-semibold uppercase text-[#5F6672] dark:text-[#A1A7B3] shrink-0 overflow-hidden">
                    {group.favicon && isSafeExternalHref(group.favicon) ? (
                      <img
                        src={group.favicon}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-4 h-4 object-contain"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : (
                      (group.domain || '?').charAt(0)
                    )}
                  </span>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <h3 className="text-[13.5px] font-semibold text-[#181A1F] dark:text-[#F1F3F5] truncate max-w-full">
                        {group.title}
                      </h3>
                      <span className="text-[12px] font-medium tabular-nums text-[#0B72E7] dark:text-[#58A6FF] whitespace-nowrap shrink-0">
                        {formatCopiesLabel(group.items.length, lang)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
                      {safeGroupHref ? (
                        <a
                          href={group.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#5F6672] dark:text-[#9CA3AF] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] hover:underline truncate max-w-[460px] inline-flex items-center gap-1"
                        >
                          <span className="truncate">{group.url}</span>
                          <ExternalLink className="w-3 h-3 shrink-0 opacity-75" />
                        </a>
                      ) : (
                        <span className="text-[#5F6672] dark:text-[#9CA3AF] truncate max-w-[460px]">
                          {group.url}
                        </span>
                      )}

                      <span aria-hidden="true" className="text-[#9CA3AF]">
                        ·
                      </span>

                      {hasAnyDifferences ? (
                        <span className="text-[#B45309] dark:text-[#FBBF24] font-medium">
                          {tr('Отличаются:', 'Differences:')} {group.diffLabels.join(', ')}
                        </span>
                      ) : (
                        <span className="text-[#7A828F] dark:text-[#8E96A4]">
                          {tr('Копии полностью совпадают', 'All copies match identically')}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {group.extraIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onSetIdsSelected(group.extraIds, !groupExtrasSelected)}
                    className={`h-7 px-2.5 rounded-md border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      groupExtrasSelected
                        ? 'border-[#0B72E7] bg-[#EDF4FE] dark:bg-[#192B44] text-[#0B72E7] dark:text-[#60A5FA]'
                        : 'border-[#D4DCE6] dark:border-[#3A3D46] bg-white dark:bg-[#26282C] text-[#181A1F] dark:text-[#F1F3F5] hover:border-[#0B72E7]'
                    }`}
                  >
                    {groupExtrasSelected ? (
                      <Check className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <CheckSquare className="w-3.5 h-3.5 shrink-0 text-[#0B72E7] dark:text-[#58A6FF]" />
                    )}
                    <span>
                      {groupExtrasSelected
                        ? tr('Лишние выбраны', 'Extras selected')
                        : tr(`Выбрать лишние (${group.extraIds.length})`, `Select extras (${group.extraIds.length})`)}
                    </span>
                  </button>
                )}
              </div>

              {/* Copy Rows inside Group */}
              <div className="divide-y divide-[#ECEEF2] dark:divide-[#2B2D32]">
                {group.items.map((item) => {
                  const bm = item.bookmark;
                  const isSelected = selectedSet.has(bm.id);
                  const isActive = activeBookmarkId === bm.id;
                  const safeHref = isSafeExternalHref(bm.url);
                  const waybackUrl =
                    bm.link_status === 'broken' ? getWaybackMachineUrl(bm.url) : null;
                  const showProxyLink =
                    bm.link_status === 'local_blocked' && scraperProxyConfigured && safeHref;

                  return (
                    <div
                      key={bm.id}
                      onClick={() => onSelectBookmark(bm)}
                      className={`px-4 py-3 flex items-start gap-3 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#EDF4FE]/90 dark:bg-[#192B44]/75'
                          : isSelected
                            ? 'bg-[#F5F9FF] dark:bg-[#1E293B]/55'
                            : 'hover:bg-[#F7F8FA] dark:hover:bg-[#26282C]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleSelectId(bm.id);
                        }}
                        aria-label={tr('Выбрать копию', 'Select copy')}
                        className={`mt-0.5 shrink-0 transition-colors cursor-pointer ${
                          isSelected
                            ? 'text-[#0B72E7] dark:text-[#58A6FF]'
                            : 'text-[#B0B7C3] hover:text-[#0B72E7]'
                        }`}
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>

                      <div className="flex-1 min-w-0 space-y-1.5">
                        {/* Title + status markers + date */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span
                            className={`text-[13.5px] font-medium truncate max-w-full ${
                              group.diffFlags.titleDiffers
                                ? 'text-[#181A1F] dark:text-[#F1F3F5]'
                                : 'text-[#2C313A] dark:text-[#E5E7EB]'
                            }`}
                          >
                            {bm.title}
                          </span>

                          {bm.is_favorite && (
                            <span
                              title={tr('В избранном', 'Favorite')}
                              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#D97706] dark:text-[#FBBF24] shrink-0"
                            >
                              <Star className="w-3.5 h-3.5" fill="currentColor" />
                              {group.diffFlags.favoriteDiffers && <span>{tr('Избранное', 'Favorite')}</span>}
                            </span>
                          )}

                          {item.isRecommendedKeep && (
                            <span className="text-[11.5px] font-medium text-[#15803D] dark:text-[#4ADE80] whitespace-nowrap shrink-0">
                              {tr('Лучшая копия', 'Best copy')}
                            </span>
                          )}

                          <span className="text-[12px] tabular-nums text-[#7A828F] dark:text-[#8E96A4] whitespace-nowrap shrink-0">
                            {formatShortDate(bm.created_at)}
                          </span>

                          {waybackUrl && (
                            <a
                              href={waybackUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline whitespace-nowrap shrink-0"
                            >
                              <History className="w-3 h-3 shrink-0" />
                              <span>Wayback Machine</span>
                            </a>
                          )}

                          {showProxyLink && (
                            <a
                              href={getProxyOpenUrl(bm.id)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline whitespace-nowrap shrink-0"
                            >
                              <Globe className="w-3 h-3 shrink-0" />
                              <span>{tr('Через прокси', 'Via proxy')}</span>
                            </a>
                          )}
                        </div>

                        {/* Metadata Comparison Row */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                          {/* Collection */}
                          <span
                            className={`inline-flex items-center gap-1 min-w-0 ${
                              group.diffFlags.collectionDiffers
                                ? 'text-[#0B72E7] dark:text-[#60A5FA] font-medium'
                                : 'text-[#5F6672] dark:text-[#9CA3AF]'
                            }`}
                          >
                            <Folder className="w-3.5 h-3.5 shrink-0 opacity-80" />
                            <span className="truncate max-w-[200px]">{item.collectionLabel}</span>
                          </span>

                          {/* Offline snapshot / video */}
                          {(item.hasSnapshot ||
                            item.hasVideo ||
                            group.diffFlags.offlineDiffers) && (
                            <span className="inline-flex items-center gap-2">
                              {item.hasSnapshot && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenPdf(bm);
                                  }}
                                  className="inline-flex items-center gap-1 font-medium text-[#0B72E7] dark:text-[#58A6FF] hover:underline cursor-pointer whitespace-nowrap"
                                >
                                  <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                                  <span className="tabular-nums">
                                    {tr('Офлайн-копия', 'Offline copy')} ({formatBytes(bm.snapshot_size)})
                                  </span>
                                </button>
                              )}
                              {item.hasVideo && (
                                <span className="inline-flex items-center gap-1 font-medium text-[#16A34A] dark:text-[#4ADE80] whitespace-nowrap">
                                  <Film className="w-3.5 h-3.5 shrink-0" />
                                  <span className="tabular-nums">
                                    {tr('Видео', 'Video')} ({formatBytes(bm.video_size)})
                                  </span>
                                </span>
                              )}
                              {!item.hasSnapshot && !item.hasVideo && (
                                <span className="text-[#8B929E] dark:text-[#747B88] italic whitespace-nowrap">
                                  {tr('нет офлайн-копии', 'no offline copy')}
                                </span>
                              )}
                            </span>
                          )}

                          {/* Highlights */}
                          {(item.highlightCount > 0 || group.diffFlags.highlightsDiffer) && (
                            <span
                              className={`inline-flex items-center gap-1 min-w-0 ${
                                item.highlightCount > 0
                                  ? 'text-[#B45309] dark:text-[#FBBF24] font-medium'
                                  : 'text-[#8B929E] dark:text-[#747B88] italic'
                              }`}
                            >
                              <Highlighter className="w-3.5 h-3.5 shrink-0" />
                              {item.highlightCount > 0 ? (
                                <span className="truncate max-w-[320px]">
                                  <span className="tabular-nums">
                                    {item.highlightCount}{' '}
                                    {pluralRuEn(item.highlightCount, 'цитата', 'цитаты', 'цитат', 'highlight', 'highlights', lang)}
                                  </span>
                                  {bm.highlights[0]?.text ? ` · «${bm.highlights[0].text}»` : ''}
                                </span>
                              ) : (
                                <span>{tr('нет цитат', 'no highlights')}</span>
                              )}
                            </span>
                          )}

                          {/* Tags */}
                          {(group.anyTags || group.diffFlags.tagsDiffer) && (
                            <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0">
                              <Tag className="w-3.5 h-3.5 shrink-0 text-[#7A828F] dark:text-[#8E96A4]" />
                              {bm.tags.length === 0 ? (
                                <span className="text-[#8B929E] dark:text-[#747B88] italic">
                                  {tr('без тегов', 'no tags')}
                                </span>
                              ) : (
                                <>
                                  {item.uniqueTags.map((t) => (
                                    <button
                                      key={`u-${t}`}
                                      type="button"
                                      title={tr(
                                        'Отличающийся тег (нет в других копиях)',
                                        'Unique tag (not on other copies)'
                                      )}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onClickTag(t);
                                      }}
                                      className="px-1.5 py-0.5 rounded bg-[#EDF4FE] dark:bg-[#192D47] text-[#0B72E7] dark:text-[#79B8FF] font-medium hover:underline cursor-pointer"
                                    >
                                      #{t}
                                    </button>
                                  ))}
                                  {item.sharedTags.map((t) => (
                                    <button
                                      key={`s-${t}`}
                                      type="button"
                                      title={tr('Общий тег во всех копиях', 'Shared tag across copies')}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onClickTag(t);
                                      }}
                                      className="text-[#5F6672] dark:text-[#9CA3AF] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] cursor-pointer"
                                    >
                                      #{t}
                                    </button>
                                  ))}
                                </>
                              )}
                            </span>
                          )}
                        </div>

                        {/* Note difference row */}
                        {(item.hasNote || group.diffFlags.noteDiffers) && (
                          <div
                            className={`flex items-start gap-1.5 text-[12px] ${
                              item.hasNote
                                ? 'text-[#374151] dark:text-[#D1D5DB]'
                                : 'text-[#8B929E] dark:text-[#747B88] italic'
                            }`}
                          >
                            <StickyNote className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#7A828F] dark:text-[#8E96A4]" />
                            {item.hasNote ? (
                              <span className="line-clamp-2">{bm.note}</span>
                            ) : (
                              <span>{tr('нет заметки', 'no note')}</span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Row actions */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-0.5 shrink-0"
                      >
                        {safeHref && (
                          <a
                            href={bm.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={tr('Открыть сайт', 'Open link')}
                            aria-label={tr('Открыть сайт', 'Open link')}
                            className="w-7 h-7 rounded flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#EBEDF0] dark:hover:bg-[#32353B] hover:text-[#181A1F] dark:hover:text-white transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => onEditBookmark(bm)}
                          title={tr('Редактировать', 'Edit')}
                          aria-label={tr('Редактировать', 'Edit')}
                          className="w-7 h-7 rounded flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-[#EBEDF0] dark:hover:bg-[#32353B] hover:text-[#0B72E7] dark:hover:text-[#58A6FF] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onTrashBookmark(bm)}
                          title={tr('Удалить эту копию в корзину', 'Move this copy to Trash')}
                          aria-label={tr('Удалить эту копию в корзину', 'Move this copy to Trash')}
                          className="w-7 h-7 rounded flex items-center justify-center text-[#5F6672] dark:text-[#A1A7B3] hover:bg-red-500/15 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
});
