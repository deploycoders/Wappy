/**
 * Exporta una tabla de filas a un archivo Excel (.xlsx) real directamente en el navegador.
 */
export async function exportRowsToXlsx(params: {
  fileName: string;
  sheetName: string;
  headers: string[];
  rows: Array<Array<string | number | boolean | null | undefined>>;
}): Promise<void> {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");

  const headerRow = params.headers.map((title) => ({
    value: title,
    fontWeight: "bold" as const,
  }));

  const dataRows = params.rows.map((row) =>
    row.map((cell) => ({
      value: cell === null || cell === undefined ? "" : cell,
    }))
  );

  const safeFileName = params.fileName.toLowerCase().endsWith(".xlsx")
    ? params.fileName
    : `${params.fileName}.xlsx`;

  await writeXlsxFile([headerRow, ...dataRows], {
    sheet: params.sheetName.slice(0, 31) || "Datos",
  }).toFile(safeFileName);
}
