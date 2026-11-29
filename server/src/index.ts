import express, { type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { AppError } from './errors'
import { isWav, transcribe } from './stt'
import { Store } from './store'
import { createBot } from './bot'
import { askOpenRouter, CueService, DEFAULT_MODEL, pickCues } from './cues'
import { formatRecap, SUMMARY_INSTRUCTIONS } from './recap'
import type { Bot } from 'grammy'

const PORT = Number(process.env.PORT ?? 8787)
const store = new Store(new URL('../data/store.json', import.meta.url).pathname)
const app = express()

let botUsername = 'WordlineBot'
let bot: Bot | null = null
const token = process.env.TELEGRAM_BOT_TOKEN
if (token) {
  bot = createBot(token, store)
  // A bad token or a second poller (409) must not take the HTTP API down with it.
  bot
    .start({
      onStart: info => {
        botUsername = info.username ?? botUsername
        console.info(`bot @${botUsername} polling`)
      },
    })
    .catch(err => console.error('Telegram bot stopped:', (err as Error).message))
} else {
  console.warn('TELEGRAM_BOT_TOKEN is not set: Telegram bot disabled')
}

// The glasses app runs in a WebView on another origin, so every route needs CORS.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  if (req.method === 'OPTIONS') {
    res.sendStatus(204)
    return
  }
  next()
})

// Demo-only routes (/debug/*) are off unless DEMO_INJECT=1: anyone who can reach the server could use them.
const demoInject = process.env.DEMO_INJECT === '1'

app.get('/health', (_req, res) => {
  res.json({ ok: true, demoInject })
})

const pairNewBody = z.object({ userId: z.string().uuid().optional() })

app.post('/pair/new', express.json(), (req, res) => {
  const { userId } = pairNewBody.parse(req.body ?? {})
  res.json({ ...store.newPairCode(userId), botUsername })
})

const userQuery = z.object({ userId: z.string().uuid() })

app.get('/pair/status', (req, res) => {
  const { userId } = userQuery.parse(req.query)
  const user = store.getUser(userId)
  res.json({ paired: Boolean(user?.chatId), userId, carerName: user?.carerName ?? null })
})

app.get('/card/active', (req, res) => {
  const { userId } = userQuery.parse(req.query)
  const card = store.activeCard(userId)
  res.json(card ?? { name: null, words: [] })
})

const cueService = new CueService((card, tail) => {
  const apiKey = process.env.OPENROUTER_API_KEY
  if (!apiKey) throw new AppError('OPENROUTER_API_KEY is not set', 500)
  return pickCues(card, tail, apiKey, process.env.OPENROUTER_MODEL || DEFAULT_MODEL)
})

const cuesBody = z.object({ userId: z.string().uuid(), transcriptTail: z.string().max(4000) })

app.post('/cues', express.json(), async (req, res, next) => {
  try {
    const { userId, transcriptTail } = cuesBody.parse(req.body)
    const card = store.activeCard(userId)
    if (!card) {
      res.json({ cues: [], card: null })
      return
    }
    const started = Date.now()
    const { cues, source } = await cueService.get(userId, card, transcriptTail)
    console.info(`cues ${source} ${Date.now() - started}ms ${cues.map(c => c.word).join(', ')}`)
    res.json({ cues, card: card.name, source })
  } catch (err) {
    next(err)
  }
})

app.post('/session/start', express.json(), (req, res) => {
  const { userId } = userQuery.parse(req.body)
  const session = store.startSession(userId)
  res.json({ sessionId: session.id, cardName: session.cardName })
})

const eventBody = z.object({
  sessionId: z.string().uuid(),
  word: z.string().min(1).max(80),
  action: z.enum(['reveal', 'said', 'help']),
})

app.post('/session/event', express.json(), (req, res) => {
  const { sessionId, word, action } = eventBody.parse(req.body)
  store.addEvent(sessionId, word, action)
  res.json({ ok: true })
})

const endBody = z.object({ sessionId: z.string().uuid(), transcriptTail: z.string().max(8000).default('') })

async function summarize(transcriptTail: string): Promise<string | null> {
  const apiKey = process.env.OPENROUTER_API_KEY
  if (!apiKey || !transcriptTail.trim()) return null
  try {
    const text = await askOpenRouter(
      apiKey,
      process.env.OPENROUTER_MODEL || DEFAULT_MODEL,
      SUMMARY_INSTRUCTIONS,
      `What the other person said:\n"${transcriptTail.slice(-3000)}"`,
    )
    return text.replace(/\s+/g, ' ').trim().slice(0, 240) || null
  } catch (err) {
    console.error('summary failed:', (err as Error).message)
    return null
  }
}

// Ends in progress: a second /session/end while the summary is generating must not send a second recap.
const ending = new Set<string>()

// The transcript is only used for the summary here and is not stored.
app.post('/session/end', express.json(), async (req, res, next) => {
  let claimed: string | null = null
  try {
    const { sessionId, transcriptTail } = endBody.parse(req.body)
    const existing = store.getSession(sessionId)
    if (!existing) throw new AppError('Unknown session', 404)
    const alreadyEnded = Boolean(existing.endedAt) || ending.has(sessionId)
    if (!alreadyEnded) ending.add((claimed = sessionId))
    const user = store.getUser(existing.userId)
    // Paid API: no summary unless there is a paired carer to send it to.
    const summary = alreadyEnded || !user?.chatId ? null : await summarize(transcriptTail)
    const session = alreadyEnded ? existing : store.endSession(sessionId, summary)
    let sent = false
    if (!alreadyEnded && bot && user?.chatId) {
      try {
        await bot.api.sendMessage(user.chatId, formatRecap(session, session.endedAt!, session.summary ?? null))
        sent = true
      } catch (err) {
        console.error('recap send failed:', (err as Error).message)
      }
    }
    res.json({ ok: true, sent, carerName: user?.carerName ?? null })
  } catch (err) {
    next(err)
  } finally {
    if (claimed) ending.delete(claimed)
  }
})

// Demo safety net: lines typed here are delivered to the glasses as if they were transcribed.
const MAX_INJECTED = 20
let injectedLines: string[] = []
let endRequested = false
const debugBody = z.object({ text: z.string().min(1).max(500) })

app.post('/debug/transcript', express.json(), (req, res) => {
  if (!demoInject) throw new AppError('Not found', 404)
  injectedLines = [...injectedLines, debugBody.parse(req.body).text].slice(-MAX_INJECTED)
  res.json({ ok: true, queued: injectedLines.length })
})

// Lets scripts/demo.sh end the conversation the way the phone-page button does.
app.post('/debug/end', (_req, res) => {
  if (!demoInject) throw new AppError('Not found', 404)
  endRequested = true
  res.json({ ok: true })
})

app.get('/debug/transcript', (_req, res) => {
  // Glasses poll this; when disabled answer empty instead of 404 to keep their console quiet.
  res.json({ lines: injectedLines, end: endRequested })
  injectedLines = []
  endRequested = false
})

// Audio is transcribed and dropped: nothing here keeps the WAV after the response.
app.post('/stt', express.raw({ type: () => true, limit: '2mb' }), async (req, res, next) => {
  try {
    // Paid API: only paired glasses may transcribe.
    const { userId } = userQuery.parse(req.query)
    if (!store.getUser(userId)?.chatId) throw new AppError('Pair the glasses with a carer first', 403)
    const apiKey = process.env.GROQ_API_KEY
    if (!apiKey) throw new AppError('GROQ_API_KEY is not set', 500)
    const body = req.body instanceof Buffer ? new Uint8Array(req.body) : new Uint8Array()
    if (!isWav(body)) throw new AppError('Body must be a WAV file', 400)
    const started = Date.now()
    const text = await transcribe(body, apiKey)
    console.info(`stt ${body.length}B ${Date.now() - started}ms "${text}"`)
    res.json({ text })
  } catch (err) {
    next(err)
  }
})

// Body-parser rejects malformed JSON / oversized bodies with a 4xx `status` on the error.
function clientErrorStatus(err: unknown): number | null {
  const status = (err as { status?: unknown })?.status
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const parserStatus = clientErrorStatus(err)
  let status = 500
  let message = 'Internal error' // never echo unexpected internals to clients
  if (err instanceof AppError) [status, message] = [err.status, err.message]
  else if (err instanceof z.ZodError) [status, message] = [400, 'Invalid request']
  else if (parserStatus) [status, message] = [parserStatus, 'Invalid request body']
  console.error(err instanceof Error ? err.message : err)
  res.status(status).json({ error: message })
})

app.listen(PORT, () => {
  console.info(`wordline server on http://localhost:${PORT}`)
})
