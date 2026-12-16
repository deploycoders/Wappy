"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, RefreshCw, Send, Trash2 } from "lucide-react";
import { tenantRequestHeaders } from "@/lib/tenantClient";

interface VoiceRecorderButtonProps {
  tenantId?: string;
  disabled?: boolean;
  onAudioUploaded: (audioUrl: string) => Promise<void>;
}

function pickRecorderMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return undefined;
}

/**
 * Decodifica el audio grabado del navegador y lo codifica a MP3 estándar (audio/mpeg, 64 kbps),
 * 100% compatible con Meta WhatsApp Cloud API en Android Chrome, iOS Safari y escritorio
 * (evita error 131053 de fragmentos MP4/WebM y asegura duración real exacta).
 */
async function encodeBlobToMp3File(rawBlob: Blob): Promise<File> {
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();

  try {
    const arrayBuffer = await rawBlob.arrayBuffer();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);

    // Mezclar a mono (ideal para notas de voz: mitad de tamaño, carga instantánea)
    const sampleRate = audioBuffer.sampleRate;
    const length = audioBuffer.length;
    const pcm = new Int16Array(length);
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

    for (let i = 0; i < length; i++) {
      const sample = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      const clamped = Math.max(-1, Math.min(1, sample));
      pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }

    const { Mp3Encoder } = await import("@breezystack/lamejs");
    const encoder = new Mp3Encoder(1, sampleRate, 64);
    const mp3Parts: BlobPart[] = [];
    const blockSize = 1152;

    for (let i = 0; i < pcm.length; i += blockSize) {
      const chunk = pcm.subarray(i, i + blockSize);
      const encoded = encoder.encodeBuffer(chunk);
      if (encoded.length > 0) {
        mp3Parts.push(new Uint8Array(encoded));
      }
    }

    const flushed = encoder.flush();
    if (flushed.length > 0) {
      mp3Parts.push(new Uint8Array(flushed));
    }

    const mp3Blob = new Blob(mp3Parts, { type: "audio/mpeg" });
    return new File([mp3Blob], `nota-voz-${Date.now()}.mp3`, { type: "audio/mpeg" });
  } finally {
    await audioCtx.close().catch(() => {});
  }
}

export function VoiceRecorderButton({
  tenantId,
  disabled = false,
  onAudioUploaded,
}: VoiceRecorderButtonProps) {
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cancelledRef = useRef(false);
  const stoppingRef = useRef(false);

  const cleanup = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
    setRecording(false);
    setElapsed(0);
  };

  useEffect(() => cleanup, []);

  const startRecording = async () => {
    if (disabled || uploading || recording || !tenantId) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      alert("Tu navegador no permite grabar audio desde el micrófono.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = pickRecorderMime();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      cancelledRef.current = false;
      stoppingRef.current = false;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const shouldSend = !cancelledRef.current && chunksRef.current.length > 0;
        const rawMime = recorder.mimeType || preferredMime || "audio/webm";
        const rawBlob = new Blob(chunksRef.current, { type: rawMime });
        cleanup();

        if (!shouldSend || rawBlob.size === 0) {
          stoppingRef.current = false;
          return;
        }

        setUploading(true);
        try {
          const mp3File = await encodeBlobToMp3File(rawBlob);
          const formData = new FormData();
          formData.append("file", mp3File);

          const authHeaders = await tenantRequestHeaders(tenantId);
          const uploadHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(authHeaders)) {
            if (k.toLowerCase() !== "content-type") uploadHeaders[k] = v;
          }

          const res = await fetch("/api/chat/upload", {
            method: "POST",
            headers: uploadHeaders,
            body: formData,
          });
          const data = await res.json();
          if (res.ok && data.url) {
            await onAudioUploaded(data.url);
          } else {
            alert(data.error || "No se pudo subir la nota de voz.");
          }
        } catch (err) {
          console.error("Error procesando nota de voz:", err);
          alert("No se pudo procesar o enviar la nota de voz.");
        } finally {
          setUploading(false);
          stoppingRef.current = false;
        }
      };

      recorder.start();
      setRecording(true);
      setElapsed(0);
      timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);
    } catch {
      alert("Permite el acceso al micrófono para grabar notas de voz.");
    }
  };

  const stopAndSend = () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    cancelledRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    cancelledRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    } else {
      cleanup();
      stoppingRef.current = false;
    }
  };

  if (uploading) {
    return (
      <div className="grid size-9 sm:size-10 shrink-0 place-items-center rounded-xl border border-primary/30 bg-primary/10 text-primary">
        <RefreshCw className="size-4 animate-spin" />
      </div>
    );
  }

  if (recording) {
    const mins = Math.floor(elapsed / 60);
    const secs = String(elapsed % 60).padStart(2, "0");
    return (
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={cancelRecording}
          title="Cancelar nota de voz"
          aria-label="Cancelar nota de voz"
          className="grid size-9 sm:size-10 place-items-center rounded-xl border border-rose-500/30 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 transition cursor-pointer"
        >
          <Trash2 className="size-4" />
        </button>
        <span className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 h-9 sm:h-10 text-xs font-mono text-rose-300">
          <span className="size-2 rounded-full bg-rose-400 animate-pulse" />
          {mins}:{secs}
        </span>
        <button
          type="button"
          onClick={stopAndSend}
          title="Enviar nota de voz"
          aria-label="Enviar nota de voz"
          className="grid size-9 sm:size-10 place-items-center rounded-xl bg-signal text-ink hover:bg-emerald-300 transition cursor-pointer"
        >
          <Send className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={startRecording}
      disabled={disabled || !tenantId}
      title="Grabar nota de voz"
      aria-label="Grabar nota de voz"
      className="grid size-9 sm:size-10 shrink-0 place-items-center rounded-xl border border-line bg-ink/70 text-slate-300 hover:border-signal/50 hover:text-signal transition disabled:opacity-40 cursor-pointer"
    >
      <Mic className="size-4" />
    </button>
  );
}
