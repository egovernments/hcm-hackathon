// Reads one YAML file. A mistake in it is an error with the file's name; duplicate keys are a mistake.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseDocument } from "yaml";

export const sha256 = (text) => createHash("sha256").update(text).digest("hex");

export function readYaml(file) {
  const text = readFileSync(file, "utf8"), doc = parseDocument(text, { uniqueKeys: true });
  if (doc.errors.length) throw new Error(`${basename(file)} can't be read: ${doc.errors.map((e) => e.message.split("\n")[0]).join("; ")}`);
  return { data: doc.toJS(), hash: sha256(text), file: basename(file) };
}
