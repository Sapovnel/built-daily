// One function to call the AI, whichever provider is configured.
// Gemini is used when GEMINI_API_KEY is set (free tier); otherwise Claude. Force with PROVIDER=claude|gemini.
import Anthropic from "@anthropic-ai/sdk";

export const PROVIDER = (process.env.PROVIDER || (process.env.GEMINI_API_KEY ? "gemini" : "claude")).toLowerCase();
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-6";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";

/** Returns the model's text reply. With json: true, returns the parsed JSON object instead. */
export async function ask({ system, user, json = false, label = "request" }) {
  const text = PROVIDER === "gemini" ? await askGemini(system, user, json, label) : await askClaude(system, user, label);
  return json ? parseJson(text) : text;
}

function parseJson(text) {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("The AI did not return JSON.");
  return JSON.parse(text.slice(start, end + 1));
}

async function askGemini(system, user, json, label) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set.");
  // Free-tier models are often briefly overloaded (503) or rate-limited (429): wait and retry.
  const waits = [30, 60, 120, 240, 300]; // seconds, ~12.5 min total
  let res, data;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { maxOutputTokens: 65536, ...(json ? { responseMimeType: "application/json" } : {}) },
        }),
        signal: AbortSignal.timeout(15 * 60 * 1000),
      },
    );
    data = await res.json().catch(() => ({}));
    const retryable = [429, 500, 502, 503, 504].includes(res.status);
    if (res.ok || !retryable || attempt >= waits.length) break;
    console.warn(`Gemini ${res.status} (${data.error?.message ?? res.statusText}); retrying in ${waits[attempt]}s…`);
    await new Promise((r) => setTimeout(r, waits[attempt] * 1000));
  }
  if (!res.ok) throw new Error(`Gemini API ${res.status}: ${data.error?.message ?? res.statusText}`);
  const cand = data.candidates?.[0];
  if (!cand) throw new Error(`Gemini returned no answer (${data.promptFeedback?.blockReason ?? "unknown reason"}).`);
  if (cand.finishReason === "MAX_TOKENS") throw new Error("Output was cut off (MAX_TOKENS).");
  const text = (cand.content?.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join("");
  console.log(`Gemini ${GEMINI_MODEL} ${label}: in=${data.usageMetadata?.promptTokenCount} out=${data.usageMetadata?.candidatesTokenCount}`);
  return text;
}

async function askClaude(system, user, label) {
  const client = new Anthropic();
  const stream = client.beta.messages.stream({
    model: CLAUDE_MODEL,
    max_tokens: 64000,
    output_config: { effort: "high" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    messages: [{ role: "user", content: user }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error(`Claude declined (${msg.stop_details?.category ?? "no category"}).`);
  if (msg.stop_reason === "max_tokens") throw new Error("Output was cut off (max_tokens).");
  console.log(`Claude ${label}: in=${msg.usage.input_tokens} out=${msg.usage.output_tokens}`);
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}
