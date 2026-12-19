import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: vi.fn(),
}));

import {
  formatOwnerWhatsAppAlert,
  resolveOwnerAlertPhone,
  shouldTriggerImportantOwnerAlert,
} from "../ownerAlerts";
import { extractCleanReply } from "../ai";

describe("resolveOwnerAlertPhone", () => {
  it("prioriza handoffAlertPhone cuando es válido y distinto al cliente", () => {
    expect(
      resolveOwnerAlertPhone({
        handoffAlertPhone: "+58 412-1234567",
        dailyReportPhone: "+58 414-9999999",
        clientPhone: "+584241111111",
      })
    ).toBe("584121234567");
  });

  it("usa dailyReportPhone como respaldo cuando handoffAlertPhone está vacío", () => {
    expect(
      resolveOwnerAlertPhone({
        handoffAlertPhone: "",
        dailyReportPhone: "+58 414-9999999",
        clientPhone: "+584241111111",
      })
    ).toBe("584149999999");
  });

  it("evita autoenviarse alertas si el número coincide con el del cliente", () => {
    expect(
      resolveOwnerAlertPhone({
        handoffAlertPhone: "+584121234567",
        dailyReportPhone: "+584149999999",
        clientPhone: "584121234567",
      })
    ).toBe("584149999999");

    expect(
      resolveOwnerAlertPhone({
        handoffAlertPhone: "+584121234567",
        dailyReportPhone: null,
        clientPhone: "+58 412 123 4567",
      })
    ).toBeNull();
  });

  it("devuelve null si no hay ningún número válido", () => {
    expect(
      resolveOwnerAlertPhone({
        handoffAlertPhone: "123",
        dailyReportPhone: "",
        clientPhone: "+584241111111",
      })
    ).toBeNull();
  });
});

describe("shouldTriggerImportantOwnerAlert", () => {
  it("no duplica alerta cuando requestHandoff ya es true", () => {
    const res = shouldTriggerImportantOwnerAlert({
      requestHandoff: true,
      notifyOwner: true,
      ownerAlertReason: "Quiere hablar con un asesor",
      suggestedTags: ["urgent"],
    });
    expect(res.shouldNotify).toBe(false);
  });

  it("dispara alerta cuando la IA marca notifyOwner=true", () => {
    const res = shouldTriggerImportantOwnerAlert({
      requestHandoff: false,
      notifyOwner: true,
      ownerAlertReason: "Cliente envió comprobante de pago",
      ownerAlertSeverity: "alta",
    });
    expect(res).toEqual({
      shouldNotify: true,
      severity: "alta",
      reason: "Cliente envió comprobante de pago",
    });
  });

  it("dispara alerta determinística por urgencia, cierre, soporte o mayoreo/VIP", () => {
    expect(
      shouldTriggerImportantOwnerAlert({
        requestHandoff: false,
        suggestedTags: ["urgent"],
      })
    ).toMatchObject({ shouldNotify: true, severity: "alta" });

    expect(
      shouldTriggerImportantOwnerAlert({
        requestHandoff: false,
        conversationStage: "cerrado",
      })
    ).toMatchObject({ shouldNotify: true, severity: "alta" });

    expect(
      shouldTriggerImportantOwnerAlert({
        requestHandoff: false,
        detectedIntent: "soporte",
      })
    ).toMatchObject({ shouldNotify: true, severity: "alta" });

    expect(
      shouldTriggerImportantOwnerAlert({
        requestHandoff: false,
        detectedIntent: "mayoreo_negociacion",
      })
    ).toMatchObject({ shouldNotify: true, severity: "media" });
  });

  it("permanece en silencio para consultas normales de catálogo o saludos", () => {
    expect(
      shouldTriggerImportantOwnerAlert({
        requestHandoff: false,
        notifyOwner: false,
        detectedIntent: "consulta_producto",
        conversationStage: "interesado",
        suggestedTags: ["proposal"],
      }).shouldNotify
    ).toBe(false);
  });
});

describe("formatOwnerWhatsAppAlert & extractCleanReply", () => {
  it("formatea el mensaje de WhatsApp con prioridad, motivo y enlace al chat", () => {
    const text = formatOwnerWhatsAppAlert(
      {
        tenantId: "t1",
        conversationId: "conv-123",
        contactName: "María Pérez",
        contactPhone: "+584121112233",
        category: "handoff",
        severity: "alta",
        title: "Cliente requiere asistencia humana",
        reason: "Solicitó hablar con el dueño por un pedido grande",
        clientInterest: "Compra al mayoreo",
        summary: "Quiere cotizar 50 unidades con entrega esta semana.",
        recommendedAction: "Contactar en menos de 10 minutos.",
        companyName: "Ferretería Norte",
      },
      "https://crm.ejemplo.com"
    );

    expect(text).toContain("Cliente requiere asistencia humana — Ferretería Norte");
    expect(text).toContain("María Pérez (+584121112233)");
    expect(text).toContain("🔴 ALTA");
    expect(text).toContain("https://crm.ejemplo.com/chat?id=conv-123");
  });

  it("parsea notifyOwner, ownerAlertReason y ownerAlertSeverity en extractCleanReply", () => {
    const raw = JSON.stringify({
      replyText: "Recibido, ya le paso tu comprobante al equipo para validarlo.",
      requestHandoff: false,
      notifyOwner: true,
      ownerAlertReason: "Cliente envió comprobante de transferencia",
      ownerAlertSeverity: "alta",
      detectedIntent: "cierre_apartado",
    });

    const parsed = extractCleanReply(raw);
    expect(parsed.notifyOwner).toBe(true);
    expect(parsed.ownerAlertReason).toBe("Cliente envió comprobante de transferencia");
    expect(parsed.ownerAlertSeverity).toBe("alta");
  });
});
