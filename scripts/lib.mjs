import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const OUT = path.join(ROOT, "out");
// --dry-run writes to out/docs so a test never touches the real site.
export const DOCS = process.argv.includes("--dry-run") ? path.join(OUT, "docs") : path.join(ROOT, "docs");

export function today() {
  return new Date().toISOString().slice(0, 10);
}

// Public base URL of the GitHub Pages site, without trailing slash.
export function siteUrl() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, "");
  const repo = process.env.GITHUB_REPOSITORY; // "owner/name", set inside GitHub Actions
  if (repo) {
    const [owner, name] = repo.split("/");
    const host = `${owner.toLowerCase()}.github.io`;
    return name.toLowerCase() === host ? `https://${host}` : `https://${host}/${name}`;
  }
  return "http://localhost:8080";
}

export function readLast() {
  return JSON.parse(fs.readFileSync(path.join(OUT, "last.json"), "utf8"));
}

const manifestPath = () => path.join(DOCS, "builds.json");

export function readManifest() {
  try {
    return JSON.parse(fs.readFileSync(manifestPath(), "utf8"));
  } catch {
    return [];
  }
}

export function writeManifest(list) {
  fs.mkdirSync(DOCS, { recursive: true });
  fs.writeFileSync(manifestPath(), JSON.stringify(list, null, 2));
  fs.writeFileSync(path.join(DOCS, ".nojekyll"), "");
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

// The gallery at the site root: every build, newest first.
export function renderGallery(list) {
  const cards = [...list]
    .reverse()
    .map(
      (b) => `<a class="card" href="${esc(b.folder)}/">
  <img src="${esc(b.folder)}/og.png" alt="" loading="lazy">
  <span class="day">Day ${b.day} · ${esc(b.date)}</span>
  <strong>${esc(b.title)}</strong>
  <span class="tag">${esc(b.tagline)}</span>
</a>`,
    )
    .join("\n");
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Built daily</title>
<style>
body{margin:0;background:#0d0d10;color:#eee;font-family:system-ui,sans-serif}
header{padding:48px 24px 24px;max-width:1100px;margin:auto}
h1{margin:0;font-size:clamp(32px,6vw,56px);letter-spacing:-.02em}
header p{opacity:.6;margin:.4em 0 0}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:20px;padding:24px;max-width:1100px;margin:auto}
.card{display:flex;flex-direction:column;gap:6px;color:inherit;text-decoration:none;background:#17171c;border-radius:14px;overflow:hidden;padding-bottom:16px;transition:transform .15s}
.card:hover{transform:translateY(-3px)}
.card img{width:100%;aspect-ratio:1200/630;object-fit:cover;background:#222}
.card>*:not(img){padding:0 16px}
.day{font-size:12px;opacity:.5;margin-top:6px}
.tag{font-size:14px;opacity:.7}
</style></head><body>
${counterTag()}
<header><h1>Built daily</h1><p>${list.length} things and counting. A new one every day.</p></header>
<main>
${cards}
</main>
</body></html>`;
  fs.writeFileSync(path.join(DOCS, "index.html"), html);
}

// ---------- page head: security policy + link-preview tags ----------
const attr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// Removes the tags injectHead adds (also from pages built before the markers existed).
export function stripHead(html) {
  return html
    .replace(/\n?<!-- built-daily:head -->[\s\S]*?<!-- \/built-daily:head -->\n?/, "")
    .replace(/\n?<meta (?:http-equiv="Content-Security-Policy"|property="og:[a-z]+"|name="twitter:[a-z]+")[^>]*>/gi, "");
}

// ---------- visitor counter (GoatCounter: free, no cookies) ----------
export const COUNTER = process.env.GOATCOUNTER_CODE || "builtdaily";
// Counts only real visits on the live site: not local runs, robot checks, or previews inside the Studio.
export const counterTag = () => `<script>(function(){try{if(!/github\\.io$/.test(location.hostname)||window.self!==window.top||navigator.webdriver)return;var q=function(v){return encodeURIComponent(v||"")};new Image().src="https://${COUNTER}.goatcounter.com/count?p="+q(location.pathname)+"&t="+q(document.title)+"&r="+q(document.referrer)+"&rnd="+Math.random()}catch(e){}})()</script>`;

export function injectHead(html, { title, tagline }, pageUrl) {
  const tags = `
<!-- built-daily:head -->
<meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' data: blob:; img-src 'self' data: blob: https://${COUNTER}.goatcounter.com; connect-src 'none'; form-action 'none'">
<meta property="og:type" content="website">
<meta property="og:title" content="${attr(title)}">
<meta property="og:description" content="${attr(tagline)}">
<meta property="og:url" content="${pageUrl}">
<meta property="og:image" content="${pageUrl}og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${attr(title)}">
<meta name="twitter:description" content="${attr(tagline)}">
<meta name="twitter:image" content="${pageUrl}og.png">
${counterTag()}
<!-- /built-daily:head -->
`;
  return stripHead(html).replace(/<\/head>/i, `${tags}</head>`);
}
