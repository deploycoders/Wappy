import { getSupabaseAdmin } from "@/lib/supabase";

export interface CatalogItem {
  id: string;
  tenant_id: string;
  sku?: string | null;
  name: string;
  description?: string | null;
  category: string;
  price: number;
  compare_price?: number | null;
  currency: string;
  stock_qty: number;
  stock_status: "in_stock" | "low_stock" | "out_of_stock";
  image_url?: string | null;
  specs?: Record<string, any>;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

const SPANISH_STOP_WORDS = new Set([
  "hola", "buenas", "buenos", "dias", "tardes", "noches", "quiero", "necesito",
  "busco", "tienen", "tiene", "precio", "precios", "cuanto", "cuesta", "vale",
  "valor", "disponible", "disponibilidad", "stock", "para", "como", "esta",
  "este", "esto", "estos", "estas", "algo", "unos", "unas", "sobre", "favor",
  "gracias", "puedo", "pueden", "hacer", "saber", "info", "informacion",
  "donde", "cuando", "porque", "pero", "tambien", "solo", "muy", "mas", "con",
  "sin", "por", "que", "del", "los", "las", "una", "uno", "hay",
]);

function extractSearchKeywords(query: string): string[] {
  const sanitized = query
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, " ")
    .trim();

  if (!sanitized) return [];

  const tokens = sanitized
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !SPANISH_STOP_WORDS.has(w));

  return Array.from(new Set(tokens)).slice(0, 5);
}

/**
 * Busca productos y servicios en el catálogo real del tenant.
 * Sanitiza la consulta para evitar errores de sintaxis en PostgREST, busca por palabras clave
 * y si no hay coincidencia exacta devuelve el catálogo activo general para referencia anti-alucinación.
 */
export async function searchCatalog(
  tenantId: string,
  query: string,
  limit: number = 10
): Promise<CatalogItem[]> {
  if (!tenantId) return [];

  const admin = getSupabaseAdmin();
  const keywords = extractSearchKeywords(query);

  try {
    if (keywords.length > 0) {
      const orFilters = keywords
        .flatMap((kw) => [
          `sku.ilike.%${kw}%`,
          `name.ilike.%${kw}%`,
          `category.ilike.%${kw}%`,
          `description.ilike.%${kw}%`,
        ])
        .join(",");

      const { data, error } = await admin
        .from("tenant_catalog")
        .select("*")
        .eq("tenant_id", tenantId)
        .eq("is_active", true)
        .or(orFilters)
        .order("stock_status", { ascending: true })
        .order("name", { ascending: true })
        .limit(limit);

      if (!error && data && data.length > 0) {
        return data as CatalogItem[];
      }
      if (error) {
        console.warn("[Catalog] Aviso en búsqueda por keywords, usando catálogo general:", error.message);
      }
    }

    // Fallback: devolver el catálogo activo del tenant para que la IA conozca lo que SÍ existe
    return await getAllActiveCatalog(tenantId, Math.max(limit, 15));
  } catch (err) {
    console.error("[Catalog] Excepción al buscar catálogo:", err);
    return [];
  }
}

/**
 * Obtiene todos los productos activos de un tenant (para catálogo general o fallback).
 */
export async function getAllActiveCatalog(
  tenantId: string,
  limit: number = 20
): Promise<CatalogItem[]> {
  if (!tenantId) return [];
  const admin = getSupabaseAdmin();

  try {
    const { data, error } = await admin
      .from("tenant_catalog")
      .select("*")
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .order("category", { ascending: true })
      .order("name", { ascending: true })
      .limit(limit);

    if (error) {
      console.error("[Catalog] Error cargando catálogo completo:", error);
      return [];
    }

    return (data as CatalogItem[]) || [];
  } catch (err) {
    console.error("[Catalog] Excepción:", err);
    return [];
  }
}

/**
 * Normaliza una URL de imagen para comparaciones consistentes.
 */
export function normalizeImageUrl(url?: string | null): string {
  return typeof url === "string" ? url.trim() : "";
}

function normalizeSpanishText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const NEGATIVE_PHOTO_PATTERNS = [
  /\bsin\s+(?:la\s+|las\s+)?(?:foto|fotos|imagen|imagenes)\b/,
  /\bno\s+(?:quiero|necesito|deseo|hace\s+falta|es\s+necesario|me\s+(?:mandes|envies|muestres|pases)|mandes|envies)\b/,
  /\bno\s*,?\s*gracias\b/,
  /\bsolo\s+(?:texto|el\s+precio|dime|info|informacion)\b/,
  /^(?:no|nop|nope|nah|ninguna|nada)\b/,
];

const EXPLICIT_PHOTO_REQUEST_PATTERNS = [
  /\b(?:foto|fotos|imagen|imagenes|fotografia|fotografias|catalogo\s+visual)\b/,
  /\bvolver\s+a\s+ver(?:l[oa]s?)?\b/,
  /\bver(?:l[oa]s?)?\s+(?:otra\s+vez|de\s+nuevo|nuevamente)\b/,
  /\b(?:muestrame|muestramel[oa]s?|ensename|ensenamel[oa]s?|mandamel[oa]s?|enviamel[oa]s?|pasamel[oa]s?)\b/,
  /\b(?:mandame|enviame|pasame)\s+(?:la|el|las|los)\b/,
  /\bquiero\s+ver(?:l[oa]s?|\s+el\s+producto|\s+la\s+foto)?\b/,
  /\bpuedo\s+ver(?:l[oa]s?|\s+el\s+producto|\s+la\s+foto)?\b/,
  /\bver\s+(?:el\s+producto|la\s+referencia|como\s+(?:es|se\s+ve|luce))\b/,
];

const BOT_OFFERED_PHOTO_PATTERN =
  /\b(?:foto|fotos|imagen|imagenes|volver\s+a\s+ver|ver(?:l[oa]s?)?\s+(?:de\s+nuevo|otra\s+vez|nuevamente)|ver\s+el\s+producto)\b/;

const AFFIRMATIVE_REPLY_PATTERN =
  /^(?:si|sii+|sip|claro|por\s+favor|porfa|dale|ok|okay|vale|bueno|de\s+acuerdo|listo|va|yes|mandala|mandalo|enviala|envialo|muestramela|muestramelo|si\s*,?\s*(?:por\s+favor|porfa|claro|dale|gracias|mandala|mandalo|enviala|envialo|quiero))(?:\b|[!.?,\s]|$)/;

/**
 * Determina si el cliente pidió explícitamente volver a ver la foto del producto
 * o respondió afirmativamente a una oferta previa del bot para reenviarla.
 */
export function shouldAllowProductPhotoResend(
  latestClientMessage: string,
  lastBotTextMessage?: string | null
): boolean {
  const clientNorm = normalizeSpanishText(latestClientMessage || "");
  if (!clientNorm) return false;

  if (NEGATIVE_PHOTO_PATTERNS.some((re) => re.test(clientNorm))) {
    return false;
  }

  if (EXPLICIT_PHOTO_REQUEST_PATTERNS.some((re) => re.test(clientNorm))) {
    return true;
  }

  const botNorm = normalizeSpanishText(lastBotTextMessage || "");
  const botOfferedPhoto =
    Boolean(botNorm) &&
    botNorm.includes("?") &&
    BOT_OFFERED_PHOTO_PATTERN.test(botNorm);

  if (botOfferedPhoto && AFFIRMATIVE_REPLY_PATTERN.test(clientNorm)) {
    return true;
  }

  return false;
}

/**
 * Filtra los productos candidatos para envío de imagen:
 * - Si la foto nunca se envió en este chat, permite enviarla (primera vez).
 * - Si ya se envió antes en este chat, solo permite reenviarla si el cliente lo pidió o confirmó.
 */
export function filterCatalogProductsForPhotoSend<
  T extends { image_url?: string | null }
>(
  products: T[],
  sentImageUrls: ReadonlySet<string>,
  latestClientMessage: string,
  lastBotTextMessage?: string | null
): T[] {
  const allowResend = shouldAllowProductPhotoResend(
    latestClientMessage,
    lastBotTextMessage
  );

  return products.filter((prod) => {
    const imgUrl = normalizeImageUrl(prod.image_url);
    if (!imgUrl || !/^https?:\/\//i.test(imgUrl)) return false;

    const alreadySent = sentImageUrls.has(imgUrl);
    if (!alreadySent) return true;

    return allowResend;
  });
}

/**
 * Formatea una lista de productos para ser inyectada en el System Prompt de IA.
 * Si el tenant no tiene productos cargados aún, retorna cadena vacía para que opere con FAQs/Reglas.
 */
export function formatCatalogForPrompt(
  items: CatalogItem[],
  sentImageUrls?: ReadonlySet<string>
): string {
  if (!items || items.length === 0) {
    return "";
  }

  const lines = items.map((item, idx) => {
    const stockDesc =
      item.stock_status === "out_of_stock" || item.stock_qty <= 0
        ? "AGOTADO / SIN STOCK"
        : item.stock_status === "low_stock"
        ? `POCAS UNIDADES (${item.stock_qty} disp.)`
        : `EN STOCK (${item.stock_qty} disp.)`;

    const skuPart = item.sku ? `[SKU: ${item.sku}]` : "";
    const normalizedImg = normalizeImageUrl(item.image_url);
    const photoPart = normalizedImg
      ? sentImageUrls?.has(normalizedImg)
        ? " [FOTO YA ENVIADA EN ESTE CHAT]"
        : " [FOTO DISPONIBLE - AÚN NO ENVIADA]"
      : "";
    const comparePart =
      item.compare_price && item.compare_price > item.price
        ? ` (Antes: ${item.currency} ${item.compare_price})`
        : "";

    return `${idx + 1}. [ID: ${item.id}] ${skuPart} ${item.name} - ${item.currency} ${item.price.toFixed(2)}${comparePart} | Estado: ${stockDesc} | Categoría: ${item.category}${photoPart}${
      item.description ? ` | Descripción: ${item.description}` : ""
    }`;
  });

  return `=== BASE DE CONOCIMIENTO: PRODUCTOS Y PRECIOS REALES DEL NEGOCIO ===\n${lines.join(
    "\n"
  )}\n\nREGLA ESTRICTA ANTI-ALUCINACIÓN:
- Usa ÚNICAMENTE los productos, modelos, SKUs y precios listados arriba.
- Si el cliente pregunta por un artículo que NO figura en esta lista o figura como AGOTADO, infórmale con total transparencia y honestidad que actualmente no está disponible o que no se maneja, y ofrece alternativas de la lista si aplican.
- NUNCA inventes precios, descuentos, especificaciones no mencionadas ni existencias fantasmas.`;
}
