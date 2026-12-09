import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  Check,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  Subtitles,
  Volume2,
  VolumeX,
} from 'lucide-react';

export interface LoadedSubtitleTrack {
  filename: string;
  lang: string;
  label: string;
  isAuto: boolean;
  vttText: string;
}

export interface VideoChapterPoint {
  seconds: number;
  timeLabel: string;
  label: string;
}

interface ParsedCue {
  start: number;
  end: number;
  text: string;
}

interface PlayerPrefs {
  subtitleSize: 'sm' | 'md' | 'lg';
  playbackRate: number;
  subtitlesEnabled: boolean;
}

const PREFS_KEY = 'dropkeep_video_player_prefs';

function loadPlayerPrefs(): PlayerPrefs {
  const defaults: PlayerPrefs = {
    subtitleSize: 'md',
    playbackRate: 1,
    subtitlesEnabled: true,
  };
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PlayerPrefs>;
    return {
      subtitleSize:
        parsed.subtitleSize === 'sm' || parsed.subtitleSize === 'md' || parsed.subtitleSize === 'lg'
          ? parsed.subtitleSize
          : 'md',
      playbackRate:
        typeof parsed.playbackRate === 'number' && parsed.playbackRate >= 0.5 && parsed.playbackRate <= 2
          ? parsed.playbackRate
          : 1,
      subtitlesEnabled:
        typeof parsed.subtitlesEnabled === 'boolean' ? parsed.subtitlesEnabled : true,
    };
  } catch {
    return defaults;
  }
}

function savePlayerPrefs(prefs: PlayerPrefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

function parseVttTimestamp(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length < 2 || parts.length > 3) return Number.NaN;
  const nums = parts.map((p) => Number.parseFloat(p));
  if (nums.some((n) => !Number.isFinite(n))) return Number.NaN;
  if (nums.length === 2) {
    return nums[0] * 60 + nums[1];
  }
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

function cleanCueText(rawLines: string[]): string {
  const joined = rawLines
    .join('\n')
    .replace(/<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}>/g, '')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');

  // Deduplicate rolling YouTube auto-caption duplicate lines within the same cue
  const deduped: string[] = [];
  for (const line of joined.split('\n')) {
    const clean = line.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    if (deduped.length > 0 && deduped[deduped.length - 1] === clean) continue;
    deduped.push(clean);
  }
  return deduped.join('\n');
}

function parseWebVttCues(vttText: string): ParsedCue[] {
  if (!vttText) return [];
  const normalized = vttText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: ParsedCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) continue;

    const timingLine = lines[timingIdx];
    const arrowParts = timingLine.split('-->');
    if (arrowParts.length < 2) continue;

    const start = parseVttTimestamp(arrowParts[0].trim());
    const endToken = arrowParts[1].trim().split(/\s+/)[0] || '';
    const end = parseVttTimestamp(endToken);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const text = cleanCueText(lines.slice(timingIdx + 1));
    if (!text) continue;

    // Skip tiny 10ms YouTube auto-caption spacer frames that duplicate the next cue
    if (end - start < 0.08 && cues.length > 0 && cues[cues.length - 1].text === text) {
      continue;
    }

    cues.push({ start, end, text });
  }

  return cues;
}

function formatVideoTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface OfflineVideoPlayerProps {
  src: string;
  poster?: string;
  subtitles: LoadedSubtitleTrack[];
  chapters?: VideoChapterPoint[];
  seekRequest?: { seconds: number; nonce: number } | null;
}

export function OfflineVideoPlayer({
  src,
  poster,
  subtitles,
  chapters = [],
  seekRequest,
}: OfflineVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const hideControlsTimerRef = useRef<number | null>(null);

  const [prefs, setPrefs] = useState<PlayerPrefs>(() => loadPlayerPrefs());
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hoverTime, setHoverTime] = useState<{ pct: number; seconds: number } | null>(null);

  const defaultTrackFilename = useMemo(() => {
    if (subtitles.length === 0) return '';
    const official = subtitles.find((s) => !s.isAuto);
    return (official || subtitles[0]).filename;
  }, [subtitles]);

  const [selectedFilename, setSelectedFilename] = useState<string>(defaultTrackFilename);

  useEffect(() => {
    if (!selectedFilename && defaultTrackFilename) {
      setSelectedFilename(defaultTrackFilename);
    } else if (
      selectedFilename &&
      subtitles.length > 0 &&
      !subtitles.some((s) => s.filename === selectedFilename)
    ) {
      setSelectedFilename(defaultTrackFilename);
    }
  }, [defaultTrackFilename, selectedFilename, subtitles]);

  useEffect(() => {
    savePlayerPrefs(prefs);
  }, [prefs]);

  useEffect(() => {
    const vid = videoRef.current;
    if (vid) {
      vid.playbackRate = prefs.playbackRate;
    }
  }, [prefs.playbackRate, src]);

  // Parse active VTT cues once per subtitle track selection
  const activeCues = useMemo(() => {
    if (!prefs.subtitlesEnabled || !selectedFilename) return [];
    const track = subtitles.find((s) => s.filename === selectedFilename);
    return track ? parseWebVttCues(track.vttText) : [];
  }, [prefs.subtitlesEnabled, selectedFilename, subtitles]);

  const activeCueText = useMemo(() => {
    if (activeCues.length === 0) return '';
    const matches: string[] = [];
    for (const cue of activeCues) {
      if (currentTime >= cue.start && currentTime <= cue.end) {
        if (!matches.includes(cue.text)) {
          matches.push(cue.text);
        }
      }
    }
    if (matches.length === 0) return '';
    // Keep at most the newest 2 lines clean
    return matches.slice(-2).join('\n');
  }, [activeCues, currentTime]);

  const activeChapter = useMemo(() => {
    if (chapters.length === 0) return null;
    let found: VideoChapterPoint | null = null;
    for (const ch of chapters) {
      if (ch.seconds <= currentTime + 0.5) found = ch;
    }
    return found;
  }, [chapters, currentTime]);

  const scheduleHideControls = useCallback(() => {
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    setControlsVisible(true);
    if (playing && !settingsOpen) {
      hideControlsTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 2600);
    }
  }, [playing, settingsOpen]);

  useEffect(() => {
    scheduleHideControls();
    return () => {
      if (hideControlsTimerRef.current !== null) {
        window.clearTimeout(hideControlsTimerRef.current);
      }
    };
  }, [scheduleHideControls]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Seek from chapter / timestamp clicks
  useEffect(() => {
    if (!seekRequest) return;
    const vid = videoRef.current;
    if (!vid) return;
    const target = Math.max(0, seekRequest.seconds);
    vid.currentTime = target;
    setCurrentTime(target);
    scheduleHideControls();
    vid.play().catch(() => {});
  }, [seekRequest, scheduleHideControls]);

  const togglePlay = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused || vid.ended) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
    scheduleHideControls();
  }, [scheduleHideControls]);

  const seekBy = useCallback(
    (deltaSeconds: number) => {
      const vid = videoRef.current;
      if (!vid) return;
      const maxTime = Number.isFinite(vid.duration) ? vid.duration : duration || 0;
      const next = Math.max(0, Math.min(maxTime || Infinity, vid.currentTime + deltaSeconds));
      vid.currentTime = next;
      setCurrentTime(next);
      scheduleHideControls();
    },
    [duration, scheduleHideControls]
  );

  const toggleMute = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const nextMuted = !vid.muted;
    vid.muted = nextMuted;
    setMuted(nextMuted);
  }, []);

  const handleVolumeChange = (val: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    const clamped = Math.max(0, Math.min(1, val));
    vid.volume = clamped;
    vid.muted = clamped === 0;
    setVolume(clamped);
    setMuted(clamped === 0);
  };

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    const vid = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen();
      } else if (vid && typeof vid.webkitEnterFullscreen === 'function') {
        vid.webkitEnterFullscreen();
      }
    } catch {
      // ignore fullscreen errors
    }
  }, []);

  const togglePip = async () => {
    const vid = videoRef.current;
    if (!vid) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof vid.requestPictureInPicture === 'function') {
        await vid.requestPictureInPicture();
      }
    } catch {
      // ignore
    }
  };

  const handleSeekBarClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const bar = progressBarRef.current;
    const vid = videoRef.current;
    if (!bar || !vid || !duration) return;
    const rect = bar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = pct * duration;
    vid.currentTime = target;
    setCurrentTime(target);
    scheduleHideControls();
  };

  const handleSeekBarMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    const bar = progressBarRef.current;
    if (!bar || !duration) return;
    const rect = bar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverTime({ pct: pct * 100, seconds: pct * duration });
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  const subtitleSizeClass =
    prefs.subtitleSize === 'sm'
      ? 'text-[12.5px] sm:text-[14px]'
      : prefs.subtitleSize === 'lg'
        ? 'text-[16px] sm:text-[20px]'
        : 'text-[14px] sm:text-[16px]';

  const pipSupported =
    typeof document !== 'undefined' &&
    'pictureInPictureEnabled' in document &&
    Boolean((document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled);

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onMouseMove={scheduleHideControls}
      onMouseLeave={() => {
        if (playing && !settingsOpen) setControlsVisible(false);
      }}
      onTouchStart={scheduleHideControls}
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key.toLowerCase() === 'k') {
          e.preventDefault();
          togglePlay();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          seekBy(-5);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          seekBy(5);
        } else if (e.key.toLowerCase() === 'm') {
          e.preventDefault();
          toggleMute();
        } else if (e.key.toLowerCase() === 'f') {
          e.preventDefault();
          toggleFullscreen();
        } else if (e.key.toLowerCase() === 'c' && subtitles.length > 0) {
          e.preventDefault();
          setPrefs((p) => ({ ...p, subtitlesEnabled: !p.subtitlesEnabled }));
        }
      }}
      className="relative w-full h-full bg-black select-none group/player focus:outline-none overflow-hidden"
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        playsInline
        preload="metadata"
        onClick={() => {
          if (settingsOpen) {
            setSettingsOpen(false);
            return;
          }
          togglePlay();
        }}
        onDoubleClick={() => toggleFullscreen()}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          setPlaying(false);
          setControlsVisible(true);
        }}
        onEnded={() => {
          setPlaying(false);
          setControlsVisible(true);
        }}
        onTimeUpdate={(e) => {
          const vid = e.currentTarget;
          setCurrentTime(vid.currentTime);
          if (vid.buffered.length > 0) {
            setBufferedEnd(vid.buffered.end(vid.buffered.length - 1));
          }
        }}
        onLoadedMetadata={(e) => {
          const vid = e.currentTarget;
          if (Number.isFinite(vid.duration)) setDuration(vid.duration);
          vid.playbackRate = prefs.playbackRate;
        }}
        className="w-full h-full object-contain bg-black cursor-pointer"
      />

      {/* Centered Custom Subtitle Overlay (always centered horizontally, shifts cleanly above control bar) */}
      {activeCueText && (
        <div
          className={`pointer-events-none absolute inset-x-4 flex justify-center transition-all duration-200 z-20 ${
            controlsVisible || !playing ? 'bottom-16 sm:bottom-[68px]' : 'bottom-4 sm:bottom-6'
          }`}
        >
          <div
            className={`max-w-[90%] sm:max-w-[78%] px-3 py-1.5 rounded-lg bg-black/78 text-white font-medium text-center leading-snug whitespace-pre-line shadow-lg ${subtitleSizeClass}`}
          >
            {activeCueText}
          </div>
        </div>
      )}

      {/* Center Play Overlay when paused at start or paused */}
      {!playing && !settingsOpen && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <button
            type="button"
            onClick={togglePlay}
            aria-label="Воспроизвести видео"
            className="pointer-events-auto w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-black/65 hover:bg-black/80 text-white border border-white/20 flex items-center justify-center shadow-2xl transition-transform hover:scale-105 cursor-pointer"
          >
            <Play className="w-7 h-7 fill-white ml-0.5" />
          </button>
        </div>
      )}

      {/* Settings Popover (Subtitles track, Subtitle size, Playback speed) */}
      {settingsOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute right-3 bottom-14 z-30 w-64 rounded-xl bg-[#16181D]/95 backdrop-blur-md border border-white/15 text-white shadow-2xl p-3 space-y-3 text-[12px]"
        >
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
              Скорость воспроизведения
            </div>
            <div className="grid grid-cols-5 gap-1">
              {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => setPrefs((p) => ({ ...p, playbackRate: rate }))}
                  className={`h-7 rounded-md font-medium tabular-nums transition-colors cursor-pointer ${
                    prefs.playbackRate === rate
                      ? 'bg-[#0B72E7] text-white'
                      : 'bg-white/10 hover:bg-white/20 text-white/90'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </div>

          {subtitles.length > 0 && (
            <>
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
                  Субтитры
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  <button
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, subtitlesEnabled: false }))}
                    className="w-full px-2 py-1.5 rounded-md flex items-center justify-between hover:bg-white/10 transition-colors text-left cursor-pointer"
                  >
                    <span>Выкл</span>
                    {!prefs.subtitlesEnabled && <Check className="w-3.5 h-3.5 text-[#60A5FA]" />}
                  </button>
                  {subtitles.map((sub) => {
                    const active = prefs.subtitlesEnabled && selectedFilename === sub.filename;
                    return (
                      <button
                        key={sub.filename}
                        type="button"
                        onClick={() => {
                          setSelectedFilename(sub.filename);
                          setPrefs((p) => ({ ...p, subtitlesEnabled: true }));
                        }}
                        className="w-full px-2 py-1.5 rounded-md flex items-center justify-between hover:bg-white/10 transition-colors text-left cursor-pointer"
                      >
                        <span className="truncate">
                          {sub.label}
                          {sub.isAuto ? ' (авто)' : ''}
                        </span>
                        {active && <Check className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
                  Размер субтитров
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'sm', label: 'Мелкий' },
                      { id: 'md', label: 'Обычный' },
                      { id: 'lg', label: 'Крупный' },
                    ] as const
                  ).map((sz) => (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => setPrefs((p) => ({ ...p, subtitleSize: sz.id }))}
                      className={`h-7 rounded-md font-medium transition-colors cursor-pointer ${
                        prefs.subtitleSize === sz.id
                          ? 'bg-[#0B72E7] text-white'
                          : 'bg-white/10 hover:bg-white/20 text-white/90'
                      }`}
                    >
                      {sz.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Bottom Gradient & Control Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`absolute inset-x-0 bottom-0 z-20 pt-8 pb-2 px-3 bg-gradient-to-t from-black/88 via-black/48 to-transparent transition-opacity duration-200 ${
          controlsVisible || !playing || settingsOpen
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Scrubbable Progress Bar with Chapter Markers */}
        <div
          ref={progressBarRef}
          onClick={handleSeekBarClick}
          onMouseMove={handleSeekBarMove}
          onMouseLeave={() => setHoverTime(null)}
          className="relative h-4 flex items-center cursor-pointer group/seek"
        >
          {hoverTime && (
            <div
              style={{ left: `${Math.max(6, Math.min(94, hoverTime.pct))}%` }}
              className="absolute -top-6 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/85 text-white text-[11px] tabular-nums pointer-events-none whitespace-nowrap"
            >
              {formatVideoTime(hoverTime.seconds)}
            </div>
          )}

          <div className="relative w-full h-1 group-hover/seek:h-1.5 transition-all rounded-full bg-white/25 overflow-hidden">
            <div
              className="absolute inset-y-0 left-0 bg-white/35"
              style={{ width: `${bufferedPct}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 bg-[#FF2D2D]"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Chapter ticks */}
          {duration > 0 &&
            chapters.map((ch, idx) => {
              const pct = (ch.seconds / duration) * 100;
              if (pct <= 0 || pct >= 100) return null;
              return (
                <span
                  key={`${idx}-${ch.seconds}`}
                  title={`${ch.timeLabel} — ${ch.label}`}
                  style={{ left: `${pct}%` }}
                  className="absolute top-1/2 -translate-y-1/2 w-[2px] h-2 bg-white/85 pointer-events-none"
                />
              );
            })}

          <div
            style={{ left: `${progressPct}%` }}
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#FF2D2D] shadow opacity-0 group-hover/seek:opacity-100 transition-opacity pointer-events-none"
          />
        </div>

        {/* Buttons Row */}
        <div className="flex items-center justify-between gap-2 text-white">
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Пауза' : 'Воспроизвести'}
              className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-white/15 transition-colors cursor-pointer shrink-0"
            >
              {playing ? (
                <Pause className="w-4 h-4 fill-white" />
              ) : (
                <Play className="w-4 h-4 fill-white ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => seekBy(-10)}
              title="Назад 10 сек"
              aria-label="Назад 10 секунд"
              className="hidden sm:flex w-8 h-8 rounded-md items-center justify-center hover:bg-white/15 transition-colors cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => seekBy(10)}
              title="Вперёд 10 сек"
              aria-label="Вперёд 10 секунд"
              className="hidden sm:flex w-8 h-8 rounded-md items-center justify-center hover:bg-white/15 transition-colors cursor-pointer shrink-0"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>

            <div className="flex items-center gap-1 group/vol shrink-0">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted || volume === 0 ? 'Включить звук' : 'Выключить звук'}
                className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-white/15 transition-colors cursor-pointer"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                aria-label="Громкость"
                onChange={(e) => handleVolumeChange(Number.parseFloat(e.target.value))}
                className="hidden sm:block w-14 accent-white cursor-pointer"
              />
            </div>

            <span className="text-[11.5px] sm:text-[12px] tabular-nums text-white/90 pl-1 whitespace-nowrap shrink-0">
              {formatVideoTime(currentTime)} / {formatVideoTime(duration)}
            </span>

            {activeChapter && (
              <span className="hidden md:inline text-[11.5px] text-white/75 truncate pl-1.5">
                · {activeChapter.label}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {subtitles.length > 0 && (
              <button
                type="button"
                onClick={() => setPrefs((p) => ({ ...p, subtitlesEnabled: !p.subtitlesEnabled }))}
                title={prefs.subtitlesEnabled ? 'Скрыть субтитры (C)' : 'Показать субтитры (C)'}
                aria-label="Переключить субтитры"
                className={`h-8 px-2 rounded-md flex items-center justify-center transition-colors cursor-pointer relative ${
                  prefs.subtitlesEnabled
                    ? 'text-white hover:bg-white/15'
                    : 'text-white/55 hover:bg-white/15'
                }`}
              >
                <Subtitles className="w-4 h-4" />
                {prefs.subtitlesEnabled && (
                  <span className="absolute bottom-1 left-2 right-2 h-[2px] rounded-full bg-[#FF2D2D]" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              title="Настройки плеера (скорость, субтитры)"
              aria-label="Настройки плеера"
              className={`w-8 h-8 rounded-md flex items-center justify-center hover:bg-white/15 transition-colors cursor-pointer ${
                settingsOpen ? 'bg-white/20' : ''
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>

            {pipSupported && (
              <button
                type="button"
                onClick={togglePip}
                title="Картинка в картинке"
                aria-label="Картинка в картинке"
                className="hidden sm:flex w-8 h-8 rounded-md items-center justify-center hover:bg-white/15 transition-colors cursor-pointer"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Выйти из полноэкранного режима (F)' : 'На весь экран (F)'}
              aria-label="Полноэкранный режим"
              className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-white/15 transition-colors cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize className="w-4 h-4" />
              ) : (
                <Maximize className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
