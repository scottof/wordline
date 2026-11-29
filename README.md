<img src="docs/wordline-logo.png" alt="Wordline logo" width="120">

# Wordline

**Word cues for people with aphasia, on Even Realities G2 glasses.**

People with aphasia (often after a stroke) know what they want to say but cannot find the word. In a real
conversation (pharmacy, GP, café) they look down at a phone AAC app, lose eye contact, or give up.
Wordline listens to the other person and shows, on the lens, the **first sound** of the 3 words the user most
likely needs next (`pre...  rec...  ib...`), so they still retrieve the word themselves. Tap shows the full word.
A speech therapist or family member prepares the context in Telegram beforehand and gets a recap afterwards.

Built for the Even Realities "Heads Up" hackathon.

**Demo video (1:23):** [docs/wordline-demo.mp4](docs/wordline-demo.mp4)
**Tracks:** 04 AI Assistants & Work (main, OpenRouter + Claude), 01 Messaging & News (Telegram bot).

> Communication aid, not a medical device. No diagnosis, no therapy claims. No audio is stored.

## How it works

1. **Before:** the carer pairs with the glasses and sends a context card to the Telegram bot:
   `/card Pharmacy: ibuprofen, 400 mg, prescription, receipt, headache, card payment`
2. **During:** the glasses mic streams to the backend in ~2 s voice chunks → Groq Whisper transcribes →
   Claude (via OpenRouter) picks the 3 card words most likely needed next → the lens shows their first sounds.
3. **On the lens:** scroll to choose a cue · **tap** = show the full word in big type for 4 s ·
   **double tap** = "I said it" (no reveal needed) · **long press** = show all 3 words.
4. **After:** end the conversation (double tap on the idle screen, or the button on the phone page).
   The carer gets a recap in Telegram:
   ```
   Wordline recap: Pharmacy (4 min)
   Said from the first sound: prescription, receipt
   Needed the full word: ibuprofen
   Summary: Asked for ibuprofen 400 mg, paid by card.
   ```

```
G2 glasses ◀─BLE─▶ Even app WebView: glasses/ (Vite + TS, Even Hub SDK)
                        │  HTTP (whitelisted host in app.json)
                        ▼
                 server/ (Node + Express + TS)
                  ├─ POST /stt            → Groq whisper-large-v3-turbo
                  ├─ POST /cues           → OpenRouter (anthropic/claude-haiku-5.5), only card words pass
                  ├─ /session/start|event|end → recap to Telegram
                  ├─ /pair/new, /pair/status, /card/active
                  ├─ Telegram bot (grammY, long polling): /start /pair /card /cards /recap
                  └─ storage: JSON file (server/data/store.json)
```

No API keys live in the glasses app: everything goes through the backend.

## Setup

Requirements: Node 22+, a Telegram bot token ([@BotFather](https://t.me/BotFather)), a
[Groq](https://console.groq.com/keys) key and an [OpenRouter](https://openrouter.ai/keys) key.

```bash
git clone <this repo> wordline && cd wordline
cp .env.example server/.env      # fill in TELEGRAM_BOT_TOKEN, GROQ_API_KEY, OPENROUTER_API_KEY
(cd server && npm install)
(cd glasses && npm install)
```

Run (three terminals):

```bash
cd server && npm run dev          # backend + Telegram bot on :8787
cd glasses && npm run dev         # glasses web app on :5173
cd glasses && npm run simulate    # Even Hub simulator (uses your Mac mic)
```

Then:

1. The lens shows a 6-digit code. In Telegram send `/start`, then `/pair <code>` to your bot.
2. Send a card: `/card Pharmacy: ibuprofen, 400 mg, prescription, receipt, headache, card payment`.
3. Speak as the "clerk" ("Hi, what can I get you? Do you have a prescription?"). Cues appear on the lens.
4. End with the **End conversation and send recap** button on the phone page; the recap arrives in Telegram.

Check the OpenRouter integration on its own: `cd server && npm run check:openrouter`.

### Scripted demo

`./scripts/demo.sh` plays the simulator part of the demo while you screen-record and narrate: the clerk's
lines (spoken out loud, or typed in with `--inject`), reveal, "said it", help, and ending with the
Telegram recap. It needs `DEMO_INJECT=1` in `server/.env` and the simulator started with `npm run simulate`
(which opens the automation port 9898). Send the `/card` in Telegram yourself first.

### Options

| Where | What |
|---|---|
| `?mic=phone` | Use the phone mic instead of the glasses mic |
| `?big=0` / `?big=1` | Big-type reveal off / forced on (default: on, auto-off if one reveal takes > 1 s) |
| Phone page text box, or `curl -X POST localhost:8787/debug/transcript -H 'Content-Type: application/json' -d '{"text":"..."}'` | Inject a line as if it was heard (demo fallback when the mic is noisy). The curl route needs `DEMO_INJECT=1` in `server/.env` |
| `OPENROUTER_MODEL` in `server/.env` | Any OpenRouter slug; default `anthropic/claude-haiku-5.5` |

### Real glasses

Expose the backend over HTTPS (e.g. `cloudflared tunnel --url http://localhost:8787`), set
`VITE_API_URL=<tunnel url>` in `glasses/.env.local`, add the tunnel URL to the `network` whitelist in
`glasses/app.json`, then `npx evenhub qr --url http://<your-lan-ip>:5173`. Package with `npm run pack`.

### Tests

```bash
cd server && npm test && npm run typecheck
cd glasses && npm test && npm run build
```

Unit tests cover the audio chunker and WAV header, the Whisper silence filter, card parsing, pairing,
cue validation (only card words, never invented ones), the LLM throttle and fallback, the gesture state
machine, recap formatting and the big-type kill rule.

## Privacy and safety

- Audio is chunked, transcribed and dropped. It is never written to disk.
- The transcript is used for cues and for the 2-line summary, then discarded. Only the words cued,
  the gesture events and the summary are stored.
- The other person in the conversation is not identified or stored.
- If the LLM fails or is slow, cues fall back to the card's words; the model can never put a word on
  the lens that the carer did not write on the card.

## What existed before November 23

Everything in this repo was written during the hackathon, on top of these pre-existing pieces:

- **Official Even Hub ASR starter template** (`npx degit even-realities/evenhub-templates/asr`):
  the Vite + TS scaffold, `ui.ts` styling, the event-envelope handling pattern in `main.ts`, and the
  empty `stt.ts` interface. The PNG approach for images follows the official `image` template.
- **Even Realities packages:** `@evenrealities/even_hub_sdk`, `@evenrealities/evenhub-simulator`,
  `@evenrealities/evenhub-cli`.
- **Libraries:** Express, grammY, zod, `@openrouter/sdk`, Vite, TypeScript, Vitest, tsx.
- **Hosted APIs:** Groq (Whisper), OpenRouter (Claude), Telegram Bot API.
- **Research cited:** Williams et al., CHI 2015 (Google Glass with aphasia); Curtis and Neate,
  Scientific Reports 2025.

## Feature requests for the Even Hub API teams

1. **Font size control, or a large-text container.** People with aphasia and low vision need big type;
   today the only way is rendering text to PNG and splitting it across two 288×144 image containers.
2. **Speech-to-text in the SDK.** Conversate already has it; every assistive app now ships its own
   cloud STT, with more latency and more privacy surface.
3. **In-place list updates.** Changing one list item means rebuilding the whole page; a
   `listContainerUpgrade` would let live cue lists use the native list with firmware highlighting.
4. **Faster, documented image updates for monochrome bitmaps**, with real BLE timings in the docs, so apps
   can plan big-type UIs instead of guessing.
5. **Speaker separation on the mic array.** Knowing "the other person is talking" vs "the wearer is
   talking" would let cues react only to the conversation partner.

## Roadmap

Personal lexicon that learns from recaps, speaker labels, a clinic dashboard as a Telegram Mini App,
Dutch and Italian.
