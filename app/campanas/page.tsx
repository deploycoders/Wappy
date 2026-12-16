"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Megaphone,
  RefreshCw,
  Send,
  Tag,
  Users,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { tenantRequestHeaders } from "@/lib/tenantClient";
import { CRM_TAGS } from "@/lib/tags";

interface AudienceContact {
  id: string;
  name: string | null;
  phone: string;
}

interface MetaTemplate {
  name: string;
  language: string;
  status: string;
  category?: string;
}

interface BroadcastReport {
  totalTargeted: number;
  sentCount: number;
  failedCount: number;
  details: Array<{ name: string; phone: string; status: "sent" | "failed"; error?: string }>;
}

export default function CampanasPage() {
  const { activeTenant } = useAuth();
  const [selectedTag, setSelectedTag] = useState<string>("all");
  const [audienceCount, setAudienceCount] = useState<number>(0);
  const [audienceSample, setAudienceSample] = useState<AudienceContact[]>([]);
  const [loadingAudience, setLoadingAudience] = useState<boolean>(false);

  const [templates, setTemplates] = useState<MetaTemplate[]>([]);
  const [templateName, setTemplateName] = useState<string>("");
  const [languageCode, setLanguageCode] = useState<string>("es");
  const [bodyParam1, setBodyParam1] = useState<string>("");

  const [sending, setSending] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<BroadcastReport | null>(null);

  useEffect(() => {
    if (!activeTenant?.id) return;

    async function loadTemplates() {
      try {
        const headers = await tenantRequestHeaders(activeTenant!.id);
        const res = await fetch("/api/templates", { headers, cache: "no-store" });
        const data = await res.json();
        const approved = (data.templates || []).filter(
          (t: MetaTemplate) => String(t.status || "").toUpperCase() === "APPROVED"
        );
        setTemplates(approved);
        if (approved.length > 0 && !templateName) {
          setTemplateName(approved[0].name);
          setLanguageCode(approved[0].language || "es");
        }
      } catch {
        // Silencioso si Meta no devolvió plantillas
      }
    }

    loadTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenant?.id]);

  useEffect(() => {
    if (!activeTenant?.id) return;

    async function loadAudience() {
      setLoadingAudience(true);
      try {
        const headers = await tenantRequestHeaders(activeTenant!.id);
        const res = await fetch(
          `/api/campaigns/broadcast?tagId=${encodeURIComponent(selectedTag)}`,
          { headers, cache: "no-store" }
        );
        const data = await res.json();
        if (res.ok && data.success) {
          setAudienceCount(data.count || 0);
          setAudienceSample(data.sample || []);
        }
      } finally {
        setLoadingAudience(false);
      }
    }

    loadAudience();
  }, [activeTenant?.id, selectedTag]);

  const handleLaunchBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTenant?.id || !templateName.trim() || audienceCount === 0) return;

    if (
      !confirm(
        `¿Enviar la plantilla "${templateName.trim()}" a ${audienceCount} contacto(s) de ${activeTenant.name}?`
      )
    ) {
      return;
    }

    setSending(true);
    setErrorMsg(null);
    setReport(null);

    try {
      const authHeaders = await tenantRequestHeaders(activeTenant.id);
      const res = await fetch("/api/campaigns/broadcast", {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          tagId: selectedTag,
          templateName: templateName.trim(),
          languageCode: languageCode.trim() || "es",
          bodyParam1: bodyParam1.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.error || "No se pudo ejecutar la campaña.");
        return;
      }
      setReport({
        totalTargeted: data.totalTargeted,
        sentCount: data.sentCount,
        failedCount: data.failedCount,
        details: data.details || [],
      });
    } catch (err: any) {
      setErrorMsg(err?.message || "Error de conexión al lanzar campaña.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-on-surface p-4 sm:p-6 lg:px-8 space-y-6">
      <header className="border-b border-line pb-5">
        <div className="flex items-center gap-2.5">
          <span className="p-2 rounded-xl bg-primary/15 text-primary border border-primary/25">
            <Megaphone className="w-5 h-5" />
          </span>
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-on-surface">
              Campañas y Difusiones WhatsApp
            </h1>
            <p className="text-xs sm:text-sm text-on-surface-variant mt-0.5">
              Envía plantillas aprobadas por Meta a contactos segmentados por etiquetas del Kanban.
            </p>
          </div>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Configuración de campaña */}
        <form
          onSubmit={handleLaunchBroadcast}
          className="lg:col-span-2 rounded-xl border border-line bg-panel p-5 space-y-5"
        >
          {/* 1. Segmento */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-primary" />
              1. Selecciona el segmento (Etiqueta Kanban)
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedTag("all")}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                  selectedTag === "all"
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-line bg-background text-on-surface-variant hover:text-on-surface"
                }`}
              >
                Todos los contactos
              </button>
              {CRM_TAGS.map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => setSelectedTag(tag.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    selectedTag === tag.id
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-line bg-background text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  {tag.name}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Plantilla Meta */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2 space-y-1.5">
              <label className="text-xs font-semibold text-on-surface block">
                2. Plantilla aprobada en Meta *
              </label>
              {templates.length > 0 ? (
                <select
                  value={templateName}
                  onChange={(e) => {
                    const name = e.target.value;
                    setTemplateName(name);
                    const found = templates.find((t) => t.name === name);
                    if (found?.language) setLanguageCode(found.language);
                  }}
                  className="w-full rounded-lg border border-line bg-background px-3 py-2 text-xs text-on-surface font-mono outline-none focus:border-primary"
                >
                  {templates.map((t) => (
                    <option key={`${t.name}-${t.language}`} value={t.name}>
                      {t.name} ({t.language})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="Ej: promocion_mensual o seguimiento_comercial"
                  className="w-full rounded-lg border border-line bg-background px-3 py-2 text-xs text-on-surface font-mono outline-none focus:border-primary"
                />
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-on-surface block">
                Idioma
              </label>
              <input
                type="text"
                value={languageCode}
                onChange={(e) => setLanguageCode(e.target.value)}
                placeholder="es"
                className="w-full rounded-lg border border-line bg-background px-3 py-2 text-xs text-on-surface font-mono outline-none focus:border-primary"
              />
            </div>
          </div>

          {/* 3. Variable opcional */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-on-surface block">
              Variable opcional para {"{{1}}"} (si la plantilla tiene parámetro)
            </label>
            <input
              type="text"
              value={bodyParam1}
              onChange={(e) => setBodyParam1(e.target.value)}
              placeholder="Ej: {nombre} (se reemplaza por el nombre de cada contacto)"
              className="w-full rounded-lg border border-line bg-background px-3 py-2 text-xs text-on-surface outline-none focus:border-primary"
            />
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-line">
            <span className="text-[11px] text-on-surface-variant">
              Máximo 50 contactos por lote para proteger la calidad de tu línea Meta.
            </span>
            <button
              type="submit"
              disabled={sending || !templateName.trim() || audienceCount === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-on-primary hover:opacity-90 transition disabled:opacity-40 cursor-pointer"
            >
              {sending ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Enviando campaña...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>Enviar a {audienceCount} contacto(s)</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Audiencia */}
        <aside className="rounded-xl border border-line bg-panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-on-surface flex items-center gap-2">
              <Users className="w-4 h-4 text-primary" />
              Audiencia objetivo
            </h2>
            <span className="text-xs font-bold font-mono text-primary">
              {loadingAudience ? "..." : `${audienceCount} contactos`}
            </span>
          </div>

          {loadingAudience ? (
            <p className="text-xs text-on-surface-variant">Cargando contactos...</p>
          ) : audienceSample.length === 0 ? (
            <p className="text-xs text-on-surface-variant">
              No hay contactos con esa etiqueta todavía.
            </p>
          ) : (
            <ul className="space-y-2 max-h-64 overflow-y-auto">
              {audienceSample.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-line/70 bg-background/60 px-3 py-2 text-xs"
                >
                  <span className="font-medium text-on-surface truncate">
                    {c.name || "Sin nombre"}
                  </span>
                  <span className="font-mono text-[11px] text-on-surface-variant shrink-0">
                    {c.phone}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      {/* Reporte de entrega */}
      {report && (
        <section className="rounded-xl border border-line bg-panel p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-on-surface flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Resultado del envío
            </h3>
            <div className="flex items-center gap-3 text-xs font-mono">
              <span className="text-emerald-400">Enviados: {report.sentCount}</span>
              <span className="text-rose-400">Fallidos: {report.failedCount}</span>
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-line/60 text-xs">
            {report.details.map((d, i) => (
              <div key={i} className="py-2 flex items-center justify-between gap-3">
                <div>
                  <span className="font-medium text-on-surface">{d.name}</span>{" "}
                  <span className="font-mono text-on-surface-variant">({d.phone})</span>
                </div>
                <span
                  className={
                    d.status === "sent"
                      ? "text-emerald-400 font-semibold"
                      : "text-rose-400 text-[11px]"
                  }
                >
                  {d.status === "sent" ? "Enviado" : d.error || "Fallido"}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
