"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { tenantRequestHeaders } from "@/lib/tenantClient";

interface TenantAlertData {
  quotaStatus: "ok" | "warning" | "exceeded";
  quotaPct: number;
  used: number;
  limit: number;
  subscription: {
    status: "active" | "expiring" | "expired" | "none";
    daysRemaining: number | null;
    label: string;
  };
}

export function TenantAlertBanner({ tenantId }: { tenantId?: string }) {
  const [alertData, setAlertData] = useState<TenantAlertData | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!tenantId) return;
    setDismissed(false);

    let cancelled = false;
    async function loadAlerts() {
      try {
        const headers = await tenantRequestHeaders(tenantId);
        const res = await fetch("/api/tenants/alerts", { headers, cache: "no-store" });
        const data = await res.json();
        if (!cancelled && res.ok && data.success) {
          setAlertData(data);
        }
      } catch {
        // Silencioso
      }
    }

    loadAlerts();
    return () => {
      cancelled = true;
    };
  }, [tenantId]);

  if (!alertData || dismissed) return null;

  const hasQuotaAlert = alertData.quotaStatus !== "ok";
  const hasSubAlert =
    alertData.subscription.status === "expiring" || alertData.subscription.status === "expired";

  if (!hasQuotaAlert && !hasSubAlert) return null;

  const isCritical =
    alertData.quotaStatus === "exceeded" || alertData.subscription.status === "expired";

  const messages: string[] = [];
  if (alertData.quotaStatus === "exceeded") {
    messages.push(
      `Límite mensual alcanzado (${alertData.used}/${alertData.limit} respuestas IA): el bot está pausado y solo se puede responder de forma manual.`
    );
  } else if (alertData.quotaStatus === "warning") {
    messages.push(
      `Has consumido el ${alertData.quotaPct}% de tu cuota mensual de IA (${alertData.used}/${alertData.limit} respuestas).`
    );
  }

  if (alertData.subscription.status === "expired") {
    messages.push("Tu suscripción está vencida. Contacta a soporte para renovarla.");
  } else if (alertData.subscription.status === "expiring") {
    messages.push(`Tu suscripción ${alertData.subscription.label.toLowerCase()}.`);
  }

  return (
    <div
      className={`mx-4 mt-3 sm:mx-6 lg:mx-8 flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
        isCritical
          ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
          : "border-amber-500/35 bg-amber-500/10 text-amber-200"
      }`}
    >
      <div className="flex items-start gap-2 min-w-0">
        <AlertTriangle className="size-4 shrink-0 mt-0.5" />
        <p className="leading-relaxed">{messages.join(" · ")}</p>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Cerrar aviso"
        className="p-0.5 opacity-70 hover:opacity-100 transition shrink-0 cursor-pointer"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
