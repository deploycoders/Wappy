"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, Volume2 } from "lucide-react";

interface ChatAudioPlayerProps {
  src: string;
  isOutgoing?: boolean;
}

const RATES = [1, 1.5, 2] as const;

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function ChatAudioPlayer({ src, isOutgoing = false }: ChatAudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rateIdx, setRateIdx] = useState(0);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration)) setDuration(audio.duration);
    };
    const onTimeUpdate = () => setCurrentTime(audio.currentTime || 0);
    const onEnded = () => {
      setPlaying(false);
      setCurrentTime(0);
    };
    const onPause = () => setPlaying(false);
    const onPlay = () => setPlaying(true);
    const onError = () => {
      setPlaying(false);
      setLoadError(true);
    };

    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("durationchange", onLoadedMetadata);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("error", onError);

    return () => {
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("durationchange", onLoadedMetadata);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("error", onError);
    };
  }, [src]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || loadError) return;

    if (playing) {
      audio.pause();
      return;
    }

    // Pausar cualquier otro audio reproduciéndose en la conversación
    document.querySelectorAll("audio").forEach((el) => {
      if (el !== audio && !el.paused) {
        el.pause();
      }
    });

    try {
      await audio.play();
    } catch {
      setLoadError(true);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const audio = audioRef.current;
    if (!audio) return;
    const nextTime = Number(e.target.value);
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const cycleRate = () => {
    const nextIdx = (rateIdx + 1) % RATES.length;
    setRateIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = RATES[nextIdx];
    }
  };

  const progressMax = duration > 0 ? duration : 1;

  return (
    <div
      className={`mb-2 flex items-center gap-2.5 rounded-xl border px-2.5 py-2 w-full max-w-[260px] min-w-0 overflow-hidden ${
        isOutgoing
          ? "border-white/15 bg-black/25"
          : "border-line bg-ink/60"
      }`}
    >
      {/* Elemento nativo oculto para evitar desbordamiento del Shadow DOM en navegadores móviles */}
      <audio ref={audioRef} src={src} preload="metadata" playsInline className="hidden" />

      <button
        type="button"
        onClick={togglePlay}
        disabled={loadError}
        aria-label={playing ? "Pausar nota de voz" : "Reproducir nota de voz"}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-on-primary transition hover:opacity-90 active:scale-95 disabled:opacity-40 cursor-pointer"
      >
        {playing ? (
          <Pause className="size-3.5 fill-current" />
        ) : (
          <Play className="size-3.5 fill-current ml-0.5" />
        )}
      </button>

      <div className="min-w-0 flex-1 space-y-1">
        {loadError ? (
          <p className="text-[11px] text-rose-300 truncate">No se pudo cargar el audio</p>
        ) : (
          <>
            <input
              type="range"
              min={0}
              max={progressMax}
              step={0.1}
              value={Math.min(currentTime, progressMax)}
              onChange={handleSeek}
              aria-label="Progreso del audio"
              className="block w-full h-1.5 accent-primary cursor-pointer rounded-full bg-white/15"
            />
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
              <span className="inline-flex items-center gap-1 truncate">
                <Volume2 className="size-2.5 shrink-0 opacity-75" />
                {formatSeconds(currentTime)} / {duration > 0 ? formatSeconds(duration) : "--:--"}
              </span>
              <button
                type="button"
                onClick={cycleRate}
                className="rounded px-1.5 py-0.5 text-[9px] font-semibold bg-white/10 text-slate-200 hover:bg-white/20 transition shrink-0 cursor-pointer"
                title="Cambiar velocidad"
              >
                {RATES[rateIdx]}x
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
