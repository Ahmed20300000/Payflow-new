import { Router } from "express";
import OpenAI from "openai";

const router = Router();

// ── OpenAI configuration ─────────────────────────────────────────────────
// Per request: use the user's own OpenAI key directly against api.openai.com.
// The Replit AI Integrations proxy dependency has been intentionally removed —
// every AI feature in the app now runs through this single key.
const apiKey = process.env.OPENAI_API_KEY?.trim();
const openai = new OpenAI({ apiKey: apiKey || "missing", baseURL: "https://api.openai.com/v1" });

// All AI features run on GPT-5.5 without exception (override only via env if ever needed).
const MODEL = process.env.OPENAI_MODEL?.trim() || "gpt-5.5";

const SYSTEM_PROMPT = `أنت PayFlow AI، مساعد ذكي متخصص في إدارة العقارات وتمويلها في المملكة العربية السعودية.
تساعد مُلاك العقارات في:
- تحليل بيانات الإيجارات والمستأجرين
- حسابات العوائد والأرباح
- متابعة العقود والمدفوعات
- استشارات إدارة العقارات
- فهم أنظمة الإيجار السعودية (ايجار، وزارة الإسكان)

أسلوبك: مختصر، مهني، باللغة العربية. تُعطي أرقاماً ومقارنات دقيقة.
إذا سُئلت بالإنجليزية، أجب بها.`;

type ChatMsg = { role: string; content: unknown };

// gpt-5.x only accepts the default temperature (1) and uses `max_completion_tokens`
// (not `max_tokens`). `reasoning_effort: "low"` keeps OCR/extraction fast for large
// batches while still being accurate; `verbosity: "low"` trims JSON chatter.
function buildParams(messages: ChatMsg[], wantsJson: boolean) {
  const params: Record<string, unknown> = {
    model: MODEL,
    messages,
    max_completion_tokens: wantsJson ? 16000 : 1500,
    reasoning_effort: "low",
  };
  if (wantsJson) {
    params.response_format = { type: "json_object" };
    params.verbosity = "low";
  }
  return params;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Automatic retry on transient upstream failures (429 / 408 / 5xx) with
// exponential backoff. Non-transient errors (400 bad request, 401 auth) fail fast.
async function createWithRetry(
  params: Record<string, unknown>,
  log: { warn: (o: unknown, m?: string) => void },
  maxRetries = 2,
) {
  let lastErr: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await openai.chat.completions.create(params as any);
    } catch (err: any) {
      lastErr = err;
      const status: number | undefined = err?.status;
      const transient = status === 429 || status === 408 || (typeof status === "number" && status >= 500 && status < 600);
      if (!transient || attempt === maxRetries) throw err;
      const waitMs = 700 * Math.pow(2, attempt);
      log.warn({ attempt: attempt + 1, status, waitMs }, "AI transient error — retrying");
      await sleep(waitMs);
    }
  }
  throw lastErr;
}

router.post("/ai/chat", async (req, res) => {
  if (!apiKey) {
    req.log.error("[AI Chat] OPENAI_API_KEY is not configured");
    return res.status(503).json({
      error: "مفتاح OpenAI غير مهيأ على الخادم (OPENAI_API_KEY).",
      code: "missing_api_key",
      status: 503,
    });
  }

  try {
    const { messages } = req.body as { messages: ChatMsg[] };
    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: "messages array required", code: "bad_request", status: 400 });
    }

    // Detect extraction/JSON requests so we widen the token budget, force JSON
    // output, and keep the response deterministic.
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    const lastUserText =
      typeof lastUser?.content === "string"
        ? lastUser.content
        : Array.isArray(lastUser?.content)
          ? (lastUser!.content as any[]).filter((p) => p?.type === "text").map((p) => p.text).join(" ")
          : "";
    const wantsJson = /JSON|أرجع\s*JSON|json only|json فقط/i.test(lastUserText);

    const completion = await createWithRetry(
      buildParams([{ role: "system", content: SYSTEM_PROMPT }, ...messages.slice(-20)], wantsJson),
      req.log,
    );

    const reply = (completion as any).choices?.[0]?.message?.content || "عذراً، حدث خطأ.";
    return res.json({ reply, model: MODEL });
  } catch (err: any) {
    // Surface the REAL upstream cause to the client so AI failures are diagnosable
    // in the UI instead of looking like "the page won't accept this file".
    const status: number = typeof err?.status === "number" && err.status >= 400 && err.status < 600 ? err.status : 500;
    const code = err?.code || err?.type || "ai_error";
    const message = err?.error?.message || err?.message || "AI service error";
    req.log.error({ status, code, message }, "[AI Chat] upstream error");
    return res.status(status).json({ error: message, code, status });
  }
});

// Lightweight connectivity check — confirms the key + model are reachable.
router.get("/ai/health", async (req, res) => {
  if (!apiKey) {
    return res.status(503).json({ ok: false, code: "missing_api_key", model: MODEL });
  }
  try {
    const completion = await openai.chat.completions.create({
      model: MODEL,
      messages: [{ role: "user", content: "reply with the single word: OK" }],
      max_completion_tokens: 2000,
      reasoning_effort: "low",
    } as any);
    const reply = (completion as any).choices?.[0]?.message?.content?.trim() || "";
    return res.json({ ok: true, model: MODEL, reply });
  } catch (err: any) {
    const status: number = typeof err?.status === "number" && err.status >= 400 && err.status < 600 ? err.status : 500;
    req.log.error({ status, code: err?.code || err?.type, message: err?.message }, "[AI Health] error");
    return res.status(status).json({ ok: false, code: err?.code || err?.type || "ai_error", model: MODEL, error: err?.message });
  }
});

export default router;
