// Picks today's idea, asks Claude to build it as one HTML page, and writes it to docs/<date>-<slug>/.
// Usage: node scripts/generate.mjs [--dry-run]
// Env: ANTHROPIC_API_KEY (not needed for --dry-run), IDEA (optional override), SITE_URL (optional)
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { ROOT, DOCS, OUT, siteUrl, today, readManifest, writeManifest, renderGallery } from "./lib.mjs";

const DRY_RUN = process.argv.includes("--dry-run");
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-6";
const IDEAS_FILE = path.join(ROOT, "ideas.md");

// ---------- pick the idea ----------
function takeIdeaFromQueue() {
  const text = fs.readFileSync(IDEAS_FILE, "utf8");
  const lines = text.split(/\r?\n/);
  const i = lines.findIndex((l) => /^\s*- \[ \]\s+\S/.test(l));
  if (i === -1) return null;
  const idea = lines[i].replace(/^\s*- \[ \]\s+/, "").trim();
  return {
    idea,
    markDone: () => {
      lines[i] = lines[i].replace("- [ ]", `- [x] (${today()})`);
      fs.writeFileSync(IDEAS_FILE, lines.join("\n"));
    },
  };
}

const override = (process.env.IDEA || "").trim();
const queued = override ? null : takeIdeaFromQueue();
const idea = override || queued?.idea || null;

const manifest = readManifest();
const day = manifest.length + 1;
const recentTitles = manifest.slice(-40).map((b) => b.title);

// ---------- ask Claude ----------
async function askClaude() {
  const system = fs.readFileSync(path.join(ROOT, "prompts", "system.md"), "utf8").replaceAll("{DAY}", String(day));
  const userMsg = [
    idea
      ? `Today's idea, from the human who runs this account:\n<idea>\n${idea}\n</idea>\nBuild it, making it as attention-grabbing as you can while staying true to the idea.`
      : "No idea was given today. Invent one that has a strong chance of getting attention on X, then build it.",
    recentTitles.length
      ? `Already built on earlier days (do something clearly different):\n${recentTitles.map((t) => `- ${t}`).join("\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const client = new Anthropic();
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 64000,
    output_config: { effort: "high" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    messages: [{ role: "user", content: userMsg }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") {
    throw new Error(`Claude declined this idea (${msg.stop_details?.category ?? "no category"}). Try a different idea.`);
  }
  if (msg.stop_reason === "max_tokens") throw new Error("Output was cut off (max_tokens). Try a smaller idea.");
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  console.log(`Claude usage: in=${msg.usage.input_tokens} out=${msg.usage.output_tokens}`);
  return text;
}

function fakeReply() {
  return `<meta>
{"title": "Dry Run Orbit", "slug": "dry-run-orbit", "tagline": "A test page to check the pipeline end to end.", "post": "Testing the daily build pipeline. Tap the circles."}
</meta>
<html_file>
<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dry Run Orbit</title>
<style>html,body{margin:0;height:100%;background:#0b0b12;color:#fff;font-family:system-ui;overflow:hidden}h1{position:absolute;top:40%;width:100%;text-align:center;font-size:8vw;margin:0}footer{position:fixed;bottom:8px;width:100%;text-align:center;opacity:.5;font-size:12px}</style></head>
<body><canvas id="c"></canvas><h1>Dry Run Orbit</h1><footer>Day ${day} · built daily</footer>
<script>const c=document.getElementById('c'),x=c.getContext('2d');function r(){c.width=innerWidth;c.height=innerHeight}r();onresize=r;let t=0;(function f(){t+=.02;x.fillStyle='rgba(11,11,18,.2)';x.fillRect(0,0,c.width,c.height);for(let i=0;i<40;i++){const a=t+i*.3;x.fillStyle='hsl('+(i*9)+',90%,60%)';x.beginPath();x.arc(c.width/2+Math.cos(a)*i*12,c.height/2+Math.sin(a*1.3)*i*8,6,0,7);x.fill()}requestAnimationFrame(f)})()</script></body></html>
</html_file>`;
}

// ---------- parse + write ----------
function parse(reply) {
  const meta = reply.match(/<meta>\s*([\s\S]*?)\s*<\/meta>/);
  const html = reply.match(/<html_file>\s*([\s\S]*?)\s*<\/html_file>/);
  if (!meta || !html) throw new Error("Reply did not contain <meta> and <html_file> sections.");
  const m = JSON.parse(meta[1]);
  for (const k of ["title", "slug", "tagline", "post"]) {
    if (typeof m[k] !== "string" || !m[k].trim()) throw new Error(`meta.${k} is missing`);
  }
  m.slug = m.slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "build";
  if (!/<\/head>/i.test(html[1])) throw new Error("HTML has no </head>.");
  return { meta: m, html: html[1] };
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function injectHead(html, { title, tagline }, pageUrl) {
  const tags = `
<meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' data: blob:; connect-src 'none'; form-action 'none'">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(tagline)}">
<meta property="og:url" content="${pageUrl}">
<meta property="og:image" content="${pageUrl}og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(tagline)}">
<meta name="twitter:image" content="${pageUrl}og.png">
`;
  return html.replace(/<\/head>/i, `${tags}</head>`);
}

const reply = DRY_RUN ? fakeReply() : await askClaude();
const { meta, html } = parse(reply);

let folder = `${today()}-${meta.slug}`;
if (fs.existsSync(path.join(DOCS, folder))) folder += `-${Date.now().toString(36)}`;
const dir = path.join(DOCS, folder);
const pageUrl = `${siteUrl()}/${folder}/`;

fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "index.html"), injectHead(html, meta, pageUrl));
fs.writeFileSync(path.join(dir, "post.txt"), meta.post.trim());

manifest.push({ day, date: today(), folder, title: meta.title, tagline: meta.tagline, idea: idea || null });
writeManifest(manifest);
renderGallery(manifest);
if (!DRY_RUN) queued?.markDone();

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(
  path.join(OUT, "last.json"),
  JSON.stringify(
    { day, folder, dir: path.relative(ROOT, dir).split(path.sep).join("/"), url: pageUrl, dryRun: DRY_RUN, ...meta, idea: idea || null },
    null,
    2,
  ),
);
console.log(`Built day ${day}: ${meta.title}\n  ${pageUrl}`);
