// Puts several screenshots side by side: node test/sheet.mjs out.png a.png b.png ...
import { launch } from "./browser.mjs"; import fs from "node:fs";
const [, , out, ...f] = process.argv, b = await launch(), p = await b.newPage({ viewport: { width: 1600, height: 900 } });
await p.setContent(`<body style="margin:0;display:flex;gap:10px;background:#999;align-items:start">${f.map((x) => `<img style="flex:1 1 0;min-width:0;max-width:400px" src="data:image/png;base64,${fs.readFileSync(x).toString("base64")}">`).join("")}</body>`);
await p.locator("body").screenshot({ path: out }); await b.close();
