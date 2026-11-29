# Wordline: word cues for people with aphasia, on Even G2

Hackathon: Heads Up (Even Realities x TVM Ventures x Daos Hub, DoraHacks)
Deadline: 2026-11-29 20:59 CET (19:59 UTC). Submit by 20:30.
Main track: 04 AI Assistants & Work (core: OpenRouter or Claude API).
Second track: 01 Messaging & News (Telegram bot). Also eligible: Best Telegram integration.

## 1. Problem and user

People with aphasia (often after a stroke) know what they want to say but cannot find the word.
In a real conversation (pharmacy, GP, cafe) they look down at a phone or tablet AAC app and lose
eye contact, or they give up. Evidence:
- CHI 2015 (Williams et al., Google Glass, 14 participants with aphasia, real shop tasks):
  7 said target words in both tasks, 3 more in one; 9 said the display helped keep eye contact;
  10 said the wrist touchpad got in the way of speaking.
- Scientific Reports 2025 (Curtis and Neate, 14 participants) asked for: word suggestions when
  ordering, large high-contrast text, quick dismiss, no fine or two-handed gestures.

Wordline shows the word they need at the moment they need it, as a cue first (first sound),
so the person still retrieves the word themselves. A speech therapist or family member prepares
the context in Telegram beforehand and gets a recap afterwards.

Not a medical device. No diagnosis. No audio stored.

## 2. Core loop (Read and Write)

1. Before: carer sends a context card to the Telegram bot:
   `/card Pharmacy: ibuprofen, 400 mg, prescription, receipt, headache, card payment`
2. On glasses, user opens Wordline. Screen shows the card name ("Pharmacy") and "listening".
3. The clerk talks. Glasses mic audio -> backend speech-to-text in ~2 s chunks.
4. LLM picks the 3 words from the card most likely needed next, given the transcript.
5. Lens shows 3 cues as first sounds: `ib...  pre...  rec...`
6. Swipe to choose a cue. Tap = reveal full word (`ibuprofen`). Double tap = "I said it" (no reveal needed).
   Long press = "help": show the full words of all 3 cues at once. (Long press is an enhancement only:
   the OS can take tap+long press for its menu, so every action also works without it.)
7. After: the user ends the session (double tap on the idle screen, or from the phone page).
   The bot sends the carer a recap: card used, words cued, which needed the full reveal,
   which were said from the cue alone, plus a 2-line conversation summary.

## 3. Hardware and SDK facts (verify against https://hub.evenrealities.com/docs before coding)

- Display 576 x 288 per eye, monochrome green. No font control, no alignment, no colors, no animations.
- Big type: render the cue as a greyscale image with `updateImageRawData` (canvas -> greyscale -> downscale).
  Fallback if image updates are too slow over Bluetooth: text list container with 3 short items.
- Input events: CLICK_EVENT (0), SCROLL_TOP_EVENT (1), SCROLL_BOTTOM_EVENT (2), DOUBLE_CLICK_EVENT (3),
  LONG_PRESS_EVENT (9), LONG_PRESS_RELEASE_EVENT (10). Only one container per page captures input.
  R1 ring sends the same gestures.
- Audio: `bridge.audioControl(true, AudioInputSource.Glasses)` after `createStartUpPageContainer` has run.
  PCM 16 kHz, signed 16-bit little-endian, mono, arriving as `event.audioEvent.audioPcm` (Uint8Array).
  Permission `g2-microphone` in app.json. No built-in speech-to-text in the SDK.
- App runs in a WebView in the Even app. External hosts must be whitelisted in app.json and pass CORS.
  No API keys in the app: everything goes through our backend.
- Google sign-in does not work in the WebView: pair with a code instead (see section 5).
- Packages: `@evenrealities/even_hub_sdk`, `@evenrealities/evenhub-simulator`, `@evenrealities/evenhub-cli`.
  Start from the official ASR starter template.

## 4. Architecture

```
G2 glasses  <-BLE->  Even app WebView (Wordline web app, Vite + TS)
                         |  HTTPS (whitelisted host)
                         v
                  Backend (Node + Express, TypeScript)
                   |-- /stt      -> Groq whisper-large-v3-turbo (or OpenAI) 
                   |-- /cues     -> OpenRouter (Claude) picks 3 words from the card
                   |-- /session  -> start, events, end
                   |-- Telegram bot (grammY, long polling): /start /pair /card /cards /recap
                   '-- storage: SQLite or JSON file (cards, sessions, pair codes)
```

Deploy the backend somewhere with HTTPS fast (Railway, Fly, Render, or a Cloudflare tunnel for the demo).

### Endpoints
- `POST /pair/new` -> `{ code: "483912" }` (shown on glasses at first launch)
- `GET  /pair/status?code=` -> `{ paired: true, userId }`
- `GET  /card/active?userId=` -> `{ name, words[] }`
- `POST /stt` body: WAV (16 kHz mono) -> `{ text }`
- `POST /cues` `{ userId, transcriptTail }` -> `{ cues: [{ word, cue }] }` (cue = first sound, e.g. "ib")
- `POST /session/event` `{ sessionId, word, action: "reveal" | "said" | "help" }`
- `POST /session/end` `{ sessionId }` -> triggers Telegram recap

### Audio pipeline (in the WebView)
- Buffer PCM; simple energy-based voice activity detection; cut a chunk at ~2 s or at silence.
- Wrap as WAV (44-byte header) and POST to `/stt`. Keep the last ~30 s of transcript for `/cues`.
- Never persist audio; drop chunks after transcription.

### Cue selection prompt (LLM)
Input: card words, last transcript lines. Output: strict JSON, 3 words that ONLY come from the card,
ordered by likelihood of being needed in the user's next reply. Cue = first 2 to 3 letters of the word
(first syllable if obvious). Temperature 0. If nothing fits, return the 3 highest-priority card words.
Cache: do not call the LLM more than once every 2 s.

## 5. Telegram bot

- `/start` -> explains Wordline, asks carer to open Wordline on the glasses and send the code shown there.
- `/pair 483912` -> links this Telegram chat (carer) to the glasses user.
- `/card <Name>: word, word, word` -> saves and activates a card. `/cards` lists, tap an inline button to activate.
- Recap message after each session:
  ```
  Wordline recap: Pharmacy (4 min)
  Said from the first sound: prescription, receipt
  Needed the full word: ibuprofen
  Summary: Asked for ibuprofen 400 mg, paid by card.
  ```
- Bot never sees the user's private chats. It only stores cards and session events.

## 6. Screens (576 x 288)

1. Pairing: "Wordline" / "Send /pair 483912 to @WordlineBot".
2. Idle: card name + "listening" + small hint "tap a cue".
3. Cues: three big cues side by side or stacked: `ib...  pre...  rec...`, selected one marked.
4. Revealed: the full word very large, alone on screen. Auto-return to cues after 4 s.
5. Ended: "Recap sent to Anna".

## 7. Build plan (T = start time)

| When | What | Kill rule |
|---|---|---|
| T+0:00 to 0:30 | Simulator + official ASR template running; change one line; confirm one tap event and mic PCM arriving | If mic PCM does not arrive in the simulator by 0:45, use `AudioInputSource.Phone` |
| 0:30 to 1:15 | Backend skeleton, `/stt` with Groq, transcript shows on lens as plain text | |
| 1:15 to 2:00 | Telegram bot: /start, /pair, /card; pairing code screen on glasses | |
| 2:00 to 3:00 | `/cues` with LLM + cue screen (text list first) + reveal / said / help gestures | By 3:00 the full loop must work with text. If not, cut images and recap stats |
| 3:00 to 3:30 | Session end + Telegram recap | |
| 3:30 to 4:15 | Big-type image rendering for cues and reveal; keep text fallback | If an image update takes over ~1 s, keep text |
| 4:15 to 4:45 | Record demo video (max 3 min) | |
| 4:45 to 5:15 | README, description, feature requests, submit | Submit no later than 20:30 |

## 8. Demo script (max 3 min)

1. (15 s) Problem: one sentence plus the CHI 2015 stat. "Looking down breaks the conversation."
2. (30 s) Carer in Telegram: `/card Pharmacy: ...`, bot confirms.
3. (75 s) Simulator: the "clerk" (second voice, can be you on another device) says
   "Hi, what can I get you?" -> lens shows `ib... pre... rec...` -> tap -> `ibuprofen` big.
   "Do you have a prescription?" -> cue `pre...` -> double tap "said it".
4. (30 s) End session -> recap arrives in Telegram with which words needed the full reveal.
5. (30 s) Why it matters: therapist gets real practice data; roadmap (personal lexicon, speaker labels,
   clinic dashboard as a Telegram Mini App, Dutch and Italian).

## 9. Submission checklist

- Public GitHub repo, README with setup, `.env.example` (no secrets committed)
- README states what existed before Nov 23 (official template, libraries)
- Demo video up to 3 min (simulator is fine)
- Description: problem, who it is for, how it works, tracks (04 main, 01 second)
- Optional: up to 5 feature requests for the API teams, e.g.
  1. Font size control or a large-text container
  2. Speech-to-text exposed in the SDK (Conversate already has it)
  3. Faster image updates for monochrome bitmaps
  4. A way to show one alert while the app is in the background
  5. Speaker separation on the 4-mic array
- Optional: packaged `.ehpk`

## 10. Safety and privacy

- Audio is transcribed and discarded; only words cued and a short summary are kept.
- The other person in the conversation is not identified or stored.
- No medical claims: "communication aid", not therapy or diagnosis.
- API keys only on the backend.

## 11. How to use this with gstack in Claude Code

1. Put this file in the repo root as SPEC.md.
2. Run `/plan-eng-review` on SPEC.md (15 min max) to lock the architecture and catch gaps.
3. Build following section 7. Keep the kill rules.
4. Before submitting, run `/review` on the diff (secrets, error handling, CORS).
