import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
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
import { useI18n } from '../i18n';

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

interface CueWordToken {
  text: string;
  start: number;
  end: number;
}

interface ParsedCueLine {
  plainText: string;
  tokens: CueWordToken[];
}

interface ParsedCue {
  start: number;
  end: number;
  text: string;
  lines: ParsedCueLine[];
}

type SubtitlePosition = 'bottom' | 'middle' | 'top';
type SubtitleStyle = 'dark' | 'outline' | 'yellow' | 'light' | 'contrast';

interface PlayerPrefs {
  subtitleSize: 'sm' | 'md' | 'lg';
  subtitlePosition: SubtitlePosition;
  subtitleStyle: SubtitleStyle;
  karaokeSubtitles: boolean;
  playbackRate: number;
  subtitlesEnabled: boolean;
}

const PREFS_KEY = 'dropkeep_video_player_prefs';

const SUBTITLE_STYLE_OPTIONS: ReadonlyArray<{
  id: SubtitleStyle;
  label: string;
  labelEn: string;
  boxClass: string;
  boxTextShadow?: string;
  swatchClass: string;
  activeWordClass: string;
}> = [
  {
    id: 'dark',
    label: 'Классика',
    labelEn: 'Classic',
    boxClass: 'bg-black/78 text-white shadow-lg',
    swatchClass: 'bg-black/85 text-white border-white/25',
    activeWordClass: 'text-[#FDE047]',
  },
  {
    id: 'outline',
    label: 'Контур',
    labelEn: 'Outline',
    boxClass: 'bg-transparent text-white',
    boxTextShadow:
      '0 1px 3px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.9), 1px 1px 0 rgba(0,0,0,0.9), -1px -1px 0 rgba(0,0,0,0.9), 1px -1px 0 rgba(0,0,0,0.9), -1px 1px 0 rgba(0,0,0,0.9)',
    swatchClass: 'bg-transparent text-white border-white/35',
    activeWordClass: 'text-[#FDE047]',
  },
  {
    id: 'yellow',
    label: 'Жёлтый',
    labelEn: 'Yellow',
    boxClass: 'bg-transparent text-[#FDE047]',
    boxTextShadow:
      '0 1px 3px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.9), 1px 1px 0 rgba(0,0,0,0.9), -1px -1px 0 rgba(0,0,0,0.9), 1px -1px 0 rgba(0,0,0,0.9), -1px 1px 0 rgba(0,0,0,0.9)',
    swatchClass: 'bg-transparent text-[#FDE047] border-[#FDE047]/45',
    activeWordClass: 'text-white underline decoration-2 underline-offset-4',
  },
  {
    id: 'light',
    label: 'Светлый',
    labelEn: 'Light',
    boxClass: 'bg-white/92 text-[#111827] shadow-lg',
    swatchClass: 'bg-white text-[#111827] border-white',
    activeWordClass: 'text-[#0B72E7]',
  },
  {
    id: 'contrast',
    label: 'Контраст',
    labelEn: 'Contrast',
    boxClass: 'bg-black/94 text-[#FDE047] border border-white/15 shadow-lg',
    swatchClass: 'bg-black text-[#FDE047] border-white/30',
    activeWordClass: 'text-white underline decoration-2 underline-offset-4',
  },
];

function loadPlayerPrefs(): PlayerPrefs {
  const defaults: PlayerPrefs = {
    subtitleSize: 'md',
    subtitlePosition: 'bottom',
    subtitleStyle: 'dark',
    karaokeSubtitles: false,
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
      subtitlePosition:
        parsed.subtitlePosition === 'top' ||
        parsed.subtitlePosition === 'middle' ||
        parsed.subtitlePosition === 'bottom'
          ? parsed.subtitlePosition
          : 'bottom',
      subtitleStyle:
        parsed.subtitleStyle === 'dark' ||
        parsed.subtitleStyle === 'outline' ||
        parsed.subtitleStyle === 'yellow' ||
        parsed.subtitleStyle === 'light' ||
        parsed.subtitleStyle === 'contrast'
          ? parsed.subtitleStyle
          : 'dark',
      karaokeSubtitles:
        typeof parsed.karaokeSubtitles === 'boolean' ? parsed.karaokeSubtitles : false,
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

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function buildInterpolatedTokens(plainText: string, start: number, end: number): CueWordToken[] {
  const words = plainText.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const totalDur = Math.max(0.05, end - start);
  const weights = words.map((w) => Math.max(2, w.length));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);

  let cursor = start;
  return words.map((word, idx) => {
    const share = (weights[idx] / totalWeight) * totalDur;
    const tokStart = cursor;
    const tokEnd = idx === words.length - 1 ? end : cursor + share;
    cursor = tokEnd;
    return { text: word, start: tokStart, end: tokEnd };
  });
}

function parseCueLinesWithTimings(
  rawLines: string[],
  cueStart: number,
  cueEnd: number
): ParsedCueLine[] {
  const inlineTsRegex = /<(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3})>/g;
  const anyInlineTs = rawLines.some((l) => /<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}>/.test(l));

  const parsedLines: ParsedCueLine[] = [];
  const seenPlain = new Set<string>();

  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
    const rawLine = rawLines[lineIdx];
    const hasLineTs = /<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}>/.test(rawLine);

    if (!hasLineTs) {
      const plain = decodeHtmlEntities(rawLine.replace(/<\/?[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      if (!plain || seenPlain.has(plain)) continue;
      seenPlain.add(plain);

      // In YouTube 2-line rolling captions, the top line without timestamps was already spoken
      const isAlreadySpokenTopLine = anyInlineTs && lineIdx < rawLines.length - 1;
      const tokens = isAlreadySpokenTopLine
        ? plain
            .split(/\s+/)
            .filter(Boolean)
            .map((w) => ({ text: w, start: cueStart, end: cueStart }))
        : buildInterpolatedTokens(plain, cueStart, cueEnd);

      parsedLines.push({ plainText: plain, tokens });
      continue;
    }

    // Parse inline <HH:MM:SS.mmm> word timestamps
    const segments: Array<{ time: number; text: string }> = [];
    let currentTime = cueStart;
    let lastIndex = 0;
    inlineTsRegex.lastIndex = 0;
    let m: RegExpExecArray | null;

    while ((m = inlineTsRegex.exec(rawLine)) !== null) {
      const before = decodeHtmlEntities(rawLine.slice(lastIndex, m.index).replace(/<\/?[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      if (before) {
        segments.push({ time: currentTime, text: before });
      }
      const parsedTs = parseVttTimestamp(m[1]);
      if (Number.isFinite(parsedTs)) {
        currentTime = Math.max(cueStart, Math.min(cueEnd, parsedTs));
      }
      lastIndex = inlineTsRegex.lastIndex;
    }

    const tail = decodeHtmlEntities(rawLine.slice(lastIndex).replace(/<\/?[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (tail) {
      segments.push({ time: currentTime, text: tail });
    }

    const plain = segments
      .map((s) => s.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!plain || seenPlain.has(plain)) continue;
    seenPlain.add(plain);

    const tokens: CueWordToken[] = [];
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const nextTime = i < segments.length - 1 ? Math.max(seg.time, segments[i + 1].time) : cueEnd;
      const segWords = seg.text.split(/\s+/).filter(Boolean);
      if (segWords.length === 1) {
        tokens.push({ text: segWords[0], start: seg.time, end: nextTime });
      } else if (segWords.length > 1) {
        tokens.push(...buildInterpolatedTokens(seg.text, seg.time, nextTime));
      }
    }

    if (tokens.length > 0) {
      parsedLines.push({ plainText: plain, tokens });
    }
  }

  return parsedLines;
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

    const parsedLines = parseCueLinesWithTimings(lines.slice(timingIdx + 1), start, end);
    if (parsedLines.length === 0) continue;

    const text = parsedLines.map((l) => l.plainText).join('\n');
    // Skip ultra-short YouTube 10ms scroll-transition cues when duplicating adjacent text
    if (end - start < 0.08 && cues.length > 0 && cues[cues.length - 1].text === text) {
      continue;
    }

    cues.push({ start, end, text, lines: parsedLines });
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
  const { isEn, tr } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const hideControlsTimerRef = useRef<number | null>(null);
  const lastHandledSeekNonceRef = useRef<number | null>(null);

  // Touch & controls visibility guard refs (prevent synthetic mousemove / reveal-click races)
  const lastTouchActionAtRef = useRef<number>(0);
  const tapStartControlsVisibleRef = useRef<boolean>(true);
  const controlsRevealedAtRef = useRef<number>(0);
  const controlsVisibleRef = useRef<boolean>(true);
  const lastTapRef = useRef<{ time: number; zone: 'left' | 'center' | 'right' } | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const tapFeedbackTimerRef = useRef<number | null>(null);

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
  const [tapSeekFeedback, setTapSeekFeedback] = useState<{
    side: 'left' | 'right';
    seconds: number;
  } | null>(null);

  useEffect(() => {
    controlsVisibleRef.current = controlsVisible;
  }, [controlsVisible]);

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

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) window.clearTimeout(singleTapTimerRef.current);
      if (tapFeedbackTimerRef.current !== null) window.clearTimeout(tapFeedbackTimerRef.current);
    };
  }, []);

  const activeCues = useMemo(() => {
    if (!prefs.subtitlesEnabled || !selectedFilename) return [];
    const track = subtitles.find((s) => s.filename === selectedFilename);
    return track ? parseWebVttCues(track.vttText) : [];
  }, [prefs.subtitlesEnabled, selectedFilename, subtitles]);

  // Smooth timer (~70ms) when karaoke mode is active so word highlights track playback smoothly
  useEffect(() => {
    if (!playing || !prefs.karaokeSubtitles || !prefs.subtitlesEnabled || activeCues.length === 0) {
      return;
    }
    const id = window.setInterval(() => {
      const vid = videoRef.current;
      if (vid && !vid.paused) {
        setCurrentTime(vid.currentTime);
      }
    }, 70);
    return () => window.clearInterval(id);
  }, [playing, prefs.karaokeSubtitles, prefs.subtitlesEnabled, activeCues.length]);

  const activeCueLines = useMemo(() => {
    if (activeCues.length === 0) return [];
    const lines: ParsedCueLine[] = [];
    const seen = new Set<string>();
    for (const cue of activeCues) {
      if (currentTime >= cue.start && currentTime < cue.end) {
        for (const line of cue.lines) {
          if (!seen.has(line.plainText)) {
            seen.add(line.plainText);
            lines.push(line);
          }
        }
      }
    }
    return lines.slice(-2);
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
      }, 2800);
    }
  }, [playing, settingsOpen]);

  const hideControlsNow = useCallback(() => {
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    setControlsVisible(false);
  }, []);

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

  // Only seek strictly ONCE per new seekRequest.nonce (never re-trigger when pausing/playing!)
  useEffect(() => {
    if (!seekRequest) return;
    if (lastHandledSeekNonceRef.current === seekRequest.nonce) return;
    lastHandledSeekNonceRef.current = seekRequest.nonce;

    const vid = videoRef.current;
    if (!vid) return;
    const target = Math.max(0, seekRequest.seconds);
    vid.currentTime = target;
    setCurrentTime(target);
    setControlsVisible(true);
    vid.play().catch(() => {});
  }, [seekRequest]);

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

  const triggerTapSeekFeedback = useCallback((side: 'left' | 'right', delta: number) => {
    setTapSeekFeedback((prev) => ({
      side,
      seconds: prev && prev.side === side ? prev.seconds + delta : delta,
    }));
    if (tapFeedbackTimerRef.current !== null) {
      window.clearTimeout(tapFeedbackTimerRef.current);
    }
    tapFeedbackTimerRef.current = window.setTimeout(() => {
      setTapSeekFeedback(null);
    }, 850);
  }, []);

  // Touch gestures on video stage: double-tap left/right = -10s / +10s, single-tap = toggle controls cleanly without synthetic mouse races
  const handleStagePointerDown = (e: ReactPointerEvent<HTMLVideoElement>) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    lastTouchActionAtRef.current = Date.now();
    tapStartControlsVisibleRef.current = controlsVisibleRef.current;
  };

  const handleStagePointerUp = (e: ReactPointerEvent<HTMLVideoElement>) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    lastTouchActionAtRef.current = Date.now();

    if (settingsOpen) {
      setSettingsOpen(false);
      return;
    }

    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
    const zone: 'left' | 'center' | 'right' =
      relX < 0.35 ? 'left' : relX > 0.65 ? 'right' : 'center';

    const now = Date.now();
    const prev = lastTapRef.current;
    const isDoubleTap =
      prev !== null &&
      now - prev.time < 320 &&
      prev.zone === zone &&
      (zone === 'left' || zone === 'right');

    if (isDoubleTap) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapRef.current = { time: now, zone };
      const delta = zone === 'left' ? -10 : 10;
      seekBy(delta);
      triggerTapSeekFeedback(zone, 10);
      return;
    }

    lastTapRef.current = { time: now, zone };
    const wasVisibleAtTapStart = tapStartControlsVisibleRef.current;

    const applySingleTapToggle = () => {
      if (!wasVisibleAtTapStart) {
        controlsRevealedAtRef.current = Date.now();
        scheduleHideControls();
      } else if (playing) {
        hideControlsNow();
      }
    };

    if (zone === 'center') {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      applySingleTapToggle();
      return;
    }

    // Left / right single tap waits briefly to distinguish from double-tap seek
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
    }
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      applySingleTapToggle();
    }, 240);
  };

  const handleStageMouseClick = () => {
    // Ignore synthetic click emitted after a touch pointer event
    if (Date.now() - lastTouchActionAtRef.current < 800) return;
    if (settingsOpen) {
      setSettingsOpen(false);
      return;
    }
    togglePlay();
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

  const subtitlePositionClass =
    prefs.subtitlePosition === 'top'
      ? 'top-3.5 sm:top-5'
      : prefs.subtitlePosition === 'middle'
        ? 'top-1/2 -translate-y-1/2'
        : controlsVisible || !playing
          ? 'bottom-16 sm:bottom-[68px]'
          : 'bottom-4 sm:bottom-6';

  const activeSubtitleStyle =
    SUBTITLE_STYLE_OPTIONS.find((s) => s.id === prefs.subtitleStyle) || SUBTITLE_STYLE_OPTIONS[0];

  const pipSupported =
    typeof document !== 'undefined' &&
    'pictureInPictureEnabled' in document &&
    Boolean((document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled);

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onMouseMove={() => {
        // Ignore synthetic mousemove emitted by touch taps
        if (Date.now() - lastTouchActionAtRef.current < 800) return;
        scheduleHideControls();
      }}
      onMouseLeave={() => {
        if (Date.now() - lastTouchActionAtRef.current < 800) return;
        if (playing && !settingsOpen) hideControlsNow();
      }}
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
        onPointerDown={handleStagePointerDown}
        onPointerUp={handleStagePointerUp}
        onClick={handleStageMouseClick}
        onDoubleClick={() => {
          if (Date.now() - lastTouchActionAtRef.current < 800) return;
          toggleFullscreen();
        }}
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

      {/* Double-Tap Seek Feedback Overlay (Left / Right) */}
      {tapSeekFeedback && (
        <div
          className={`pointer-events-none absolute inset-y-0 z-20 flex items-center justify-center w-[42%] ${
            tapSeekFeedback.side === 'left'
              ? 'left-0 rounded-r-full bg-white/12'
              : 'right-0 rounded-l-full bg-white/12'
          }`}
        >
          <div className="flex flex-col items-center gap-1 text-white drop-shadow">
            {tapSeekFeedback.side === 'left' ? (
              <RotateCcw className="w-6 h-6" />
            ) : (
              <RotateCw className="w-6 h-6" />
            )}
            <span className="text-[13px] font-semibold tabular-nums">
              {tapSeekFeedback.side === 'left' ? '-' : '+'}
              {tapSeekFeedback.seconds} {tr('сек', 'sec')}
            </span>
          </div>
        </div>
      )}

      {/* Centered Custom Subtitle Overlay (Styles + Optional Karaoke + Position presets) */}
      {activeCueLines.length > 0 && (
        <div
          className={`pointer-events-none absolute inset-x-4 flex justify-center transition-all duration-200 z-20 ${subtitlePositionClass}`}
        >
          <div
            style={
              activeSubtitleStyle.boxTextShadow
                ? { textShadow: activeSubtitleStyle.boxTextShadow }
                : undefined
            }
            className={`max-w-[90%] sm:max-w-[78%] px-3 py-1.5 rounded-lg font-medium text-center leading-snug ${activeSubtitleStyle.boxClass} ${subtitleSizeClass}`}
          >
            {activeCueLines.map((line, lineIdx) => (
              <div key={`${lineIdx}-${line.plainText}`}>
                {prefs.karaokeSubtitles
                  ? line.tokens.map((tok, tokIdx) => {
                      const isSpoken = currentTime >= tok.start;
                      const isCurrent = currentTime >= tok.start && currentTime < tok.end;
                      return (
                        <span
                          key={`${tokIdx}-${tok.text}`}
                          className={`transition-opacity duration-75 ${
                            isCurrent
                              ? `opacity-100 font-semibold ${activeSubtitleStyle.activeWordClass}`
                              : isSpoken
                                ? 'opacity-100'
                                : 'opacity-45'
                          }`}
                        >
                          {tokIdx > 0 ? ' ' : ''}
                          {tok.text}
                        </span>
                      );
                    })
                  : line.plainText}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Center Play / Pause Tap Button (shown when paused OR on touch when controls visible) */}
      {!settingsOpen && (!playing || controlsVisible) && (
        <div
          className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center transition-opacity duration-200 ${
            !playing ? 'opacity-100' : 'opacity-100 sm:opacity-0 sm:pointer-events-none'
          }`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              // Ignore synthetic click from the exact tap that just revealed controls
              if (Date.now() - controlsRevealedAtRef.current < 420) return;
              togglePlay();
            }}
            aria-label={playing ? tr('Пауза', 'Pause') : tr('Воспроизвести видео', 'Play video')}
            className="pointer-events-auto w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-black/65 hover:bg-black/80 text-white border border-white/20 flex items-center justify-center shadow-2xl transition-transform hover:scale-105 cursor-pointer"
          >
            {playing ? (
              <Pause className="w-6 h-6 fill-white" />
            ) : (
              <Play className="w-7 h-7 fill-white ml-0.5" />
            )}
          </button>
        </div>
      )}

      {/* Settings Popover (Speed, Subtitle track, Style, Karaoke, Size, Position) */}
      {settingsOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute right-3 bottom-14 z-30 w-72 max-h-[calc(100%-4.5rem)] overflow-y-auto rounded-xl bg-[#16181D]/95 backdrop-blur-md border border-white/15 text-white shadow-2xl p-3 space-y-3 text-[12px]"
        >
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
              {tr('Скорость воспроизведения', 'Playback speed')}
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
                  {tr('Субтитры', 'Subtitles')}
                </div>
                <div className="space-y-1 max-h-24 overflow-y-auto">
                  <button
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, subtitlesEnabled: false }))}
                    className="w-full px-2 py-1.5 rounded-md flex items-center justify-between hover:bg-white/10 transition-colors text-left cursor-pointer"
                  >
                    <span>{tr('Выкл', 'Off')}</span>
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
                          {sub.isAuto ? tr(' (авто)', ' (auto)') : ''}
                        </span>
                        {active && <Check className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
                  {tr('Стиль субтитров', 'Subtitle style')}
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {SUBTITLE_STYLE_OPTIONS.map((st) => {
                    const active = prefs.subtitleStyle === st.id;
                    const styleLabel = isEn ? st.labelEn : st.label;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        title={styleLabel}
                        onClick={() => setPrefs((p) => ({ ...p, subtitleStyle: st.id }))}
                        className={`flex flex-col items-center gap-0.5 py-1 rounded-md border transition-colors cursor-pointer ${
                          active
                            ? 'border-[#0B72E7] bg-[#0B72E7]/20'
                            : 'border-white/10 bg-white/5 hover:bg-white/15'
                        }`}
                      >
                        <span
                          className={`w-7 h-5 rounded text-[11px] font-semibold flex items-center justify-center border ${st.swatchClass}`}
                        >
                          {isEn ? 'Aa' : 'Аа'}
                        </span>
                        <span className="text-[9.5px] leading-none text-white/80 truncate max-w-full px-0.5">
                          {styleLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[11.5px] text-white/85">
                  {tr('Прогресс слов (караоке)', 'Word progress (karaoke)')}
                </span>
                <div className="grid grid-cols-2 gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, karaokeSubtitles: false }))}
                    className={`h-6 px-2 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      !prefs.karaokeSubtitles
                        ? 'bg-[#0B72E7] text-white'
                        : 'bg-white/10 hover:bg-white/20 text-white/80'
                    }`}
                  >
                    {tr('Выкл', 'Off')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, karaokeSubtitles: true }))}
                    className={`h-6 px-2 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      prefs.karaokeSubtitles
                        ? 'bg-[#0B72E7] text-white'
                        : 'bg-white/10 hover:bg-white/20 text-white/80'
                    }`}
                  >
                    {tr('Вкл', 'On')}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
                  {tr('Размер субтитров', 'Subtitle size')}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'sm', label: tr('Мелкий', 'Small') },
                      { id: 'md', label: tr('Обычный', 'Normal') },
                      { id: 'lg', label: tr('Крупный', 'Large') },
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

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-white/60">
                  {tr('Положение субтитров', 'Subtitle position')}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'bottom', label: tr('Снизу', 'Bottom') },
                      { id: 'middle', label: tr('В центре', 'Center') },
                      { id: 'top', label: tr('Сверху', 'Top') },
                    ] as const
                  ).map((pos) => (
                    <button
                      key={pos.id}
                      type="button"
                      onClick={() => setPrefs((p) => ({ ...p, subtitlePosition: pos.id }))}
                      className={`h-7 rounded-md font-medium transition-colors cursor-pointer ${
                        prefs.subtitlePosition === pos.id
                          ? 'bg-[#0B72E7] text-white'
                          : 'bg-white/10 hover:bg-white/20 text-white/90'
                      }`}
                    >
                      {pos.label}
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
        onClickCapture={(e) => {
          if (Date.now() - controlsRevealedAtRef.current < 420) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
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
              aria-label={playing ? tr('Пауза', 'Pause') : tr('Воспроизвести', 'Play')}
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
              title={tr('Назад 10 сек', 'Back 10s')}
              aria-label={tr('Назад 10 секунд', 'Seek back 10 seconds')}
              className="hidden sm:flex w-8 h-8 rounded-md items-center justify-center hover:bg-white/15 transition-colors cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => seekBy(10)}
              title={tr('Вперёд 10 сек', 'Forward 10s')}
              aria-label={tr('Вперёд 10 секунд', 'Seek forward 10 seconds')}
              className="hidden sm:flex w-8 h-8 rounded-md items-center justify-center hover:bg-white/15 transition-colors cursor-pointer shrink-0"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>

            <div className="flex items-center gap-1 group/vol shrink-0">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted || volume === 0 ? tr('Включить звук', 'Unmute') : tr('Выключить звук', 'Mute')}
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
                aria-label={tr('Громкость', 'Volume')}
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
                title={
                  prefs.subtitlesEnabled
                    ? tr('Скрыть субтитры (C)', 'Hide subtitles (C)')
                    : tr('Показать субтитры (C)', 'Show subtitles (C)')
                }
                aria-label={tr('Переключить субтитры', 'Toggle subtitles')}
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
              title={tr('Настройки плеера (скорость, субтитры)', 'Player settings (speed, subtitles)')}
              aria-label={tr('Настройки плеера', 'Player settings')}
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
                title={tr('Картинка в картинке', 'Picture-in-Picture')}
                aria-label={tr('Картинка в картинке', 'Picture-in-Picture')}
                className="hidden sm:flex w-8 h-8 rounded-md items-center justify-center hover:bg-white/15 transition-colors cursor-pointer"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              title={
                isFullscreen
                  ? tr('Выйти из полноэкранного режима (F)', 'Exit fullscreen (F)')
                  : tr('На весь экран (F)', 'Fullscreen (F)')
              }
              aria-label={tr('Полноэкранный режим', 'Fullscreen')}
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
