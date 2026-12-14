import { describe, it, expect } from "vitest";
import {
  parseCatalogRows,
  parseLocalizedNumber,
  MAX_IMPORT_ROWS,
} from "@/lib/catalogImport";

describe("parseLocalizedNumber", () => {
  it("parses plain, comma-decimal and thousands formats", () => {
    expect(parseLocalizedNumber("12.5")).toBe(12.5);
    expect(parseLocalizedNumber("12,5")).toBe(12.5);
    expect(parseLocalizedNumber("1.234,50")).toBe(1234.5);
    expect(parseLocalizedNumber("1,234.50")).toBe(1234.5);
    expect(parseLocalizedNumber("$ 40")).toBe(40);
    expect(parseLocalizedNumber(40)).toBe(40);
  });

  it("returns null for empty or non numeric values", () => {
    expect(parseLocalizedNumber("")).toBeNull();
    expect(parseLocalizedNumber(undefined)).toBeNull();
    expect(parseLocalizedNumber("abc")).toBeNull();
  });
});

describe("parseCatalogRows", () => {
  it("maps Spanish headers (case/accent insensitive) to catalog fields", () => {
    const res = parseCatalogRows([
      {
        Código: "LD-01",
        Nombre: "Limpieza dental",
        Descripción: "Profilaxis completa",
        Categoría: "Servicios",
        Precio: "40",
        Moneda: "usd",
        Stock: "10",
      },
    ]);
    expect(res.errors).toEqual([]);
    expect(res.valid).toHaveLength(1);
    expect(res.valid[0]).toMatchObject({
      sku: "LD-01",
      name: "Limpieza dental",
      description: "Profilaxis completa",
      category: "Servicios",
      price: 40,
      currency: "USD",
      stock_qty: 10,
      stock_status: "in_stock",
    });
  });

  it("computes stock_status from quantity", () => {
    const res = parseCatalogRows([
      { nombre: "A", stock: 0 },
      { nombre: "B", stock: 3 },
      { nombre: "C", stock: 50 },
    ]);
    expect(res.valid.map((r) => r.stock_status)).toEqual([
      "out_of_stock",
      "low_stock",
      "in_stock",
    ]);
  });

  it("applies defaults when optional columns are missing", () => {
    const res = parseCatalogRows([{ nombre: "Camisa" }]);
    expect(res.valid[0]).toMatchObject({
      sku: null,
      category: "General",
      price: 0,
      currency: "USD",
      stock_qty: 0,
      is_active: true,
    });
  });

  it("reports rows without name using the spreadsheet row number (header = row 1)", () => {
    const res = parseCatalogRows([
      { nombre: "Ok", precio: 5 },
      { nombre: "", precio: 5 },
      { nombre: "Malo", precio: "gratis?" },
    ]);
    expect(res.valid).toHaveLength(1);
    expect(res.errors).toEqual([
      { row: 3, error: "El nombre del producto es obligatorio." },
      { row: 4, error: "El precio no es un número válido." },
    ]);
  });

  it("skips fully empty rows without reporting errors", () => {
    const res = parseCatalogRows([{ nombre: "A" }, { nombre: "", precio: "" }, {}]);
    expect(res.valid).toHaveLength(1);
    expect(res.errors).toEqual([]);
  });

  it("flags duplicated SKUs inside the same file, keeping the first occurrence", () => {
    const res = parseCatalogRows([
      { sku: "X1", nombre: "Uno" },
      { sku: "x1", nombre: "Dos" },
    ]);
    expect(res.valid).toHaveLength(1);
    expect(res.valid[0].name).toBe("Uno");
    expect(res.errors).toEqual([
      { row: 3, error: 'SKU duplicado en el archivo ("x1").' },
    ]);
  });

  it("parses is_active from si/no/true/false/1/0", () => {
    const res = parseCatalogRows([
      { nombre: "A", activo: "no" },
      { nombre: "B", activo: "Sí" },
      { nombre: "C", activo: 0 },
    ]);
    expect(res.valid.map((r) => r.is_active)).toEqual([false, true, false]);
  });

  it("rejects files above the maximum number of rows", () => {
    const rows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => ({
      nombre: `P${i}`,
    }));
    const res = parseCatalogRows(rows);
    expect(res.valid).toHaveLength(0);
    expect(res.errors[0].error).toContain(String(MAX_IMPORT_ROWS));
  });

  it("returns a clear error when no recognizable name column exists", () => {
    const res = parseCatalogRows([{ foo: "bar", baz: 1 }]);
    expect(res.valid).toHaveLength(0);
    expect(res.errors[0].error).toContain("columna");
  });
});
