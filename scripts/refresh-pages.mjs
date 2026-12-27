// Re-applies the shared head (security policy, preview tags, visitor counter) to every published build
// and rebuilds the gallery. Run after changing injectHead or the counter.
import fs from "node:fs";
import path from "node:path";
import { DOCS, readManifest, renderGallery, siteUrl, injectHead } from "./lib.mjs";

const manifest = readManifest();
for (const b of manifest) {
  const file = path.join(DOCS, b.folder, "index.html");
  if (!fs.existsSync(file)) continue;
  fs.writeFileSync(file, injectHead(fs.readFileSync(file, "utf8"), b, `${siteUrl()}/${b.folder}/`));
  console.log(`Updated ${b.folder}`);
}
renderGallery(manifest);
