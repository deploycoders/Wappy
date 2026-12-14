export const MAX_IMPORT_ROWS = 1000;

export interface CatalogImportRow {
  sku: string | null;
  name: string;
  description: string | null;
  category: string;
  price: number;
  compare_price: number | null;
  currency: string;
  stock_qty: number;
  stock_status: "in_stock" | "low_stock" | "out_of_stock";
  image_url: string | null;
  is_active: boolean;
}

export interface CatalogImportError {
  row: number;
  error: string;
}

export interface CatalogParseResult {
  valid: CatalogImportRow[];
  errors: CatalogImportError[];
}

/** Columnas oficiales de la plantilla descargable (en orden). */
export const CATALOG_TEMPLATE_HEADERS = [
  "SKU",
  "Nombre",
  "Descripción",
  "Categoría",
  "Precio",
  "Precio anterior",
  "Moneda",
  "Stock",
  "Imagen URL",
  "Activo",
] as const;

const FIELD_ALIASES: Record<string, string[]> = {
  sku: ["sku", "codigo", "cod", "referencia", "ref", "code"],
  name: ["nombre", "name", "producto", "servicio", "titulo", "articulo", "product"],
  description: ["descripcion", "description", "detalle", "detalles"],
  category: ["categoria", "category", "rubro", "linea", "tipo"],
  price: ["precio", "price", "costo", "valor", "pvp"],
  compare_price: ["precioanterior", "precioantes", "precio tachado", "preciotachado", "compareprice", "compare_price", "precionormal"],
  currency: ["moneda", "currency", "divisa"],
  stock: ["stock", "cantidad", "existencia", "existencias", "inventario", "qty", "stockqty", "stock_qty", "unidades"],
  image_url: ["imagen", "imagenurl", "image", "imageurl", "image_url", "foto", "urlimagen"],
  is_active: ["activo", "active", "isactive", "is_active", "disponible", "habilitado"],
};

function normalizeHeader(h: string): string {
  return h
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const ALIAS_LOOKUP: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    for (const a of aliases) map[normalizeHeader(a)] = field;
  }
  return map;
})();

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "");
}

export function parseLocalizedNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (isBlank(value)) return null;

  let s = String(value).trim().replace(/[^\d.,-]/g, "");
  if (!s || !/\d/.test(s)) return null;

  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");

  if (lastComma !== -1 && lastDot !== -1) {
    // El último separador es el decimal
    if (lastComma > lastDot) {
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    // Varias comas ("1,234,567") = separador de miles; una sola coma = decimal ("12,5")
    if (s.split(",").length > 2) {
      s = s.replace(/,/g, "");
    } else {
      s = s.replace(",", ".");
    }
  }

  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (isBlank(value)) return null;
  const s = String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
  if (["si", "s", "true", "1", "yes", "y", "activo", "x"].includes(s)) return true;
  if (["no", "n", "false", "0", "inactivo"].includes(s)) return false;
  return null;
}

function computeStockStatus(qty: number): CatalogImportRow["stock_status"] {
  return qty <= 0 ? "out_of_stock" : qty <= 5 ? "low_stock" : "in_stock";
}

function cleanText(v: unknown): string | null {
  if (isBlank(v)) return null;
  return String(v).trim();
}

/**
 * Convierte filas crudas (objetos con encabezados de Excel/CSV) en filas de catálogo
 * validadas. El número de fila reportado corresponde a la hoja (encabezado = fila 1).
 */
export function parseCatalogRows(rawRows: Record<string, unknown>[]): CatalogParseResult {
  const valid: CatalogImportRow[] = [];
  const errors: CatalogImportError[] = [];

  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    return { valid, errors: [{ row: 1, error: "El archivo no contiene filas de productos." }] };
  }

  if (rawRows.length > MAX_IMPORT_ROWS) {
    return {
      valid,
      errors: [
        {
          row: 1,
          error: `El archivo supera el máximo de ${MAX_IMPORT_ROWS} productos por importación. Divídelo en varios archivos.`,
        },
      ],
    };
  }

  // Detectar que exista al menos una columna de nombre reconocible
  const allHeaders = new Set<string>();
  for (const r of rawRows) for (const k of Object.keys(r || {})) allHeaders.add(k);
  const hasNameColumn = Array.from(allHeaders).some((h) => ALIAS_LOOKUP[normalizeHeader(h)] === "name");
  if (!hasNameColumn) {
    return {
      valid,
      errors: [
        {
          row: 1,
          error:
            'No se encontró la columna "Nombre". Descarga la plantilla y usa los mismos encabezados.',
        },
      ],
    };
  }

  const seenSkus = new Set<string>();

  rawRows.forEach((raw, index) => {
    const rowNumber = index + 2;

    // Mapear encabezados a campos canónicos
    const mapped: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(raw || {})) {
      const field = ALIAS_LOOKUP[normalizeHeader(key)];
      if (field && mapped[field] === undefined) mapped[field] = val;
    }

    const allBlank = Object.values(mapped).every(isBlank) && Object.values(raw || {}).every(isBlank);
    if (allBlank) return;

    const name = cleanText(mapped.name);
    if (!name) {
      errors.push({ row: rowNumber, error: "El nombre del producto es obligatorio." });
      return;
    }

    let price = 0;
    if (!isBlank(mapped.price)) {
      const p = parseLocalizedNumber(mapped.price);
      if (p === null || p < 0) {
        errors.push({ row: rowNumber, error: "El precio no es un número válido." });
        return;
      }
      price = p;
    }

    let comparePrice: number | null = null;
    if (!isBlank(mapped.compare_price)) {
      const cp = parseLocalizedNumber(mapped.compare_price);
      if (cp === null || cp < 0) {
        errors.push({ row: rowNumber, error: "El precio anterior no es un número válido." });
        return;
      }
      comparePrice = cp;
    }

    let stockQty = 0;
    if (!isBlank(mapped.stock)) {
      const q = parseLocalizedNumber(mapped.stock);
      if (q === null || q < 0) {
        errors.push({ row: rowNumber, error: "El stock no es un número válido." });
        return;
      }
      stockQty = Math.floor(q);
    }

    const rawSku = cleanText(mapped.sku);
    if (rawSku) {
      const key = rawSku.toLowerCase();
      if (seenSkus.has(key)) {
        errors.push({ row: rowNumber, error: `SKU duplicado en el archivo ("${rawSku}").` });
        return;
      }
      seenSkus.add(key);
    }

    const active = parseBoolean(mapped.is_active);

    valid.push({
      sku: rawSku,
      name,
      description: cleanText(mapped.description),
      category: cleanText(mapped.category) || "General",
      price,
      compare_price: comparePrice,
      currency: (cleanText(mapped.currency) || "USD").toUpperCase().slice(0, 8),
      stock_qty: stockQty,
      stock_status: computeStockStatus(stockQty),
      image_url: cleanText(mapped.image_url),
      is_active: active === null ? true : active,
    });
  });

  return { valid, errors };
}
