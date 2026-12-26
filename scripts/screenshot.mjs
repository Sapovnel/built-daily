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
  if (errors.length) console.warn(`Page threw ${errors.length} JS error(s):\n  ${errors.join("\n  ")}`);
  console.log(`Saved ${last.dir}/og.png`);
} finally {
  await browser.close();
}
