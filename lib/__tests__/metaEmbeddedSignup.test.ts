import { describe, expect, it, vi } from "vitest";
import {
  completeEmbeddedSignupOnMeta,
  isAllowedMetaOrigin,
  parseEmbeddedSignupMessage,
  resolveChannelDisplayName,
  sanitizeMetaCredential,
} from "@/lib/metaEmbeddedSignup";

describe("sanitizeMetaCredential", () => {
  it("elimina caracteres Unicode invisibles de Meta y espacios", () => {
    expect(sanitizeMetaCredential(" 1559888407215044\u2069 \n")).toBe("1559888407215044");
    expect(sanitizeMetaCredential("\u200BEAA123\uFEFF456 ")).toBe("EAA123456");
  });

  it("retorna cadena vacía para valores nulos o vacíos", () => {
    expect(sanitizeMetaCredential(null)).toBe("");
    expect(sanitizeMetaCredential(undefined)).toBe("");
    expect(sanitizeMetaCredential("   ")).toBe("");
  });
});

describe("isAllowedMetaOrigin", () => {
  it("acepta únicamente orígenes HTTPS oficiales de facebook.com", () => {
    expect(isAllowedMetaOrigin("https://www.facebook.com")).toBe(true);
    expect(isAllowedMetaOrigin("https://web.facebook.com")).toBe(true);
    expect(isAllowedMetaOrigin("https://business.facebook.com")).toBe(true);
    expect(isAllowedMetaOrigin("https://facebook.com")).toBe(true);
  });

  it("rechaza orígenes falsos, HTTP plano o vacíos", () => {
    expect(isAllowedMetaOrigin("https://evil-facebook.com")).toBe(false);
    expect(isAllowedMetaOrigin("https://facebook.com.evil.test")).toBe(false);
    expect(isAllowedMetaOrigin("http://www.facebook.com")).toBe(false);
    expect(isAllowedMetaOrigin("")).toBe(false);
  });
});

describe("parseEmbeddedSignupMessage", () => {
  it("parsea FINISH desde JSON string y sanitiza IDs con bidi invisible", () => {
    const raw = JSON.stringify({
      type: "WA_EMBEDDED_SIGNUP",
      event: "FINISH",
      data: {
        phone_number_id: "1511301235402310\u2069",
        waba_id: " 1621803689715293 ",
      },
    });

    expect(parseEmbeddedSignupMessage("https://www.facebook.com", raw)).toEqual({
      type: "FINISH",
      phoneNumberId: "1511301235402310",
      wabaId: "1621803689715293",
    });
  });

  it("parsea CANCEL con current_step y ERROR con error_message", () => {
    expect(
      parseEmbeddedSignupMessage("https://business.facebook.com", {
        type: "WA_EMBEDDED_SIGNUP",
        event: "CANCEL",
        data: { current_step: "PHONE_VERIFICATION" },
      })
    ).toEqual({
      type: "CANCEL",
      currentStep: "PHONE_VERIFICATION",
    });

    expect(
      parseEmbeddedSignupMessage("https://www.facebook.com", {
        type: "WA_EMBEDDED_SIGNUP",
        event: "ERROR",
        data: { error_message: "User denied permissions" },
      })
    ).toEqual({
      type: "ERROR",
      errorMessage: "User denied permissions",
    });
  });

  it("ignora orígenes ajenos a facebook.com o mensajes de otro tipo", () => {
    const payload = JSON.stringify({
      type: "WA_EMBEDDED_SIGNUP",
      event: "FINISH",
      data: { phone_number_id: "123", waba_id: "456" },
    });
    expect(parseEmbeddedSignupMessage("https://evil-facebook.com", payload)).toBeNull();
    expect(
      parseEmbeddedSignupMessage("https://www.facebook.com", { type: "OTHER_EVENT" })
    ).toBeNull();
  });
});

describe("resolveChannelDisplayName", () => {
  it("combina verified_name y display_phone_number cuando existen", () => {
    expect(
      resolveChannelDisplayName({
        verified_name: "Wappypm JM INC",
        display_phone_number: "+58 412-6744717",
      })
    ).toBe("Wappypm JM INC (+58 412-6744717)");
  });

  it("usa fallback cuando Meta no devuelve metadatos", () => {
    expect(resolveChannelDisplayName(null, "WhatsApp Ventas")).toBe("WhatsApp Ventas");
    expect(resolveChannelDisplayName(null)).toBe("WhatsApp Business");
  });
});

describe("completeEmbeddedSignupOnMeta", () => {
  it("intercambia code por token, suscribe webhook y registra el número si llega PENDING", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (url.includes("/oauth/access_token")) {
        return new Response(JSON.stringify({ access_token: "EAA_NEW_TOKEN_123" }), {
          status: 200,
        });
      }
      if (url.includes("/1621803689715293/subscribed_apps") && init?.method === "POST") {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      if (url.includes("/1511301235402310?fields=")) {
        return new Response(
          JSON.stringify({
            id: "1511301235402310",
            display_phone_number: "+58 412-6744717",
            verified_name: "Clinica Sonrisa",
            status: "PENDING",
          }),
          { status: 200 }
        );
      }
      if (url.includes("/1511301235402310/register") && init?.method === "POST") {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: "Unexpected URL" } }), {
        status: 404,
      });
    });

    const result = await completeEmbeddedSignupOnMeta({
      code: "AQ_CODE_TEST",
      wabaId: "1621803689715293\u2069",
      phoneNumberId: "1511301235402310\u2069",
      appId: "1829142954442161",
      appSecret: "secret_123",
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    expect(result).toEqual({
      accessToken: "EAA_NEW_TOKEN_123",
      displayName: "Clinica Sonrisa (+58 412-6744717)",
      displayPhoneNumber: "+58 412-6744717",
      verifiedName: "Clinica Sonrisa",
      registeredNow: true,
      webhookSubscribed: true,
    });
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });
});
