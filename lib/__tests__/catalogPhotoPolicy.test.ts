import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: vi.fn(),
}));

import {
  CatalogItem,
  filterCatalogProductsForPhotoSend,
  formatCatalogForPrompt,
  shouldAllowProductPhotoResend,
} from "../catalog";

const makeItem = (overrides: Partial<CatalogItem>): CatalogItem => ({
  id: "prod-1",
  tenant_id: "tenant-1",
  name: "Taladro Percutor 18V",
  category: "Herramientas",
  price: 120,
  currency: "USD",
  stock_qty: 10,
  stock_status: "in_stock",
  image_url: "https://example.com/taladro.jpg",
  is_active: true,
  ...overrides,
});

describe("formatCatalogForPrompt — estado de fotos enviadas", () => {
  it("marca fotos no enviadas como [FOTO DISPONIBLE - AÚN NO ENVIADA]", () => {
    const prompt = formatCatalogForPrompt([makeItem({})], new Set());
    expect(prompt).toContain("[FOTO DISPONIBLE - AÚN NO ENVIADA]");
    expect(prompt).not.toContain("[FOTO YA ENVIADA EN ESTE CHAT]");
  });

  it("marca fotos ya enviadas en la conversación como [FOTO YA ENVIADA EN ESTE CHAT]", () => {
    const sent = new Set(["https://example.com/taladro.jpg"]);
    const prompt = formatCatalogForPrompt([makeItem({})], sent);
    expect(prompt).toContain("[FOTO YA ENVIADA EN ESTE CHAT]");
    expect(prompt).not.toContain("[FOTO DISPONIBLE - AÚN NO ENVIADA]");
  });

  it("no agrega marcador de foto a productos sin image_url", () => {
    const prompt = formatCatalogForPrompt([makeItem({ image_url: null })], new Set());
    expect(prompt).not.toContain("FOTO");
  });
});

describe("shouldAllowProductPhotoResend", () => {
  it("devuelve false ante consultas normales de seguimiento sobre el producto", () => {
    expect(shouldAllowProductPhotoResend("¿Cuánto cuesta el taladro?")).toBe(false);
    expect(shouldAllowProductPhotoResend("¿Tienen stock disponible y garantía?")).toBe(false);
    expect(shouldAllowProductPhotoResend("¿Hacen envíos a Caracas?")).toBe(false);
  });

  it("devuelve true cuando el cliente pide explícitamente volver a ver la foto o producto", () => {
    expect(shouldAllowProductPhotoResend("¿Me puedes mandar la foto otra vez?")).toBe(true);
    expect(shouldAllowProductPhotoResend("Quiero volver a ver el producto")).toBe(true);
    expect(shouldAllowProductPhotoResend("Muéstramelo de nuevo por favor")).toBe(true);
    expect(shouldAllowProductPhotoResend("Envíame la imagen")).toBe(true);
  });

  it("devuelve true cuando el bot ofreció reenviar la foto y el cliente responde afirmativamente", () => {
    const botPrompt = "El taladro cuesta USD 120 y tiene 1 año de garantía. ¿Quieres volver a ver la foto?";
    expect(shouldAllowProductPhotoResend("Sí", botPrompt)).toBe(true);
    expect(shouldAllowProductPhotoResend("Si por favor", botPrompt)).toBe(true);
    expect(shouldAllowProductPhotoResend("Claro, dale", botPrompt)).toBe(true);
    expect(shouldAllowProductPhotoResend("Ok", botPrompt)).toBe(true);
  });

  it("devuelve false si el cliente responde 'sí' pero el bot NO ofreció reenviar la foto", () => {
    const botPrompt = "El taladro cuesta USD 120. ¿Deseas apartar una unidad?";
    expect(shouldAllowProductPhotoResend("Sí", botPrompt)).toBe(false);
    expect(shouldAllowProductPhotoResend("Claro", botPrompt)).toBe(false);
  });

  it("devuelve false cuando el cliente rechaza ver fotos", () => {
    const botPrompt = "¿Te gustaría volver a ver la foto del producto?";
    expect(shouldAllowProductPhotoResend("No gracias", botPrompt)).toBe(false);
    expect(shouldAllowProductPhotoResend("No hace falta la foto, solo el precio", botPrompt)).toBe(false);
    expect(shouldAllowProductPhotoResend("Sin foto, dime si hay stock", botPrompt)).toBe(false);
  });
});

describe("filterCatalogProductsForPhotoSend", () => {
  const prodA = makeItem({ id: "a", image_url: "https://example.com/a.jpg" });
  const prodB = makeItem({ id: "b", name: "Sierra Circular", image_url: "https://example.com/b.jpg" });

  it("permite enviar la foto la primera vez que se consulta el producto", () => {
    const result = filterCatalogProductsForPhotoSend(
      [prodA],
      new Set(),
      "Hola, info del taladro"
    );
    expect(result.map((p) => p.id)).toEqual(["a"]);
  });

  it("suprime la foto si ya se envió antes y el cliente solo hace otra pregunta", () => {
    const sent = new Set(["https://example.com/a.jpg"]);
    const result = filterCatalogProductsForPhotoSend(
      [prodA],
      sent,
      "¿Y qué accesorios incluye el taladro?"
    );
    expect(result).toEqual([]);
  });

  it("permite enviar foto de un producto nuevo (B) aunque otro producto (A) ya se haya enviado", () => {
    const sent = new Set(["https://example.com/a.jpg"]);
    const result = filterCatalogProductsForPhotoSend(
      [prodA, prodB],
      sent,
      "¿Y también tienen sierra circular?"
    );
    expect(result.map((p) => p.id)).toEqual(["b"]);
  });

  it("permite reenviar foto ya enviada cuando el cliente confirma o pide verla de nuevo", () => {
    const sent = new Set(["https://example.com/a.jpg"]);
    const result = filterCatalogProductsForPhotoSend(
      [prodA],
      sent,
      "Sí, por favor",
      "Tiene 1 año de garantía. ¿Deseas volver a ver la foto?"
    );
    expect(result.map((p) => p.id)).toEqual(["a"]);
  });
});
