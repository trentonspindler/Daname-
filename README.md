# MONIKER

> Discover the larger-than-life nickname you were born to wear.

MONIKER is a polished, mobile-first novelty web app. A user snaps or uploads a
photo, enters their name and email (with an optional, fully compliant marketing
opt-in), and an AI vision engine crowns them with one bombastic, good-natured
nickname — delivered on a shareable "Official Moniker Card."

It's a parody entertainment experience styled after a punchy, hyphenated
nickname-giving speaking style. **Results are fictional, PG, and never a real
judgment of any person.** Guardrails in the system prompt keep output flattering
and prevent commentary on protected characteristics.

![screens](https://img.shields.io/badge/mobile--first-yes-2ea44f) ![ai](https://img.shields.io/badge/AI-Claude%20Vision-6d5bff)

---

## Tech stack

- **Backend:** Node.js + Express (ES modules), `@anthropic-ai/sdk` for vision.
- **Frontend:** Vanilla HTML/CSS/JS — no build step. Mobile-first, camera capture,
  in-browser image resizing, native share sheet.
- **Deploy:** One-click on Railway (Nixpacks). Health check at `/healthz`.

## Features

- 📸 Native camera capture (`capture="user"`) + file upload, with client-side resize.
- 🤖 Claude vision generates a structured, guard-railed nickname result.
- ✅ Name / email collection + GDPR/CAN-SPAM-style **opt-in** marketing consent.
- 📜 Built-in Terms of Use and Privacy Policy modals.
- ⚡ Rate limiting, input validation, image size limits, no photo retention.
- 📱 Looks and feels like a premium studio product on phone or desktop.

---

## Run locally

```bash
npm install
cp .env.example .env        # then paste your ANTHROPIC_API_KEY
npm run dev                 # http://localhost:3000
```

You need an Anthropic API key: https://console.anthropic.com/settings/keys

---

## Deploy to Railway (web, mobile-friendly)

1. Push this repo to GitHub (this branch works fine).
2. Go to [railway.app](https://railway.app) → **New Project → Deploy from GitHub repo**.
3. Select the repo. Railway auto-detects Node and runs `npm start`.
4. Open the **Variables** tab and add:
   - `ANTHROPIC_API_KEY` = your key
   - *(optional)* `MONIKER_MODEL` = `claude-sonnet-4-6`
   - Do **not** set `PORT` — Railway injects it automatically.
5. Under **Settings → Networking**, click **Generate Domain**.
6. Visit the URL on your phone — it's installable to the home screen and fully
   mobile-optimized.

The included `railway.json` configures the start command, a `/healthz`
health check, and restart-on-failure.

> **Note on data:** opt-in submissions are appended to `data/submissions.jsonl`
> as a convenience. Railway's filesystem is **ephemeral**, so for production wire
> the `recordSubmission()` function in `server.js` to a database or your email
> platform (Mailchimp, Resend, etc.).

---

## Configuration

| Variable            | Required | Default              | Purpose                          |
| ------------------- | -------- | -------------------- | -------------------------------- |
| `ANTHROPIC_API_KEY` | ✅       | —                    | Auth for Claude vision           |
| `MONIKER_MODEL`     | ❌       | `claude-sonnet-4-6`  | Vision model id                  |
| `PORT`              | ❌       | `3000`               | Set automatically by Railway     |

## Project structure

```
server.js          Express API + static hosting + Claude vision call
railway.json       Railway deploy config
Procfile           Process definition (web)
public/
  index.html       App shell (intro → details → scan → result)
  styles.css       Premium dark UI, mobile-first
  app.js           Camera, resize, fetch, render, share, legal modals
```

## Disclaimer

This is a parody/entertainment app. It is not affiliated with, endorsed by, or
associated with any public figure, political party, or campaign. Generated
content is fictional and for amusement only.
