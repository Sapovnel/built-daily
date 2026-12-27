// Opens the latest build in headless Chromium and saves a 1200x630 og.png (the X card / post image).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ROOT, OUT, readLast } from "./lib.mjs";

const last = readLast();
const dir = path.join(ROOT, last.dir);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(pathToFileURL(path.join(dir, "index.html")).href, { waitUntil: "load" });
  await page.waitForTimeout(3000); // let intro animations settle
  await page.screenshot({ path: path.join(dir, "og.png") });
  fs.writeFileSync(path.join(OUT, "page-errors.json"), JSON.stringify(errors));

  // Every number in the post must appear on the page (as the page shows it with its default values).
  const norm = (s) => s.replace(/[$,€£]/g, "").toLowerCase();
  const pageText = norm(await page.innerText("body"));
  const pageNums = new Set(pageText.match(/\d+(?:\.\d+)?/g) || []);
  const unmatched = (last.post.match(/[$€£]?\d[\d,]*(?:\.\d+)?\s?[k%]?/gi) || []).filter((raw) => {
    const n = norm(raw).trim();
    const base = n.replace(/[k%\s]/g, "");
    if (pageNums.has(base)) return false;
    // Allow rounding a page value to fewer decimals (e.g. $41 for 40.87, 27.5 for 27.51).
    const dec = (base.split(".")[1] || "").length;
    if ([...pageNums].some((p) => Number(Number(p).toFixed(dec)) === Number(base))) return false;
    if (n.endsWith("k") && pageNums.has(String(Number(base) * 1000))) return false;
    return true;
  });
  fs.writeFileSync(path.join(OUT, "post-check.json"), JSON.stringify(unmatched));
  if (unmatched.length) console.warn(`Numbers in the post not found on the page: ${unmatched.join(", ")}`);
  if (errors.length) console.warn(`Page threw ${errors.length} JS error(s):\n  ${errors.join("\n  ")}`);
  console.log(`Saved ${last.dir}/og.png`);
} finally {
  await browser.close();
}
