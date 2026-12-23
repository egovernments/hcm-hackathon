// A private copy of this folder for tests of code that reads or writes files beside itself. Nothing of the real folder is read again or changed.
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const HERE = join(import.meta.dirname, "..");
/** -> { root, load(file), write(file, content), remove() }. `file` is a path inside the copy; "../identity/.env" lies beside it. */
export function privateCopy() {
  const top = mkdtempSync(join(tmpdir(), "hcm-access-")), root = join(top, "platform/access");
  mkdirSync(root, { recursive: true });
  for (const f of ["lib", "data-service", "policy.yaml", "policy.schema.json", "package.json"]) cpSync(join(HERE, f), join(root, f), { recursive: true });
  symlinkSync(join(HERE, "node_modules"), join(root, "node_modules"));
  return {
    root,
    load: (file) => import(pathToFileURL(join(root, file)).href),
    write(file, content) {
      const at = join(root, file);
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, typeof content === "string" ? content : JSON.stringify(content));
    },
    remove: () => rmSync(top, { recursive: true, force: true }),
  };
}
