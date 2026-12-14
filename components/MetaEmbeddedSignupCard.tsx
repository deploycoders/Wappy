"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { parseEmbeddedSignupMessage } from "@/lib/metaEmbeddedSignup";
import { tenantRequestHeaders } from "@/lib/tenantClient";

declare global {
  interface Window {
    FB?: {
      init: (params: {
        appId: string;
        autoLogAppEvents?: boolean;
        xfbml?: boolean;
        version: string;
      }) => void;
      login: (
        callback: (response: { authResponse?: { code?: string } }) => void,
        options: Record<string, unknown>
      ) => void;
    };
    fbAsyncInit?: () => void;
  }
}

interface MetaEmbeddedSignupCardProps {
  tenantId?: string;
  isConnected: boolean;
  connectedLabel?: string;
  onConnected: () => void;
}

const META_APP_ID = process.env.NEXT_PUBLIC_META_APP_ID || "";
const META_CONFIG_ID = process.env.NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID || "";

function loadFacebookSdk(appId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined") {
      reject(new Error("SDK disponible solo en navegador."));
      return;
    }

    if (window.FB) {
      window.FB.init({
        appId,
        autoLogAppEvents: true,
        xfbml: false,
        version: "v22.0",
      });
      resolve();
      return;
    }

    const existing = document.getElementById("facebook-jssdk");
    if (existing) {
      const check = setInterval(() => {
        if (window.FB) {
          clearInterval(check);
          window.FB.init({
            appId,
            autoLogAppEvents: true,
            xfbml: false,
            version: "v22.0",
          });
          resolve();
        }
      }, 150);
      setTimeout(() => {
        clearInterval(check);
        reject(new Error("Tiempo de espera agotado cargando el SDK de Facebook."));
      }, 10000);
      return;
    }

    window.fbAsyncInit = () => {
      window.FB?.init({
        appId,
        autoLogAppEvents: true,
        xfbml: false,
        version: "v22.0",
      });
      resolve();
    };

    const script = document.createElement("script");
    script.id = "facebook-jssdk";
    script.src = "https://connect.facebook.net/es_LA/sdk.js";
    script.async = true;
    script.defer = true;
    script.onerror = () =>
      reject(new Error("No se pudo cargar el SDK de Facebook. Revisa bloqueadores de anuncios."));
    document.body.appendChild(script);
  });
}

export function MetaEmbeddedSignupCard({
  tenantId,
  isConnected,
  connectedLabel,
  onConnected,
}: MetaEmbeddedSignupCardProps) {
  const isConfigured = Boolean(META_APP_ID && META_CONFIG_ID);
  const [status, setStatus] = useState<"idle" | "authorizing" | "linking" | "success">("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const sessionDataRef = useRef<{ phoneNumberId?: string; wabaId?: string }>({});
  const authCodeRef = useRef<string | null>(null);
  const submittingRef = useRef(false);

  const tryFinalizeConnection = async () => {
    const code = authCodeRef.current;
    const { phoneNumberId, wabaId } = sessionDataRef.current;
    if (!code || !phoneNumberId || !wabaId || !tenantId || submittingRef.current) return;

    submittingRef.current = true;
    setStatus("linking");
    setErrorMsg(null);

    try {
      const authHeaders = await tenantRequestHeaders(tenantId);
      const res = await fetch("/api/channels/whatsapp/embedded-signup", {
        method: "POST",
        headers: {
          ...authHeaders,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ code, wabaId, phoneNumberId }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.error || "No se pudo completar la vinculación con Meta.");
        setStatus("idle");
        return;
      }

      setStatus("success");
      setSuccessMsg(
        `Conectado: ${data.channel?.displayName || "WhatsApp Business"} (webhook suscrito automáticamente).`
      );
      onConnected();
    } catch (err: any) {
      setErrorMsg(err?.message || "Error de conexión al vincular WhatsApp.");
      setStatus("idle");
    } finally {
      submittingRef.current = false;
      authCodeRef.current = null;
      sessionDataRef.current = {};
    }
  };

  useEffect(() => {
    if (!isConfigured) return;

    const handleMessage = (event: MessageEvent) => {
      const parsed = parseEmbeddedSignupMessage(event.origin, event.data);
      if (!parsed) return;

      if (parsed.type === "FINISH") {
        sessionDataRef.current = {
          phoneNumberId: parsed.phoneNumberId,
          wabaId: parsed.wabaId,
        };
        void tryFinalizeConnection();
      } else if (parsed.type === "CANCEL") {
        setStatus("idle");
        setErrorMsg("Conexión cancelada antes de finalizar el registro en Meta.");
      } else if (parsed.type === "ERROR") {
        setStatus("idle");
        setErrorMsg(parsed.errorMessage);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConfigured, tenantId]);

  const handleStartEmbeddedSignup = async () => {
    if (!isConfigured || !tenantId) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    sessionDataRef.current = {};
    authCodeRef.current = null;
    submittingRef.current = false;
    setStatus("authorizing");

    try {
      await loadFacebookSdk(META_APP_ID);
      if (!window.FB) {
        throw new Error("El SDK de Facebook no quedó disponible.");
      }

      window.FB.login(
        (response) => {
          const code = response?.authResponse?.code;
          if (!code) {
            setStatus("idle");
            setErrorMsg("No se recibió autorización de Facebook. Intenta nuevamente.");
            return;
          }
          authCodeRef.current = code;
          void tryFinalizeConnection();
        },
        {
          config_id: META_CONFIG_ID,
          response_type: "code",
          override_default_response_type: true,
          extras: {
            setup: {},
            featureType: "",
            sessionInfoVersion: "3",
          },
        }
      );
    } catch (err: any) {
      setStatus("idle");
      setErrorMsg(err?.message || "No se pudo abrir la ventana de Facebook.");
    }
  };

  return (
    <div className="rounded-xl border border-line bg-ink/50 p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-on-surface">
              Conexión rápida con Facebook (Meta Business)
            </h3>
            {isConfigured ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                <ShieldCheck className="w-3 h-3" />
                Meta Partner activo
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                Activación Partner Meta
              </span>
            )}
          </div>
          <p className="text-xs text-on-surface-variant leading-relaxed">
            {isConfigured
              ? "Inicia sesión con tu cuenta de Facebook para seleccionar tu portafolio y vincular tu número de WhatsApp Business automáticamente."
              : "Inicia sesión con Facebook para conectar tu número sin copiar IDs ni tokens. Se activa automáticamente al habilitar el programa Tech Provider de Meta."}
          </p>
          {isConnected && connectedLabel && (
            <p className="text-[11px] text-primary flex items-center gap-1.5 pt-0.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Línea activa actual: {connectedLabel}</span>
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={handleStartEmbeddedSignup}
          disabled={!isConfigured || !tenantId || status === "authorizing" || status === "linking"}
          className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-white transition shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 bg-[#1877F2] hover:bg-[#166FE5] shadow-sm"
        >
          {status === "authorizing" || status === "linking" ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>
                {status === "authorizing"
                  ? "Esperando autorización..."
                  : "Vinculando WhatsApp..."}
              </span>
            </>
          ) : (
            <>
              <svg
                className="w-4 h-4 fill-current shrink-0"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.236 2.686.236v2.97h-1.513c-1.491 0-1.956.93-1.956 1.886v2.268h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z" />
              </svg>
              <span>
                {isConnected
                  ? "Reconectar con Facebook"
                  : "Conectar WhatsApp con Facebook"}
              </span>
              {isConfigured && <ExternalLink className="w-3.5 h-3.5 opacity-80" />}
            </>
          )}
        </button>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}
    </div>
  );
}
