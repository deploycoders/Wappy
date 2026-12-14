"use client";

import { useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import {
  CATALOG_TEMPLATE_HEADERS,
  CatalogParseResult,
  MAX_IMPORT_ROWS,
  parseCatalogRows,
} from "@/lib/catalogImport";
import { tenantRequestHeaders } from "@/lib/tenantClient";

interface CatalogImportModalProps {
  tenantId?: string;
  onClose: () => void;
  onImported: () => void;
}

function parseCsvText(text: string): unknown[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];

  // Detectar delimitador (punto y coma es común en Excel en español)
  const firstLine = lines[0];
  const delimiter =
    (firstLine.match(/;/g)?.length || 0) > (firstLine.match(/,/g)?.length || 0)
      ? ";"
      : ",";

  return lines.map((line) => {
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });
}

function matrixToObjects(matrix: unknown[][]): Record<string, unknown>[] {
  if (!Array.isArray(matrix) || matrix.length < 2) return [];
  const headers = matrix[0].map((cell) => (cell == null ? "" : String(cell).trim()));
  const objects: Record<string, unknown>[] = [];

  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;
    const hasAnyValue = row.some(
      (cell) => cell !== undefined && cell !== null && String(cell).trim() !== ""
    );
    if (!hasAnyValue) continue;

    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (key) obj[key] = row[c];
    }
    objects.push(obj);
  }
  return objects;
}

export function CatalogImportModal({
  tenantId,
  onClose,
  onImported,
}: CatalogImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [parsed, setParsed] = useState<CatalogParseResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleDownloadTemplate = async () => {
    setErrorMsg(null);
    try {
      const { default: writeXlsxFile } = await import("write-excel-file/browser");
      const headerRow = CATALOG_TEMPLATE_HEADERS.map((title) => ({
        value: title,
        fontWeight: "bold" as const,
      }));
      const exampleRows = [
        [
          { value: "PROD-001" },
          { value: "Limpieza Dental Completa" },
          { value: "Incluye ultrasonido y pulido" },
          { value: "Servicios" },
          { value: 35 },
          { value: 45 },
          { value: "USD" },
          { value: 99 },
          { value: "" },
          { value: "Si" },
        ],
        [
          { value: "PROD-002" },
          { value: "Kit Blanqueamiento" },
          { value: "Tratamiento ambulatorio profesional" },
          { value: "Productos" },
          { value: 60 },
          { value: "" },
          { value: "USD" },
          { value: 15 },
          { value: "" },
          { value: "Si" },
        ],
      ];

      await writeXlsxFile([headerRow, ...exampleRows], {
        sheet: "Catalogo",
      }).toFile("plantilla-catalogo-wappy.xlsx");
    } catch (err: any) {
      console.error("Error generando plantilla Excel:", err);
      setErrorMsg("No se pudo generar la plantilla Excel.");
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setParsed(null);
    setFileName(file.name);
    setParsing(true);

    try {
      const lower = file.name.toLowerCase();
      let rawRows: unknown[][];

      if (lower.endsWith(".xlsx")) {
        const { readSheet } = await import("read-excel-file/browser");
        rawRows = (await readSheet(file)) as unknown[][];
      } else if (lower.endsWith(".csv")) {
        const text = await file.text();
        rawRows = parseCsvText(text);
      } else {
        setErrorMsg("Formato no compatible. Sube un archivo .xlsx (Excel) o .csv.");
        setParsing(false);
        return;
      }

      const result = parseCatalogRows(matrixToObjects(rawRows));
      setParsed(result);
    } catch (err: any) {
      console.error("Error leyendo archivo Excel:", err);
      setErrorMsg(
        err?.message || "No se pudo leer el archivo. Verifica que sea un Excel (.xlsx) válido."
      );
    } finally {
      setParsing(false);
    }
  };

  const handleImport = async () => {
    if (!parsed || parsed.valid.length === 0 || !tenantId) return;
    setImporting(true);
    setErrorMsg(null);

    try {
      const authHeaders = await tenantRequestHeaders(tenantId);
      const res = await fetch("/api/catalog/import", {
        method: "POST",
        headers: {
          ...authHeaders,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ rows: parsed.valid }),
      });
      const data = await res.json();

      if (!res.ok) {
        setErrorMsg(data.error || "Error al importar productos.");
        return;
      }

      setSuccessMsg(
        `¡Listo! Se importaron ${data.importedCount} productos correctamente.`
      );
      onImported();
    } catch (err: any) {
      setErrorMsg(err?.message || "Error de conexión al importar el catálogo.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="bg-panel border border-surface-container-high w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-surface-container-high/50">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-primary/15 text-primary border border-primary/25">
              <FileSpreadsheet className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-on-surface">
                Importación Masiva desde Excel
              </h2>
              <p className="text-[11px] text-on-surface-variant">
                Carga hasta {MAX_IMPORT_ROWS} productos a la vez (.xlsx o .csv).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-white/5 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Paso 1: Descargar plantilla */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-surface-container-high/60 bg-background/60 p-3.5">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-on-surface">
                1. Descarga la plantilla oficial
              </p>
              <p className="text-[11px] text-on-surface-variant">
                Incluye las columnas recomendadas (SKU, Nombre, Precio, Stock, Categoría, etc.).
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20 text-xs font-semibold transition shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Descargar Plantilla (.xlsx)</span>
            </button>
          </div>

          {/* Paso 2: Subir archivo */}
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFileSelected(e.dataTransfer.files?.[0]);
            }}
            className="cursor-pointer rounded-xl border-2 border-dashed border-surface-container-high hover:border-primary/50 bg-background/40 p-6 text-center transition space-y-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(e) => handleFileSelected(e.target.files?.[0])}
            />
            <div className="mx-auto w-10 h-10 rounded-xl bg-primary/10 text-primary grid place-items-center">
              {parsing ? (
                <RefreshCw className="w-5 h-5 animate-spin" />
              ) : (
                <Upload className="w-5 h-5" />
              )}
            </div>
            <p className="text-xs font-semibold text-on-surface">
              {fileName
                ? `Archivo seleccionado: ${fileName}`
                : "2. Haz clic o arrastra tu hoja de Excel (.xlsx o .csv) aquí"}
            </p>
            <p className="text-[11px] text-on-surface-variant">
              Si un producto ya tiene el mismo SKU en tu catálogo, se actualizará su precio y stock automáticamente.
            </p>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Vista previa */}
          {parsed && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 text-emerald-300 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {parsed.valid.length} productos listos
                </span>
                {parsed.errors.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 px-2.5 py-1 text-amber-300 font-medium">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {parsed.errors.length} fila(s) con observaciones
                  </span>
                )}
              </div>

              {parsed.errors.length > 0 && (
                <div className="max-h-28 overflow-y-auto rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 space-y-1 text-[11px] text-amber-200">
                  {parsed.errors.slice(0, 10).map((err, i) => (
                    <p key={i}>
                      <strong>Fila {err.row}:</strong> {err.error}
                    </p>
                  ))}
                  {parsed.errors.length > 10 && (
                    <p className="text-amber-400">
                      ...y {parsed.errors.length - 10} observación(es) más.
                    </p>
                  )}
                </div>
              )}

              {parsed.valid.length > 0 && (
                <div className="rounded-xl border border-surface-container-high/60 overflow-hidden">
                  <div className="overflow-x-auto max-h-56">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-surface-container-low text-on-surface-variant border-b border-surface-container-high/50">
                        <tr>
                          <th className="px-3 py-2 font-semibold">SKU</th>
                          <th className="px-3 py-2 font-semibold">Nombre</th>
                          <th className="px-3 py-2 font-semibold">Categoría</th>
                          <th className="px-3 py-2 font-semibold text-right">Precio</th>
                          <th className="px-3 py-2 font-semibold text-right">Stock</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-surface-container-high/40">
                        {parsed.valid.slice(0, 10).map((row, idx) => (
                          <tr key={idx} className="hover:bg-white/[0.02]">
                            <td className="px-3 py-2 font-mono text-slate-400">
                              {row.sku || "—"}
                            </td>
                            <td className="px-3 py-2 font-medium text-on-surface">
                              {row.name}
                            </td>
                            <td className="px-3 py-2 text-on-surface-variant">
                              {row.category}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-on-surface">
                              {row.currency} {row.price.toFixed(2)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-on-surface">
                              {row.stock_qty}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {parsed.valid.length > 10 && (
                    <p className="px-3 py-1.5 text-[11px] text-on-surface-variant bg-surface-container-low/50 border-t border-surface-container-high/40">
                      Mostrando los primeros 10 de {parsed.valid.length} productos.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 p-4 border-t border-surface-container-high/50">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-white/5 transition"
          >
            {successMsg ? "Cerrar" : "Cancelar"}
          </button>
          {!successMsg && (
            <button
              type="button"
              onClick={handleImport}
              disabled={importing || !parsed || parsed.valid.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-primary text-on-primary hover:bg-emerald-300 transition disabled:opacity-40"
            >
              {importing ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Importando...</span>
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    Importar {parsed?.valid.length ? `(${parsed.valid.length})` : ""}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
