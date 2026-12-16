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
 * Formatea una lista de productos para ser inyectada en el System Prompt de IA.
 * Si el tenant no tiene productos cargados aún, retorna cadena vacía para que opere con FAQs/Reglas.
 */
export function formatCatalogForPrompt(items: CatalogItem[]): string {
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
    const photoPart = item.image_url ? " [FOTO DISPONIBLE]" : "";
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
