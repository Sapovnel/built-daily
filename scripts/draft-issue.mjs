// Writes out/issue.md: the approval card for today's build (opened as a GitHub issue by the workflow).
import fs from "node:fs";
import path from "node:path";
import { OUT, readLast } from "./lib.mjs";

const last = readLast();
const repo = process.env.GITHUB_REPOSITORY || "OWNER/REPO";
const sha = process.env.COMMIT_SHA || "main";
let errors = [];
try {
  errors = JSON.parse(fs.readFileSync(path.join(OUT, "page-errors.json"), "utf8"));
} catch {}
let qa = null;
try {
  qa = JSON.parse(fs.readFileSync(path.join(path.dirname(OUT), last.dir, "qa.json"), "utf8"));
} catch {}
const qaSection = qa
  ? `### Quality check: ${qa.passed ? "✅ passed" : "❌ failed"}
${qa.summary}${qa.repairs ? " (the AI fixed problems the first check found)" : ""}

${qa.tests
  .map((t) => `- **${t.name}**: ${t.inputs}\n${t.values.map((v) => `  - ${v.label}: page shows **${v.page ?? "nothing"}**${v.expected != null ? ` · independent check: ${v.expected} ${v.ok === false ? "❌" : v.ok ? "✅" : ""}` : ""}`).join("\n")}`)
  .join("\n")}
${qa.warnings.length ? `\n${qa.warnings.map((w) => `> ${w}`).join("\n")}\n` : ""}`
  : "";
let unmatched = [];
try {
  unmatched = JSON.parse(fs.readFileSync(path.join(OUT, "post-check.json"), "utf8"));
} catch {}

const intent = `https://x.com/intent/post?text=${encodeURIComponent(last.post)}&url=${encodeURIComponent(last.url)}`;
const image = `https://github.com/${repo}/blob/${sha}/${last.dir}/og.png?raw=true`;

const body = `## Day ${last.day}: ${last.title}

**What it is:** ${last.kind === "learn" ? "📚 learn something" : "🛠️ useful tool"}: ${last.use}

${last.idea ? `**Your idea:** ${last.idea}` : "**Idea:** invented by the AI"}

**Live page:** ${last.url}
_(GitHub Pages can take a minute or two to publish it.)_

![screenshot](${image})

${qaSection}
### Post text
Edit this block if you want to change the wording before approving:

\`\`\`text
${last.post}
\`\`\`

The link is added automatically, and X shows the screenshot as a preview card.
${unmatched.length ? `\n> [!WARNING]\n> **Check the numbers.** These numbers in the post don't appear on the page: ${unmatched.map((n) => `\`${n.trim()}\``).join(", ")}. Fix the text before posting.\n` : ""}${errors.length ? `\n> [!WARNING]\n> The page threw ${errors.length} JavaScript error(s) while loading. Open it and check before posting:\n> ${errors.map((e) => `\`${e.slice(0, 200)}\``).join("\n> ")}\n` : ""}
### Approve
- **Easiest:** open the [Studio](${new URL("../studio/", last.url).href}) to preview the post, edit it, and post it.
- **Post it yourself (free):** [open X with this post ready](${intent})
- **Let the bot post it:** add the \`approved\` label to this issue. This needs the X API secrets described in the README.
- **Skip it:** close this issue.

<!-- build-dir: ${last.dir} -->
`;

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "issue.md"), body);
fs.writeFileSync(path.join(OUT, "issue-title.txt"), `Day ${last.day}: ${last.title}`);
console.log(`Wrote out/issue.md`);
