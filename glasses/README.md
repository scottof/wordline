# glasses

The Wordline glasses app (Vite + TypeScript, Even Hub SDK), scaffolded from the official
`even-realities/evenhub-templates/asr` template. See the root [README](../README.md) for setup.

| File | Purpose |
|---|---|
| `src/main.ts` | App entry: pairing, session, page switching, event routing |
| `src/state.ts` | Pure screen + gesture state machine |
| `src/audio.ts` | PCM normalisation, energy VAD chunker, WAV header, rolling transcript |
| `src/asr/stt.ts` | Sends voice chunks to the backend `/stt` in order |
| `src/screens.ts` | Lens text for each screen |
| `src/bigtype.ts` | Big-type reveal rendered as two PNG halves, with the 1 s kill rule |
| `src/api.ts` | Backend calls (no API keys in the app) |
| `src/ui.ts` | Phone page: status, transcript, demo text box, end button |
