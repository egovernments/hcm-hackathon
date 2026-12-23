/**
 * Sample files for the prototype: CSV, Excel and PDF, written by hand so that no extra library
 * is needed. The real backend will produce the final files.
 */
export const FORMATS = { xlsx: "Excel", csv: "CSV", pdf: "PDF" };

/** A PDF is only readable for short reports. */
export const PDF_ROW_LIMIT = 500;

const escapeXml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const bytes = (text) => new TextEncoder().encode(text);

export const toCsv = (table) => table.map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(",")).join("\n");

const crc32 = (data) => {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
};

// Little-endian numbers, as the zip format wants them.
const u16 = (value) => [value & 255, (value >>> 8) & 255];
const u32 = (value) => [...u16(value & 0xffff), ...u16(value >>> 16)];

/** A zip archive with no compression, which is all an .xlsx file needs to be. */
const zip = (files) => {
  const body = [];
  const directory = [];
  let offset = 0;
  for (const [name, content] of files) {
    const path = bytes(name);
    const data = bytes(content);
    // Version, flags, method (stored), time, date (1 January 1980), checksum, sizes, name length.
    const facts = [...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(33), ...u32(crc32(data)), ...u32(data.length), ...u32(data.length)];
    const local = [...u32(0x04034b50), ...facts, ...u16(path.length), ...u16(0)];
    body.push(new Uint8Array(local), path, data);
    directory.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...facts, ...u16(path.length), ...Array(12).fill(0), ...u32(offset)]), path);
    offset += local.length + path.length + data.length;
  }
  const size = directory.reduce((total, part) => total + part.length, 0);
  const end = [...u32(0x06054b50), ...u32(0), ...u16(files.length), ...u16(files.length), ...u32(size), ...u32(offset), ...u16(0)];
  return [...body, ...directory, new Uint8Array(end)];
};

const OFFICE = "application/vnd.openxmlformats-officedocument";
const SCHEMA = "http://schemas.openxmlformats.org";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const link = (type, target) =>
  `${XML}<Relationships xmlns="${SCHEMA}/package/2006/relationships"><Relationship Id="rId1" Type="${SCHEMA}/officeDocument/2006/relationships/${type}" Target="${target}"/></Relationships>`;

export const xlsxParts = (table) => {
  const cell = (value) => (typeof value === "number" ? `<c><v>${value}</v></c>` : `<c t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`);
  const rows = table.map((row) => `<row>${row.map(cell).join("")}</row>`).join("");
  return zip([
    [
      "[Content_Types].xml",
      `${XML}<Types xmlns="${SCHEMA}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${OFFICE}.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${OFFICE}.spreadsheetml.worksheet+xml"/></Types>`,
    ],
    ["_rels/.rels", link("officeDocument", "xl/workbook.xml")],
    [
      "xl/workbook.xml",
      `${XML}<workbook xmlns="${SCHEMA}/spreadsheetml/2006/main" xmlns:r="${SCHEMA}/officeDocument/2006/relationships"><sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ],
    ["xl/_rels/workbook.xml.rels", link("worksheet", "worksheets/sheet1.xml")],
    ["xl/worksheets/sheet1.xml", `${XML}<worksheet xmlns="${SCHEMA}/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`],
  ]);
};

/** A landscape A4 PDF with the title and the table in a fixed-width font. */
export const toPdf = (title, table) => {
  // The built-in PDF fonts cover plain ASCII only.
  const clean = (text) =>
    String(text)
      .replace(/[^\x20-\x7e]/g, "?")
      .replace(/[\\()]/g, "\\$&");
  const width = Math.floor(120 / table[0].length);
  const lines = table.map((row) =>
    row
      .map((value) =>
        String(value)
          .slice(0, width - 1)
          .padEnd(width),
      )
      .join(""),
  );
  const pages = [];
  for (let start = 0; start < lines.length; start += 40) pages.push(lines.slice(start, start + 40));

  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>"];
  const kids = pages.map((page) => {
    const text = [title, "", ...page].map((line) => `(${clean(line)}) Tj T*`).join("\n");
    const stream = `BT /F1 10 Tf 12 TL 40 555 Td\n${text}\nET`;
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length} 0 R >>`);
    return `${objects.length} 0 R`;
  });
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const at = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  return `${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
};

/** The file for one format, ready to save. */
export const sampleFile = (format, title, table) => {
  if (format === "xlsx") return new Blob(xlsxParts(table), { type: `${OFFICE}.spreadsheetml.sheet` });
  if (format === "pdf") return new Blob([toPdf(title, table)], { type: "application/pdf" });
  return new Blob([toCsv(table)], { type: "text/csv" });
};
