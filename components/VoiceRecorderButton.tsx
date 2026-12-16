"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, RefreshCw, Send, Trash2 } from "lucide-react";
import { tenantRequestHeaders } from "@/lib/tenantClient";

interface VoiceRecorderButtonProps {
  tenantId?: string;
  disabled?: boolean;
  onAudioUploaded: (audioUrl: string) => Promise<void>;
}

function pickAudioMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === "undefined") {
    return { mimeType: "audio/ogg", ext: "ogg" };
  }
  const candidates = [
    { mimeType: "audio/ogg;codecs=opus", ext: "ogg" },
    { mimeType: "audio/mp4", ext: "m4a" },
    { mimeType: "audio/webm;codecs=opus", ext: "webm" },
    { mimeType: "audio/webm", ext: "webm" },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: "audio/ogg", ext: "ogg" };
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
      const { mimeType, ext } = pickAudioMime();
      const recorder = new MediaRecorder(stream, { mimeType });

      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      cancelledRef.current = false;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const shouldSend = !cancelledRef.current && chunksRef.current.length > 0;
        const cleanMime = mimeType.split(";")[0];
        const blob = new Blob(chunksRef.current, { type: cleanMime });
        cleanup();

        if (!shouldSend || blob.size === 0) return;

        setUploading(true);
        try {
          const file = new File([blob], `nota-voz-${Date.now()}.${ext}`, { type: cleanMime });
          const formData = new FormData();
          formData.append("file", file);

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
        } catch {
          alert("Error subiendo la nota de voz.");
        } finally {
          setUploading(false);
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
    cancelledRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    } else {
      cleanup();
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
