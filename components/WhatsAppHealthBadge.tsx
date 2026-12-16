"use client";

import { useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { tenantRequestHeaders } from "@/lib/tenantClient";

interface HealthResult {
  healthy: boolean;
  displayPhoneNumber?: string | null;
  verifiedName?: string | null;
  status?: string | null;
  qualityRating?: string | null;
  webhookUrl?: string | null;
  issues?: string[];
}

interface WhatsAppHealthBadgeProps {
  tenantId?: string;
  compact?: boolean;
}

export function WhatsAppHealthBadge({ tenantId, compact = false }: WhatsAppHealthBadgeProps) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<HealthResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCheck = async () => {
    if (!tenantId || checking) return;
    setChecking(true);
    setError(null);
    try {
      const headers = await tenantRequestHeaders(tenantId);
      const res = await fetch(
        `/api/channels/whatsapp/health?tenantId=${encodeURIComponent(tenantId)}`,
        { headers, cache: "no-store" }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "No se pudo consultar Meta.");
      } else {
        setResult(data);
      }
    } catch {
      setError("Error de red consultando Meta.");
    } finally {
      setChecking(false);
    }
  };

  if (compact) {
    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={handleCheck}
          disabled={checking}
          className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-container-low hover:border-primary/40 hover:text-primary px-2 py-0.5 text-[10px] font-medium text-on-surface-variant transition cursor-pointer disabled:opacity-50"
          title="Verificar estado real del número y token en Meta"
        >
          {checking ? (
            <RefreshCw className="size-2.5 animate-spin" />
          ) : (
            <Activity className="size-2.5" />
          )}
          <span>{checking ? "Verificando..." : "Probar Meta"}</span>
        </button>

        {error && <p className="text-[10px] text-rose-400">{error}</p>}

        {result && (
          <div
            className={`text-[10px] font-mono ${
              result.healthy ? "text-emerald-400" : "text-amber-300"
            }`}
            title={(result.issues || []).join(" | ") || "Conexión saludable"}
          >
            {result.healthy
              ? `OK · ${result.status || "CONNECTED"} (${result.qualityRating || "OK"})`
              : result.issues?.[0] || "Revisar configuración"}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleCheck}
          disabled={checking || !tenantId}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-container-low hover:border-primary/40 hover:text-primary px-3 py-1.5 text-xs font-semibold text-on-surface transition cursor-pointer disabled:opacity-50"
        >
          {checking ? (
            <RefreshCw className="size-3.5 animate-spin" />
          ) : (
            <Activity className="size-3.5 text-primary" />
          )}
          <span>{checking ? "Consultando Meta Graph API..." : "Verificar estado en Meta"}</span>
        </button>

        {result && (
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
              result.healthy
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                : "border-amber-500/30 bg-amber-500/10 text-amber-300"
            }`}
          >
            {result.healthy ? (
              <>
                <CheckCircle2 className="size-3" />
                <span>
                  {result.status || "CONNECTED"} · Calidad {result.qualityRating || "OK"}
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="size-3" />
                <span>Atención requerida</span>
              </>
            )}
          </span>
        )}
      </div>

      {error && (
        <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5">
          {error}
        </p>
      )}

      {result && (
        <div className="rounded-lg border border-line bg-background/60 p-3 text-xs space-y-1">
          {result.displayPhoneNumber && (
            <p className="text-on-surface">
              <strong>Número:</strong> {result.displayPhoneNumber}{" "}
              {result.verifiedName ? `(${result.verifiedName})` : ""}
            </p>
          )}
          {result.webhookUrl && (
            <p className="text-on-surface-variant font-mono text-[11px] truncate">
              Webhook: {result.webhookUrl}
            </p>
          )}
          {result.issues && result.issues.length > 0 && (
            <ul className="list-disc pl-4 text-amber-300 space-y-0.5 pt-1">
              {result.issues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
