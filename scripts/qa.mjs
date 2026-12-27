// Quality check: proves a build really works before anyone sees it.
//
//   node scripts/qa.mjs [--fix] [--all | <docs/folder> ...]
//
// With no folder it checks the latest build (out/last.json). For each page it:
//   1. loads it in a real browser at phone and desktop size: no errors, something to interact with, fits on a phone
//   2. has the AI write 3 real-use scenarios, then a robot types them in and reads the results
//   3. has a SEPARATE AI call, which never sees the code or the results, work out the correct answers from the
//      page's own explanation, and compares them with what the page showed
// With --fix, a failing page is sent back to the AI with the exact problems (up to 2 rounds).
// Writes docs/<folder>/qa.json, records the result in builds.json, exits 1 if any page still fails.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ask } from "./llm.mjs";
import { ROOT, OUT, DOCS, siteUrl, readManifest, writeManifest, readLast, injectHead, stripHead } from "./lib.mjs";

const FIX = process.argv.includes("--fix");
const MAX_REPAIRS = 2;
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const manifest = readManifest();
const targets = process.argv.includes("--all")
  ? manifest.map((b) => `docs/${b.folder}`)
  : args.length ? args : [readLast().dir];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
const changed = [];
let anyFailed = false;

try {
  for (const dir of targets) {
    const folder = path.basename(dir);
    const entry = manifest.find((b) => b.folder === folder) || {};
    const file = path.join(ROOT, dir, "index.html");
    console.log(`\n=== Quality check: ${entry.title || folder}`);

    let report;
    try {
      for (let round = 0; ; round++) {
        report = await check(file, entry);
        printReport(report);
        if (report.passed || !FIX || round >= MAX_REPAIRS) break;
        console.log(`\n→ Asking the AI to fix ${report.failures.length} problem(s) (repair ${round + 1}/${MAX_REPAIRS})…`);
        await repair(file, entry, report);
        if (!changed.includes(dir)) changed.push(dir);
      }
    } catch (err) {
      // Couldn't finish (e.g. the AI is down). Count it as not passed, but keep the last real result on file.
      console.error(`✗ Could not finish the check for ${folder}: ${err.message}`);
      anyFailed = true;
      continue;
    }

    report.repairs = changed.includes(dir);
    fs.writeFileSync(path.join(ROOT, dir, "qa.json"), JSON.stringify(report, null, 2));
    if (entry.folder) entry.qa = { passed: report.passed, summary: report.summary, checkedAt: report.checkedAt };
    if (!report.passed) anyFailed = true;
  }
} finally {
  await browser.close();
}

writeManifest(manifest);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "qa-changed.json"), JSON.stringify(changed));
if (anyFailed) {
  console.error("\n✗ Quality check failed. The page is not good enough to publish.");
  process.exit(1);
}
console.log("\n✓ Quality check passed.");

// ---------------------------------------------------------------------------

async function check(file, entry) {
  const url = pathToFileURL(file).href;
  const html = fs.readFileSync(file, "utf8");
  const checks = [];
  const warnings = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok, detail });

  // ---- 1. basics on phone and desktop ----
  let visibleText = "";
  for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 800 }]]) {
    const { page, errors } = await open(url, viewport, label === "phone");
    const info = await page.evaluate(() => {
      const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
      const controls = [...document.querySelectorAll("input, select, textarea, button, [role=slider], [role=button], [contenteditable]")].filter(visible);
      return {
        controls: controls.length,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        textLength: document.body.innerText.trim().length,
        text: document.body.innerText,
      };
    });
    if (label === "phone") {
      visibleText = info.text;
      add("Has something to use (inputs or buttons)", info.controls > 0, `${info.controls} controls`);
      add("Fits a phone screen (no sideways scrolling)", info.overflow <= 2, info.overflow > 2 ? `page is ${info.overflow}px wider than the screen` : "");
      add("Has real content", info.textLength > 150, `${info.textLength} characters of text`);
    }
    add(`Loads without errors (${label})`, errors.length === 0, errors.slice(0, 3).join(" | "));
    await page.close();
  }

  // ---- 2. real-use scenarios written by the AI (it never states expected results) ----
  const plan = await ask({
    label: "qa-plan",
    json: true,
    system: `You are a QA tester. You get the HTML of a small web tool. Write exactly 3 realistic scenarios a real visitor would try, each with clearly DIFFERENT inputs (one typical, one small/edge, one large).
For each scenario give the steps to perform and the result elements to read afterwards.
- Use CSS selectors that exist in this HTML exactly (prefer #id).
- action is one of: "fill" (text/number/range input; value as a string), "select" (a <select>; value = option value), "click" (button, chip, tab), "check" (checkbox).
- Read only elements that show results that depend on the inputs (prefer the main numbers). Give each a short label.
- "inputs_described": the scenario's full inputs in plain words, including any default values left unchanged that affect the result.
Do NOT calculate or state expected results.
Reply with JSON only: {"tests":[{"name":"...","inputs_described":"...","steps":[{"action":"fill","selector":"#x","value":"123"}],"read":[{"selector":"#y","label":"..."}]}]}`,
    user: stripHead(html),
  });
  const tests = (plan.tests || []).slice(0, 4);
  add("Real-use scenarios written", tests.length >= 2, `${tests.length} scenarios`);

  const results = [];
  for (const t of tests) {
    const { page, errors } = await open(url, { width: 390, height: 844 }, true);
    const r = { name: t.name, inputs: t.inputs_described, fields: [], values: [], problems: [] };
    for (const st of t.steps || []) {
      try {
        const loc = page.locator(st.selector).first();
        await loc.waitFor({ state: "attached", timeout: 3000 });
        r.fields.push({ selector: st.selector, action: st.action, value: st.value, label: await fieldLabel(page, st.selector) });
        if (st.action === "fill") {
          const type = await loc.evaluate((el) => el.type);
          if (type === "range") await loc.evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }, String(st.value));
          else { await loc.fill(String(st.value), { timeout: 3000 }); await loc.dispatchEvent("change"); }
        } else if (st.action === "select") await loc.selectOption(String(st.value), { timeout: 3000 });
        else if (st.action === "check") await loc.check({ timeout: 3000 });
        else await loc.click({ timeout: 3000 });
        await sleep(150);
      } catch (e) {
        r.problems.push(`Step "${st.action} ${st.selector}" failed: ${e.message.split("\n")[0]}`);
      }
    }
    await sleep(600);
    for (const rd of t.read || []) {
      const text = await page.locator(rd.selector).first().innerText({ timeout: 2000 }).catch(() => null);
      if (text == null) r.problems.push(`Result "${rd.label}" (${rd.selector}) not found`);
      r.values.push({ label: rd.label, selector: rd.selector, page: text == null ? null : text.trim().slice(0, 160) });
    }
    if (errors.length) r.problems.push(`JavaScript errors: ${errors.slice(0, 2).join(" | ")}`);
    results.push(r);
    await page.close();
  }
  for (const r of results) add(`Scenario works: ${r.name}`, r.problems.length === 0, r.problems.join("; "));

  const shown = results.map((r) => r.values.map((v) => v.page).join("|"));
  if (results.length >= 2) add("Results change when the inputs change", new Set(shown).size > 1, new Set(shown).size > 1 ? "" : "every scenario showed exactly the same results");

  // ---- 3. independent check: a separate AI call works out the right answers without the code or the page's results ----
  const toVerify = results.filter((r) => !r.problems.length && r.values.length);
  if (toVerify.length) {
    const verdict = await ask({
      label: "qa-verify",
      json: true,
      system: `You independently check a web tool's answers. You get the text the page shows a visitor (its explanation, labels and stated assumptions) and some scenarios with the visitor's inputs.
For each value to check, work out the correct value yourself, using the method and assumptions the page states, plus correct real-world knowledge. Do the arithmetic carefully, step by step, in "work".
You do NOT see what the page displayed for these scenarios. Do not reuse numbers the page shows for its default example unless they are fixed constants.
If you cannot know the correct value because the page does not state a needed assumption, set "confident": false and name the missing assumption in "note".
Also list any statement on the page that is factually false or misleading in "fact_problems" (empty if none).
Reply with JSON only: {"tests":[{"name":"...","values":[{"label":"...","work":"...","expected":123.45,"unit":"$|%|hours|...","confident":true,"note":""}]}],"fact_problems":[]}
"expected" must be a plain number, or null when the value is not a number.`,
      user: `PAGE TEXT (default state):\n${visibleText.slice(0, 15000)}\n\nSCENARIOS:\n${JSON.stringify(
        toVerify.map((r) => ({
          name: r.name,
          inputs: r.inputs,
          fields_changed: r.fields.map((f) => `${f.label || f.selector}: ${f.action === "click" ? "clicked" : f.value}`),
          values_to_check: r.values.map((v) => v.label),
        })),
        null,
        2,
      )}`,
    });

    for (const r of toVerify) {
      const vt = (verdict.tests || []).find((x) => x.name === r.name) || (verdict.tests || [])[toVerify.indexOf(r)];
      for (const v of r.values) {
        const ev = vt?.values?.find((x) => x.label === v.label) || vt?.values?.[r.values.indexOf(v)];
        const pageNum = firstNumber(v.page);
        v.expected = ev?.expected ?? null;
        v.note = ev?.note || "";
        if (!ev || ev.expected == null || pageNum == null) continue;
        if (!ev.confident) { warnings.push(`${r.name} / ${v.label}: not independently verifiable (${ev.note || "missing assumption"})`); continue; }
        v.ok = close(pageNum, Number(ev.expected));
        add(`Correct answer: ${r.name} / ${v.label}`, v.ok, v.ok ? `page ${v.page} ≈ expected ${ev.expected}` : `page shows ${v.page}, independent check expects ${ev.expected}${ev.unit ? " " + ev.unit : ""}. Working: ${String(ev.work || "").slice(0, 400)}`);
      }
    }
    for (const f of verdict.fact_problems || []) warnings.push(`Possible factual problem: ${f}`);
  }

  const failures = checks.filter((c) => !c.ok);
  const verified = checks.filter((c) => c.name.startsWith("Correct answer") && c.ok).length;
  return {
    passed: failures.length === 0,
    checkedAt: new Date().toISOString(),
    summary: failures.length
      ? `${failures.length} of ${checks.length} checks failed`
      : `${checks.length} checks passed · ${results.length} real-use scenarios · ${verified} answers verified independently`,
    checks,
    failures,
    warnings,
    tests: results,
  };
}

async function open(url, viewport, mobile) {
  const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(url, { waitUntil: "load" });
  await sleep(1200);
  return { page, errors };
}

async function fieldLabel(page, selector) {
  return page.locator(selector).first().evaluate((el) => {
    const byFor = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    const text = (byFor && byFor.innerText) || el.getAttribute("aria-label") || el.closest("label")?.innerText || el.getAttribute("placeholder") || el.innerText || el.name || "";
    return text.replace(/\s+/g, " ").trim().slice(0, 80);
  }).catch(() => "");
}

function firstNumber(text) {
  const m = String(text ?? "").replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

// Allows display rounding: within 1.5% or 0.05 absolute.
function close(a, b) {
  return Math.abs(a - b) <= Math.max(Math.abs(b) * 0.015, 0.05);
}

async function repair(file, entry, report) {
  const system = fs.readFileSync(path.join(ROOT, "prompts", "system.md"), "utf8").replaceAll("{DAY}", String(entry.day ?? ""));
  const problems = report.failures.map((f) => `- ${f.name}: ${f.detail}`).join("\n");
  const reply = await ask({
    label: "qa-repair",
    system,
    user: `You built the page below. An automated quality check (a real browser plus an independent recalculation) found these problems:

${problems}

Fix every problem so the page truly works for a real visitor. Keep the idea, design and everything that works.
- If a result is wrong, fix the calculation. If the calculation is right but depends on an assumption the page doesn't show, show that assumption clearly on the page.
- Every input needs an id and a visible <label for=...>. Results must update as the visitor changes inputs.
Reply with ONLY the complete corrected page inside <html_file>...</html_file>.

<html_file>
${stripHead(fs.readFileSync(file, "utf8"))}
</html_file>`,
  });
  const m = reply.match(/<html_file>\s*([\s\S]*?)\s*<\/html_file>/);
  if (!m || !/<\/head>/i.test(m[1])) throw new Error("The repair reply did not contain a full page.");
  const pageUrl = `${siteUrl()}/${path.basename(path.dirname(file))}/`;
  fs.writeFileSync(file, injectHead(m[1], { title: entry.title || "", tagline: entry.tagline || "" }, pageUrl));
}

function printReport(r) {
  for (const c of r.checks) console.log(`${c.ok ? "  ✓" : "  ✗"} ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
  for (const w of r.warnings) console.log(`  ! ${w}`);
  console.log(`  → ${r.passed ? "PASSED" : "FAILED"}: ${r.summary}`);
}
