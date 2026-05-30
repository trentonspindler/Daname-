import express from "express";
import compression from "compression";
import rateLimit from "express-rate-limit";
import Anthropic from "@anthropic-ai/sdk";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const MODEL = process.env.MONIKER_MODEL || "claude-sonnet-4-6";
const MAX_IMAGE_BYTES = 6 * 1024 * 1024; // ~6MB decoded ceiling for safety
const DATA_DIR = path.join(__dirname, "data");
const SUBMISSIONS_FILE = path.join(DATA_DIR, "submissions.jsonl");

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const app = express();
app.set("trust proxy", 1);
app.use(compression());
app.use(express.json({ limit: "12mb" }));
app.use(
  express.static(path.join(__dirname, "public"), {
    maxAge: "1h",
    setHeaders: (res, filePath) => {
      if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
    },
  })
);

const analyzeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "You're going through these a little fast. Give it a moment and try again." },
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SYSTEM_PROMPT = `You are the creative engine behind MONIKER, a lighthearted novelty entertainment app.

Given a photo of a willing user (who has consented), invent a single playful nickname in the bombastic, superlative, hyphenated style of a brash American politician known for handing out punchy nicknames (think "Low-Energy", "Rocket Man", "Little", "Crazy", "Tremendous"). The nickname is a parody/impression of that *speaking style* — it is NOT about real political content.

STRICT RULES:
- The nickname MUST be good-natured, flattering-leaning, and PG. Comedy from over-the-top bravado, never from insults.
- NEVER reference, mock, or infer race, ethnicity, religion, nationality, disability, body weight, age, gender identity, sexual orientation, or attractiveness in a demeaning way.
- Do NOT identify or name any real person. Treat the subject as an anonymous everyday person.
- Base the nickname on neutral, observable vibes only: expression, energy, style of clothing, hair, accessories, setting, mood. If the image has no clear person, invent a fun generic one.
- Keep it clearly a joke. No politics, no real political figures, no current events.

Respond with ONLY a compact JSON object, no markdown, in exactly this shape:
{
  "nickname": "string — 1 to 4 words, Title-Case, the hyphenated punchy nickname",
  "tagline": "string — one short ALL-IN bombastic sentence delivering the nickname, ≤ 140 chars",
  "rationale": "string — 1-2 sentences, playful, explaining the observable vibe behind it",
  "traits": ["3 short positive vibe words"],
  "confidence": integer 0-100
}`;

function parseModelJson(text) {
  const cleaned = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("No JSON object in model output");
  return JSON.parse(cleaned.slice(start, end + 1));
}

async function recordSubmission(entry) {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.appendFile(SUBMISSIONS_FILE, JSON.stringify(entry) + "\n", "utf8");
  } catch (err) {
    // Storage is best-effort (Railway's FS is ephemeral). Never block the user on it.
    console.error("Could not persist submission:", err.message);
  }
}

app.get("/healthz", (_req, res) => res.json({ ok: true, model: MODEL }));

app.post("/api/analyze", analyzeLimiter, async (req, res) => {
  try {
    if (!process.env.ANTHROPIC_API_KEY) {
      return res.status(503).json({ error: "The service isn't configured yet. (Missing API key.)" });
    }

    const { name, email, marketingOptIn, image } = req.body || {};

    if (!name || typeof name !== "string" || name.trim().length < 1) {
      return res.status(400).json({ error: "Please tell us your name." });
    }
    if (!email || !EMAIL_RE.test(email)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    if (!image || typeof image !== "string" || !image.startsWith("data:image/")) {
      return res.status(400).json({ error: "Please add a photo first." });
    }

    const match = image.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (!match) {
      return res.status(400).json({ error: "That image format isn't supported. Use JPG, PNG, or WebP." });
    }
    const mediaType = match[1];
    const base64 = match[2];
    if (Buffer.byteLength(base64, "base64") > MAX_IMAGE_BYTES) {
      return res.status(413).json({ error: "That photo is a bit large. Try a smaller one." });
    }

    const message = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 400,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
            { type: "text", text: "Generate this person's MONIKER. Respond with only the JSON object." },
          ],
        },
      ],
    });

    const textBlock = message.content.find((b) => b.type === "text");
    if (!textBlock) throw new Error("Empty model response");

    const result = parseModelJson(textBlock.text);

    await recordSubmission({
      ts: new Date().toISOString(),
      name: String(name).slice(0, 120),
      email: String(email).slice(0, 200),
      marketingOptIn: Boolean(marketingOptIn),
      nickname: result.nickname,
      ip: req.ip,
    });

    return res.json({
      nickname: String(result.nickname || "The Natural"),
      tagline: String(result.tagline || ""),
      rationale: String(result.rationale || ""),
      traits: Array.isArray(result.traits) ? result.traits.slice(0, 3).map(String) : [],
      confidence: Number.isFinite(result.confidence) ? Math.max(0, Math.min(100, result.confidence)) : 90,
    });
  } catch (err) {
    console.error("Analyze error:", err);
    const status = err?.status || 500;
    return res
      .status(status >= 400 && status < 600 ? status : 500)
      .json({ error: "We couldn't generate your moniker just now. Please try again in a moment." });
  }
});

app.listen(PORT, () => {
  console.log(`MONIKER running on port ${PORT} (model: ${MODEL})`);
});
