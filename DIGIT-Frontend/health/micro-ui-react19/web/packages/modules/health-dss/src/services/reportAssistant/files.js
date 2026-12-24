/**
 * Sample files in Excel, CSV and PDF, made with the libraries this module already uses.
 * The real backend will produce the final files.
 */
import { jsPDF } from "jspdf";
import * as XLSX from "xlsx";

export { FORMATS } from "../../components/ReportAssistant/format";

/** A PDF is only readable for short reports. */
export const PDF_ROW_LIMIT = 500;

const savePdf = (filename, title, table) => {
  const pdf = new jsPDF({ orientation: "landscape" });
  const columnWidth = 270 / table[0].length;
  pdf.setFontSize(10);
  pdf.text(title, 14, 12);
  table.forEach((row, index) => {
    const line = index % 28;
    if (index && line === 0) pdf.addPage();
    row.forEach((value, column) => pdf.text(String(value), 14 + column * columnWidth, 22 + line * 6));
  });
  pdf.save(filename);
};

/** Saves `table` (a header row, then data rows) in the chosen format. */
export const saveReport = (format, name, table) => {
  const filename = `sample_${name.replace(/[^\p{L}\p{N}]+/gu, "_").toLowerCase()}.${format}`;
  if (format === "pdf") {
    savePdf(filename, name, table);
    return;
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(table), "Report");
  XLSX.writeFile(book, filename, { bookType: format });
};

/** Saves a file the report service built, under the name it gave. */
export const saveBlob = (filename, blob) => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
};
