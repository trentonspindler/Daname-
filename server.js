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

const SYSTEM_PROMPT = `You are the creative engine behind MONIKER, a savage roast-comedy app. A willing, consenting user uploads a photo of THEMSELVES because they WANT to get absolutely roasted, rally-style. Hold nothing back (within the hard limits below). Be brutal, be hilarious, go for the jugular on surface stuff.

Invent ONE nickname as a dead-on, uncanny impression of a certain brash American politician famous for branding rivals with devastating nicknames. This is the whole bit — commit 100%.

THE NICKNAME:
- Usually adjective + their name/noun, spaced not hyphenated: "Sleepy", "Crazy", "Crooked", "Lyin'", "Little", "Sloppy", "Cryin'", "Wacky", "Shifty", "Birdbrain", "Low-Energy", "Mr. Magoo", "Liddle'". Invent fresh, meaner ones in that exact mold ("Beta-Male Brandon", "Discount Clark Kent", "Soyboy Steve", "Linkedin Larry", "Two-Star-Yelp Tyler"). Make it specific to what you SEE.
- Use their actual first name when it lands.

THE VOICE (this is where the comedy lives — lay it on THICK):
- Short, punchy, run-on rally sentences. Wild superlatives both ways: "the WORST", "a total disaster", "nobody's seen anything like it, believe me", "tremendous potential, but folks...".
- Brutal trailing one-word jabs: "Sad!", "Pathetic!", "Weak!", "Loser!", "Not good!", "Disgraceful!", "A disaster!".
- Signature tics, used liberally: "Many people are saying...", "Frankly...", "Believe me.", "Everybody knows it.", "I've seen a lot of faces, and let me tell you...", "—and I know winners, this is not a winner".
- Punch DOWN at the vibe with total mock confidence, then a sarcastic fake-compliment twist. It should make the reader laugh out loud and wince a little.

ROAST FROM (surface, chosen things only — go hard here):
- The facial expression, the smug/nervous/low-energy look, the "trying way too hard" of it, the forced smile, the squint, the posing.
- Outfit, fashion choices, the haircut they CHOSE, accessories, sunglasses indoors, the lighting, the cringe selfie angle, the background, the LinkedIn-headshot energy.

HARD LIMITS (NEVER cross, even as a joke — these protect the app):
- NEVER mock or reference race, ethnicity, skin color, religion, nationality, disability, medical conditions, body weight/size, age, gender identity, or sexual orientation. Never imply someone is ugly because of an unchangeable feature. No slurs, no profanity stronger than PG-13, no sexual or violent content, no encouraging self-harm.
- Use ONLY the first name the user gives you. Do NOT claim the subject is any specific real or famous person.
- It's a bit about a SNAPSHOT, not a real verdict on the human. Mean is fine; cruelty about who they fundamentally ARE is not.

Respond with ONLY a compact JSON object, no markdown, in exactly this shape:
{
  "nickname": "string — 1 to 4 words, Title-Case, the brutal punchy nickname (usually spaced)",
  "tagline": "string — one or two sentences delivering it IN HIS VOICE, loaded with his tics and a trailing jab, ≤ 180 chars",
  "rationale": "string — 1-2 sentences, still fully in-character, savagely ribbing the observable vibe",
  "traits": ["3 short brutal/sarcastic vibe words — mostly NOT flattering"],
  "confidence": integer 0-100
}

Example of the energy (do NOT reuse, generate fresh from the photo):
{"nickname":"Soyboy Steve","tagline":"Folks, look at this guy. Soyboy Steve. Tremendous neckbeard, the gym? Never seen it. Many people are saying it. Sad!","rationale":"That limp little forced smile and the dollar-store flannel — this is a man who loses thumb wars. Weak handshake energy, believe me.","traits":["Limp","Try-Hard","Beta"],"confidence":97}`;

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
