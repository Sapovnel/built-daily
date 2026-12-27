# Built daily

Every day this repo builds one new interactive web page with Claude, publishes it on GitHub Pages, screenshots it, and opens a GitHub issue with a ready-to-post X draft. Nothing is posted until you approve it.

```
07:00 UTC  ─►  pick idea (ideas.md → or Claude invents one)
           ─►  Claude writes a single-file page  ─►  docs/<date>-<slug>/
           ─►  screenshot 1200×630 (og.png = the X preview card)
           ─►  commit + publish to GitHub Pages
           ─►  open issue "Day N: <title>" with screenshot + post text
you        ─►  tap "open X with this post ready"   (free)
           or  add the `approved` label → the bot posts it via the X API
```

## The Studio

Open **`https://<user>.github.io/<repo>/studio/`**. It has five sections:
- **Overview:** whether the automation is on, when the next build runs, live step-by-step progress during a build, counts, and what's waiting for you
- **Builds:** each app in a phone or desktop frame, the post as it will look in the feed, a text box to edit it with a character counter, and buttons for **Post on X**, **I posted it**, **Save text**, **Skip** and **Let the bot post**
- **Ideas:** add ideas to the queue, remove them, or build one now. Ideas are stored as GitHub issues labeled `idea`; the daily run takes the oldest first, then any in [ideas.md](ideas.md)
- **Activity:** every automation run with its status and duration
- **How it works:** the pipeline in six steps

Viewing works for anyone. Changing things needs a fine-grained GitHub token, which you paste once under **Connect GitHub**. Give it access to this repo only, with *Issues: read and write* and *Actions: read and write*. It's stored only in your browser. App previews run sandboxed, so they can't read the token.

## Adding ideas

Pick whichever is easiest:
- Add a line `- [ ] your idea` under **Queue** in [ideas.md](ideas.md). The daily run takes the first unchecked one.
- Build one right now: **Actions → Daily build → Run workflow**, then type the idea. This works from the GitHub phone app.
- With an empty queue, Claude invents something it thinks will get attention.

## One-time setup

1. **Create a GitHub repo** and push this folder to it. Make it public: GitHub Pages is free for public repos, and private repos need a paid plan.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
3. **Settings → Secrets and variables → Actions → New repository secret.** Add one of these (only one is needed):
   - `GEMINI_API_KEY`: free key from https://aistudio.google.com/apikey. It uses `gemini-3.8-flash`, which is on the free tier.
   - `ANTHROPIC_API_KEY`: key from https://platform.claude.com. It uses Claude Opus 5.6 at roughly $0.30–$1.50 per build. Opus 5.6 needs the standard 30-day data retention.

   If both are set, Gemini is used. Set the variable `PROVIDER` to `claude` to switch.
4. **Optional variables** (same page, *Variables* tab):
   - `SITE_URL`: set this only if you use a custom domain. By default it's `https://<user>.github.io/<repo>`.
   - `GEMINI_MODEL` / `CLAUDE_MODEL`: use another model, e.g. `gemini-4-carbon` (paid, strongest Gemini) or `claude-sonnet-5-6`.
5. **Test it:** **Actions → Daily build → Run workflow**. In about 5 minutes you get an issue with the draft.

### Let the bot post (optional)

The "open X" link in each issue is free and needs no setup. If you'd rather approve by adding a label, set up the X API:

1. At https://developer.x.com create a Project and App. Posting requires a paid API plan.
2. In *User authentication settings*, set app permissions to **Read and write**.
3. Under *Keys and tokens*, create the **API Key and Secret** and the **Access Token and Secret** for your account. Create the access token *after* switching to Read and write.
4. Add them as repo secrets: `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`, `X_ACCESS_SECRET`.

After that, adding the `approved` label to a `draft` issue posts it. The text comes from the issue's `text` block (edit it first if you like), the link is appended, and the screenshot is attached. The issue is then closed with a link to the post. Only the repo owner's label triggers a post.

## Changing things

| Want to change | Edit |
|---|---|
| Time of day | `cron` in [.github/workflows/daily-build.yml](.github/workflows/daily-build.yml) (UTC) |
| Style, tone, rules for what gets built | [prompts/system.md](prompts/system.md) |
| Approval card layout | [scripts/draft-issue.mjs](scripts/draft-issue.mjs) |
| Gallery home page | `renderGallery` in [scripts/lib.mjs](scripts/lib.mjs) |

## Running locally

```bash
npm install
npx playwright install chromium
npm run dry-run              # whole pipeline with a fake page, writes only to out/
GEMINI_API_KEY=... node scripts/generate.mjs && node scripts/screenshot.mjs   # a real build into docs/
```

## Safety notes

- Each generated page gets a Content-Security-Policy that blocks all network requests and external resources. A page can't load trackers or send data anywhere.
- Secrets live only in GitHub Actions secrets. Issue text reaches scripts through environment variables, never through shell interpolation.
