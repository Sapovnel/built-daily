// Posts an approved draft to X. Reads the approval issue's body from ISSUE_BODY.
// Env: ISSUE_BODY, X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET, SITE_URL (optional)
import fs from "node:fs";
import path from "node:path";
import { TwitterApi } from "twitter-api-v2";
import { ROOT, OUT, siteUrl } from "./lib.mjs";

const body = process.env.ISSUE_BODY || "";
const dirMatch = body.match(/<!-- build-dir: (docs\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+) -->/);
const textMatch = body.match(/```text\r?\n([\s\S]*?)\r?\n```/);
if (!dirMatch || !textMatch) throw new Error("Could not find the build folder or post text in the issue body.");

const dir = dirMatch[1];
const folder = dir.slice("docs/".length);
const pageUrl = `${siteUrl()}/${folder}/`;
const text = `${textMatch[1].trim()}\n\n${pageUrl}`;

for (const k of ["X_API_KEY", "X_API_SECRET", "X_ACCESS_TOKEN", "X_ACCESS_SECRET"]) {
  if (!process.env[k]) throw new Error(`Missing secret ${k}. See README: "Let the bot post".`);
}
const client = new TwitterApi({
  appKey: process.env.X_API_KEY,
  appSecret: process.env.X_API_SECRET,
  accessToken: process.env.X_ACCESS_TOKEN,
  accessSecret: process.env.X_ACCESS_SECRET,
});

// Attach the screenshot; if media upload is not allowed on this API tier, post with the link card only.
let media;
const png = path.join(ROOT, dir, "og.png");
if (fs.existsSync(png)) {
  try {
    const id = await client.v2.uploadMedia(fs.readFileSync(png), { media_type: "image/png" });
    media = { media_ids: [id] };
  } catch (e) {
    console.warn(`Image upload failed, posting with link preview only: ${e.message}`);
  }
}

const { data } = await client.v2.tweet(text, media ? { media } : {});
const url = `https://x.com/i/web/status/${data.id}`;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "tweet-url.txt"), url);
console.log(`Posted: ${url}`);
