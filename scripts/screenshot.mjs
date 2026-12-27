// Saves a 1200x630 og.png (the X card / post image) and checks the post's numbers against the page.
//   node scripts/screenshot.mjs                 latest build (out/last.json)
//   node scripts/screenshot.mjs docs/<folder>…  specific builds (post text from their post.txt)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ROOT, OUT, readLast } from "./lib.mjs";

const args = process.argv.slice(2);
const targets = args.length
  ? args.map((dir) => ({ dir, post: readOr(path.join(ROOT, dir, "post.txt"), "") }))
  : [readLast()];
const latestMode = !args.length;

function readOr(file, fallback) {
  try { return fs.readFileSync(file, "utf8"); } catch { return fallback; }
}

const browser = await chromium.launch();
fs.mkdirSync(OUT, { recursive: true });
try {
  for (const { dir: rel, post } of targets) {
    const dir = path.join(ROOT, rel);
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(pathToFileURL(path.join(dir, "index.html")).href, { waitUntil: "load" });
    await page.waitForTimeout(3000); // let intro animations settle
    await page.screenshot({ path: path.join(dir, "og.png") });

    // Every number in the post must appear on the page (as the page shows it with its default values).
    const norm = (s) => s.replace(/[$,€£]/g, "").toLowerCase();
    const pageNums = new Set(norm(await page.innerText("body")).match(/\d+(?:\.\d+)?/g) || []);
    const unmatched = (post.match(/[$€£]?\d[\d,]*(?:\.\d+)?\s?[k%]?/gi) || []).filter((raw) => {
      const n = norm(raw).trim();
      const base = n.replace(/[k%\s]/g, "");
      if (pageNums.has(base)) return false;
      // Allow rounding a page value to fewer decimals (e.g. $41 for 40.87, 27.5 for 27.51).
      const dec = (base.split(".")[1] || "").length;
      if ([...pageNums].some((p) => Number(Number(p).toFixed(dec)) === Number(base))) return false;
      if (n.endsWith("k") && pageNums.has(String(Number(base) * 1000))) return false;
      return true;
    });
    if (latestMode) {
      fs.writeFileSync(path.join(OUT, "page-errors.json"), JSON.stringify(errors));
      fs.writeFileSync(path.join(OUT, "post-check.json"), JSON.stringify(unmatched));
    }
    if (unmatched.length) console.warn(`${rel}: numbers in the post not found on the page: ${unmatched.join(", ")}`);
    if (errors.length) console.warn(`${rel}: page threw ${errors.length} JS error(s):\n  ${errors.join("\n  ")}`);
    console.log(`Saved ${rel}/og.png`);
    await page.close();
  }
} finally {
  await browser.close();
}
