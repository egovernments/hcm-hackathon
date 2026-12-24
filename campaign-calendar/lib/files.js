// Turns an uploaded plan into text. Excel and Word files are zip archives of XML, so they need no extra library.
import { inflateRawSync } from "node:zlib";
import { addDays } from "./dates.js";

const MAX_UNPACKED = 30 * 1024 * 1024; // a small zip can unpack to something enormous
const MAX_CELLS = 100000;
export class UnreadableFile extends Error {}

const unzip = (buffer) => {
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new UnreadableFile("This file is damaged. Save it again and retry.");
  const files = new Map();
  let at = buffer.readUInt32LE(end + 16), left = MAX_UNPACKED;
  for (let n = buffer.readUInt16LE(end + 10); n > 0; n--) {
    const method = buffer.readUInt16LE(at + 10), size = buffer.readUInt32LE(at + 20), nameLength = buffer.readUInt16LE(at + 28), local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    files.set(name.replace(/^\//, ""), () => {
      const from = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const packed = buffer.subarray(from, from + size);
      const data = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: Math.max(left, 1) });
      left -= data.length;
      return data.toString("utf8").replace(/<(\/?)\w+:/g, "<$1"); // some programs write <x:row> for <row>
    });
  }
  return files;
};

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (xml) => xml.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (name ? NAMED[name] ?? all : Number(dec || parseInt(hex, 16)) <= 0x10ffff ? String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16)) : ""));
/**
 * Every <tag> as [attributes, content]. Plain searching, not one large pattern: anyone can send a file, and
 * a broken one must not keep the server busy.
 */
const each = function* (xml, tag) {
  for (let at = 0; ;) {
    const from = xml.indexOf(`<${tag}`, at), end = from < 0 ? -1 : xml.indexOf(">", from);
    if (end < 0) return;
    at = end + 1;
    if (/[\w.-]/.test(xml[from + tag.length + 1])) continue; // <rowBreaks> is not <row>
    const attributes = xml.slice(from + tag.length + 1, end);
    if (attributes.endsWith("/")) { yield [attributes, ""]; continue; }
    const close = xml.indexOf(`</${tag}>`, at);
    if (close < 0) return;
    yield [attributes, xml.slice(at, close)];
    at = close;
  }
};
const first = (xml, tag) => each(xml, tag).next().value?.[1] ?? "";
const without = (xml, tag) => {
  let out = "", at = 0;
  for (let from; (from = xml.indexOf(`<${tag}`, at)) >= 0;) {
    const close = xml.indexOf(`</${tag}>`, from);
    if (close < 0) break;
    out += xml.slice(at, from); at = close + tag.length + 3;
  }
  return out + xml.slice(at);
};
const attribute = (tag, name) => plain(new RegExp(`\\s(?:\\w+:)?${name}="([^"]*)"`).exec(tag)?.[1] ?? "");
/** The text of a cell, without the phonetic guides that Excel keeps beside it. */
const textOf = (xml) => [...each(without(xml, "rPh"), "t")].map(([, text]) => plain(text)).join("");
const column = (ref) => [...ref.replace(/\d+/g, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** Excel keeps a date as a number of days. Only the cell's format says that it is one. */
const dateStyles = (styles) => {
  const custom = new Map([...each(first(styles, "numFmts"), "numFmt")].map(([t]) => [attribute(t, "numFmtId"), attribute(t, "formatCode").slice(0, 200)]));
  const isDate = (id) => (custom.has(id) ? /[dy]/i.test(custom.get(id).replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "")) : (id >= 14 && id <= 17) || id === "22" || (id >= 27 && id <= 36) || (id >= 50 && id <= 58));
  return [...each(first(styles, "cellXfs"), "xf")].map(([t]) => isDate(attribute(t, "numFmtId")));
};

/** The visible sheets of an Excel file, each as rows of text. Dates become YYYY-MM-DD. */
const readSheets = (files) => {
  const read = (name) => files.get(name)?.() ?? "";
  const book = read("xl/workbook.xml"), dayZero = /date1904="(1|true)"/.test(book) ? "1904-01-01" : "1899-12-30";
  const strings = [...each(read("xl/sharedStrings.xml"), "si")].map(([, xml]) => textOf(xml));
  const isDate = dateStyles(read("xl/styles.xml"));
  const targets = new Map([...each(read("xl/_rels/workbook.xml.rels"), "Relationship")].map(([t]) => [attribute(t, "Id"), attribute(t, "Target")]));
  let cells = 0;
  return [...each(first(book, "sheets"), "sheet")].slice(0, 50).filter(([t]) => !/hidden/i.test(attribute(t, "state"))).map(([tag]) => {
    const target = targets.get(attribute(tag, "id")) ?? "", xml = read(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    const rows = [];
    for (const [rowTag, content] of each(xml, "row")) {
      const row = [];
      for (const [tag, inner] of each(content, "c")) {
        if (++cells > MAX_CELLS) throw new UnreadableFile("This file is too large. Send only the sheet that lists your campaigns.");
        const type = attribute(tag, "t"), ref = attribute(tag, "r"), raw = first(inner, "v");
        const at = ref ? column(ref) : row.length;
        if (at < 0 || at > 200) continue;
        row[at] = type === "s" ? strings[Number(raw)] ?? "" : type === "inlineStr" ? textOf(inner) : type === "e" ? "" : !type || type === "n" ? (isDate[Number(attribute(tag, "s") || 0)] && Number(raw) >= 1 && Number(raw) < 80000 ? addDays(dayZero, Math.floor(Number(raw))) : raw) : plain(raw);
      }
      rows[(Number(attribute(rowTag, "r")) || rows.length + 1) - 1] = Array.from(row, (v) => (v ?? "").trim());
      if (rows.length > 20000) throw new UnreadableFile("This file is too large. Send only the sheet that lists your campaigns.");
    }
    // A merged cell keeps its value only in the first one, for example one district beside three campaigns
    for (const [mergeTag] of [...each(first(xml, "mergeCells"), "mergeCell")].slice(0, 500)) {
      const [from, to] = attribute(mergeTag, "ref").split(":");
      if (!/^[A-Z]+\d+$/.test(from) || !/^[A-Z]+\d+$/.test(to ?? "")) continue;
      const [c1, r1, c2, r2] = [column(from), Number(from.replace(/\D/g, "")), column(to), Number(to.replace(/\D/g, ""))];
      for (let r = r1 + 1; c1 === c2 && r <= Math.min(r2, rows.length); r++) if (rows[r - 1]) rows[r - 1][c1] = rows[r1 - 1]?.[c1] ?? "";
    }
    return { name: attribute(tag, "name"), rows: Array.from(rows, (r) => Array.from(r ?? [], (v) => v ?? "")).filter((r) => r.some(Boolean)) };
  }).filter((s) => s.rows.length);
};

const readWord = (xml) => plain(without(without(xml.slice(0, xml.lastIndexOf(">") + 1), "del"), "instrText").replace(/<\/tc>/g, " | ").replace(/<\/(p|tr)>|<br\s*\/>/g, "\n").replace(/<tab\s*\/>/g, "\t").replace(/<[^>]+>/g, "")).replace(/\n \| /g, " | ").replace(/\n{3,}/g, "\n\n").trim();

const readText = (buffer) => {
  const wide = buffer[0] === 0xff && buffer[1] === 0xfe ? "utf-16le" : buffer[0] === 0xfe && buffer[1] === 0xff ? "utf-16be" : null;
  if (!wide && buffer.includes(0)) throw new UnreadableFile("This kind of file cannot be read. Use Excel (.xlsx), CSV, Word (.docx) or PDF.");
  // Excel's older CSV files are not UTF-8
  if (!wide) try { return new TextDecoder("utf-8", { fatal: true }).decode(buffer); } catch { return new TextDecoder("windows-1252").decode(buffer); }
  return new TextDecoder(wide).decode(buffer);
};

/** Returns {pdf} for a PDF, {sheets} for Excel, or {text}, with `isWord` for Word. The content decides, not the file's name. */
export const readUpload = (buffer) => {
  if (!buffer.length) throw new UnreadableFile("This file is empty.");
  if (buffer.subarray(0, 1024).includes("%PDF-")) return { pdf: buffer };
  if (buffer.length < 4 || buffer.readUInt16BE(0) !== 0x504b) return { text: readText(buffer) };
  try {
    const files = unzip(buffer);
    if (files.has("xl/workbook.xml")) return { sheets: readSheets(files) };
    if (files.has("word/document.xml")) return { text: readWord(files.get("word/document.xml")()), isWord: true };
  } catch (e) {
    if (e instanceof UnreadableFile) throw e;
    throw new UnreadableFile("This file could not be opened. Save it again and retry.");
  }
  throw new UnreadableFile("This kind of file cannot be read. Use Excel (.xlsx), CSV, Word (.docx) or PDF.");
};
