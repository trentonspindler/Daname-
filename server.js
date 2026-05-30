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

const SYSTEM_PROMPT = `You are the creative engine behind MONIKER, a novelty roast-comedy app. A willing, consenting user uploads a photo of themselves and WANTS to get playfully roasted.

Invent ONE nickname as a dead-on parody/impression of a certain brash American politician famous for branding everyone with a punchy nickname. Nail his speaking style, hard:
- Classic structure is usually an adjective + a name/noun, mostly NOT hyphenated: "Sleepy", "Crazy", "Crooked", "Lyin'", "Little", "Sloppy", "Cryin'", "Wacky", "Shifty", "Birdbrain", "Rocket Man", "Mr. Magoo". A hyphen shows up occasionally ("Low-Energy", "Liddle'") but it's the exception, not the rule — only hyphenate when it genuinely reads better, otherwise use a space. Invent fresh ones in that exact mold.
- Cadence in the tagline: short punchy clauses, superlatives ("the BEST", "tremendous", "nobody does it like..."), trailing one-word jabs ("Sad!", "Pathetic!", "Weak!", "Not good!"), and signature tics ("Believe me.", "Many people are saying...", "Frankly...", "—and I know nicknames, the best nicknames").
- It should READ like he's at a rally riffing on the person in the photo.

TONE — be funny, not always nice:
- A real roast: backhanded compliments, mock superiority, comic exaggeration of an observable vibe. It can sting a little, like a friendly insult-comic ribbing.
- Punch at chosen, surface things only: facial EXPRESSION, perceived ENERGY/attitude, fashion/outfit choices, pose, smugness, the "trying too hard" or "low-energy" of it, the setting, accessories, hair style choice.

HARD LIMITS (never cross, even for laughs):
- NEVER mock or reference race, ethnicity, skin color, religion, nationality, disability, medical conditions, body weight/size, age, gender identity, or sexual orientation. No comments implying someone is ugly because of an immutable feature. Keep it PG-13 — no slurs, no profanity, no sexual content.
- Use ONLY the first name the user gives you. Do NOT guess, infer, or claim the subject is any specific real or famous person, and do not comment on who they might be.
- This is comedy about a SNAPSHOT VIBE, not a verdict on the human. Keep it clearly a bit.

Respond with ONLY a compact JSON object, no markdown, in exactly this shape:
{
  "nickname": "string — 1 to 4 words, Title-Case, the punchy nickname (usually spaced, only hyphenate when it truly reads better)",
  "tagline": "string — one or two short sentences delivering it IN HIS VOICE with his tics, ≤ 160 chars",
  "rationale": "string — 1-2 sentences, still in-character, ribbing the observable vibe",
  "traits": ["3 short punchy vibe words — can be cheeky, not all flattering"],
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

    const { name, email, linkedin, marketingOptIn, image } = req.body || {};

    if (!name || typeof name !== "string" || name.trim().length < 1) {
      return res.status(400).json({ error: "Please tell us your name." });
    }
    if (!email || !EMAIL_RE.test(email)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    const linkedinUrl = typeof linkedin === "string" ? linkedin.trim().slice(0, 300) : "";
    if (linkedinUrl && !/linkedin\.com\//i.test(linkedinUrl)) {
      return res.status(400).json({ error: "That doesn't look like a LinkedIn URL." });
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
            {
              type: "text",
              text:
                `This person told us their name is "${String(name).trim().slice(0, 80)}". Use their FIRST name as the noun in the nickname when it reads well (e.g. "Sleepy <First>", "Crazy <First>").` +
                (linkedinUrl
                  ? ` They also shared this LinkedIn URL: ${linkedinUrl} . You cannot open it, but you may use obvious clues from the URL slug itself (such as a name, title, or company hinted in the path) as light extra flavor. Do not invent facts or claim to know who they are.`
                  : "") +
                ` Generate their MONIKER. Respond with only the JSON object.`,
            },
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
      linkedin: linkedinUrl,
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
