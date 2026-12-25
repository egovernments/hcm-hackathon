// How many rows an Excel file has, read from the file itself. Nothing else is looked at.
import { inflateRawSync } from "node:zlib";

/** Rows in all sheets together; Infinity when they can't be counted within `most` bytes of text. */
export function sheetRows(bytes, most = 100 * 2 ** 20) {
  let end = bytes.length - 22; while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not an Excel file");
  let rows = 0, at = bytes.readUInt32LE(end + 16);
  for (let i = bytes.readUInt16LE(end + 10); i > 0; i--) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) throw new Error("not an Excel file");
    const how = bytes.readUInt16LE(at + 10), size = bytes.readUInt32LE(at + 20), name = bytes.readUInt16LE(at + 28), local = bytes.readUInt32LE(at + 42);
    if (/^xl\/worksheets\/[^/]+\.xml$/.test(bytes.toString("utf8", at + 46, at + 46 + name))) {
      const from = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28), part = bytes.subarray(from, from + size);
      let xml; try { xml = how === 8 ? inflateRawSync(part, { maxOutputLength: most }) : part; } catch (e) { if (e.code === "ERR_BUFFER_TOO_LARGE") return Infinity; throw e; }
      for (let j = xml.indexOf("<row"); j >= 0; j = xml.indexOf("<row", j + 4)) if (/[\s>/]/.test(String.fromCharCode(xml[j + 4]))) rows++;
    }
    at += 46 + name + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return rows;
}
