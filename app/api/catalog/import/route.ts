import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getTenantContext, isTenantAdmin } from "@/lib/tenant";
import {
  CatalogImportRow,
  MAX_IMPORT_ROWS,
  parseLocalizedNumber,
} from "@/lib/catalogImport";

const BATCH_SIZE = 200;

function sanitizeServerRow(raw: Partial<CatalogImportRow>, tenantId: string) {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return null;

  const parsedPrice = parseLocalizedNumber(raw.price);
  const price = parsedPrice !== null && parsedPrice >= 0 ? parsedPrice : 0;

  const parsedCompare = parseLocalizedNumber(raw.compare_price);
  const compare_price =
    parsedCompare !== null && parsedCompare >= 0 ? parsedCompare : null;

  const parsedStock = parseLocalizedNumber(raw.stock_qty);
  const stock_qty =
    parsedStock !== null && parsedStock >= 0 ? Math.round(parsedStock) : 0;

  const stock_status: "in_stock" | "low_stock" | "out_of_stock" =
    stock_qty <= 0 ? "out_of_stock" : stock_qty <= 5 ? "low_stock" : "in_stock";

  const sku =
    typeof raw.sku === "string" && raw.sku.trim() ? raw.sku.trim() : null;
  const description =
    typeof raw.description === "string" && raw.description.trim()
      ? raw.description.trim()
      : null;
  const category =
    typeof raw.category === "string" && raw.category.trim()
      ? raw.category.trim()
      : "General";
  const currency =
    typeof raw.currency === "string" && raw.currency.trim()
      ? raw.currency.trim().toUpperCase().slice(0, 10)
      : "USD";
  const image_url =
    typeof raw.image_url === "string" && raw.image_url.trim()
      ? raw.image_url.trim()
      : null;
  const is_active = raw.is_active !== false;

  return {
    tenant_id: tenantId,
    sku,
    name,
    description,
    category,
    price,
    compare_price,
    currency,
    stock_qty,
    stock_status,
    image_url,
    is_active,
    updated_at: new Date().toISOString(),
  };
}

/**
 * POST /api/catalog/import
 * Importación masiva de productos al catálogo del tenant activo desde Excel/CSV.
 * - Filas con SKU hacen upsert por (tenant_id, sku) para actualizar precios/stock sin duplicar.
 * - Filas sin SKU se insertan como nuevos registros.
 */
export async function POST(request: NextRequest) {
  try {
    const tenant = await getTenantContext(request);
    if (!tenant) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    if (!isTenantAdmin(tenant)) {
      return NextResponse.json(
        { error: "Permisos insuficientes para importar productos" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const rawRows = body?.rows;

    if (!Array.isArray(rawRows) || rawRows.length === 0) {
      return NextResponse.json(
        { error: "No se recibieron filas válidas para importar." },
        { status: 400 }
      );
    }

    if (rawRows.length > MAX_IMPORT_ROWS) {
      return NextResponse.json(
        { error: `El máximo permitido por importación es de ${MAX_IMPORT_ROWS} productos.` },
        { status: 400 }
      );
    }

    const sanitized = rawRows
      .map((r) => sanitizeServerRow(r, tenant.tenantId))
      .filter((r): r is NonNullable<typeof r> => r !== null);

    if (sanitized.length === 0) {
      return NextResponse.json(
        { error: "Ninguna fila contenía un nombre de producto válido." },
        { status: 400 }
      );
    }

    // Deduplicar SKUs en el payload (última ocurrencia prevalece) para evitar conflicto dentro del mismo upsert
    const bySku = new Map<string, (typeof sanitized)[number]>();
    const withoutSku: (typeof sanitized)[number][] = [];

    for (const row of sanitized) {
      if (row.sku) {
        bySku.set(row.sku.toLowerCase(), row);
      } else {
        withoutSku.push(row);
      }
    }

    const withSku = Array.from(bySku.values());
    const supabase = getSupabaseAdmin();

    let upsertedWithSku = 0;
    for (let i = 0; i < withSku.length; i += BATCH_SIZE) {
      const batch = withSku.slice(i, i + BATCH_SIZE);
      const { error } = await supabase
        .from("tenant_catalog")
        .upsert(batch, { onConflict: "tenant_id,sku" });
      if (error) {
        console.error("[catalog:import] Error en upsert por SKU:", error);
        return NextResponse.json(
          { error: `Error guardando productos con SKU: ${error.message}` },
          { status: 500 }
        );
      }
      upsertedWithSku += batch.length;
    }

    let insertedWithoutSku = 0;
    for (let i = 0; i < withoutSku.length; i += BATCH_SIZE) {
      const batch = withoutSku.slice(i, i + BATCH_SIZE);
      const { error } = await supabase.from("tenant_catalog").insert(batch);
      if (error) {
        console.error("[catalog:import] Error en insert sin SKU:", error);
        return NextResponse.json(
          { error: `Error guardando productos sin SKU: ${error.message}` },
          { status: 500 }
        );
      }
      insertedWithoutSku += batch.length;
    }

    return NextResponse.json({
      success: true,
      importedCount: upsertedWithSku + insertedWithoutSku,
      upsertedWithSku,
      insertedWithoutSku,
    });
  } catch (error: any) {
    console.error("[catalog:import] Error inesperado:", error);
    return NextResponse.json(
      { error: error?.message || "Error interno al importar el catálogo." },
      { status: 500 }
    );
  }
}
