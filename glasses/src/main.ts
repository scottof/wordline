import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  RebuildPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ImageRawDataUpdateResult,
  OsEventTypeList,
  AudioInputSource,
} from '@evenrealities/even_hub_sdk'
import { mountUi, onEnd, onInject, setStatus, setTranscript } from './ui'
import { toBytes, Transcript } from './audio'
import { startSttStream } from './asr/stt'
import { activeCard, endSession, injectedLines, newPairCode, pairStatus, postCues, postEvent, startSession } from './api'
import { cuesScreen, endedScreen, errorScreen, helpScreen, idleScreen, pairingScreen, revealScreen } from './screens'
import { BAND_H, BigTypeGate, HALF_W, renderWordHalves } from './bigtype'
import { initialState, reduce, type Effect, type Gesture, type Input, type State } from './state'

//   launch ─▶ paired? ─no─▶ PAIRING (code on lens, poll /pair/status 2 s)
//               │ yes            │ paired
//               ▼                ▼
//   session start ─▶ IDLE ─▶ transcript line ─▶ POST /cues ─▶ CUES / REVEAL / HELP (see state.ts)
//   end (2× tap on idle, or phone button) ─▶ POST /session/end ─▶ ENDED ─tap─▶ new session

// `?mic=phone` switches to the phone mic (kill rule if glasses PCM never arrives).
const micSource =
  new URLSearchParams(location.search).get('mic') === 'phone' ? AudioInputSource.Phone : AudioInputSource.Glasses
const USER_KEY = 'wordline.userId'

mountUi()

const bridge = await waitForEvenAppBridge()

// Text page: one full-screen text container that also captures input.
function mainText(content: string, zOrderIndex?: number) {
  return new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: 576,
    height: 288,
    borderWidth: 0,
    borderColor: 5,
    paddingLength: 4,
    containerID: 1,
    containerName: 'main',
    content,
    isEventCapture: 1,
    zOrderIndex,
  })
}

const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({ containerTotalNum: 1, textObject: [mainText('Wordline\n\nconnecting…')] }),
)
if (created !== 0) setStatus('error', `createStartUpPageContainer failed: ${created}`)

//   text page ──reveal & big type on──▶ image page (blank text layer for input + 2 images, 576x144 band)
//   image page ──any other screen──────▶ text page
// Page rebuilds and image sends must not overlap, so they all go through one queue.
type Page = 'text' | 'image'
let page: Page = 'text'
let pageQueue: Promise<unknown> = Promise.resolve()
const bigType = new BigTypeGate(new URLSearchParams(location.search).get('big'))

function enqueue<T>(op: () => Promise<T>): Promise<T> {
  const next = pageQueue.then(op, op)
  pageQueue = next.catch(() => undefined)
  return next
}

let lastRender = ''
let renderTimer: number | null = null
let content = ''

function render(text: string) {
  content = text
  if (renderTimer !== null) return
  renderTimer = window.setTimeout(async () => {
    renderTimer = null
    // On the image page there is no text to update; toTextPage() rebuilds with the latest content.
    if (page !== 'text' || content === lastRender) return
    lastRender = content
    await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'main', content }))
  }, 120) // BLE render queue is slow; debounce writes
}

function toTextPage(): Promise<void> {
  return enqueue(async () => {
    if (page === 'text') return
    await bridge.rebuildPageContainer(new RebuildPageContainer({ containerTotalNum: 1, textObject: [mainText(content)] }))
    page = 'text'
    lastRender = content
  })
}

function showText(text: string) {
  content = text
  void toTextPage()
  render(text)
}

const BAND_Y = (288 - BAND_H) / 2

function showBigWord(word: string): Promise<void> {
  content = revealScreen(word) // text fallback, used if this fails or gets switched off
  return enqueue(async () => {
    const started = performance.now()
    try {
      const [left, right] = await renderWordHalves(word)
      const rebuilt = await bridge.rebuildPageContainer(
        new RebuildPageContainer({
          containerTotalNum: 3,
          textObject: [mainText(' ', 0)],
          imageObject: [
            new ImageContainerProperty({ xPosition: 0, yPosition: BAND_Y, width: HALF_W, height: BAND_H, containerID: 2, containerName: 'left', zOrderIndex: 1 }),
            new ImageContainerProperty({ xPosition: HALF_W, yPosition: BAND_Y, width: HALF_W, height: BAND_H, containerID: 3, containerName: 'right', zOrderIndex: 2 }),
          ],
        }),
      )
      if (!rebuilt) throw new Error('rebuildPageContainer failed')
      page = 'image'
      for (const [containerID, containerName, imageData] of [[2, 'left', left], [3, 'right', right]] as const) {
        const result = await bridge.updateImageRawData(new ImageRawDataUpdate({ containerID, containerName, imageData }))
        if (result !== ImageRawDataUpdateResult.success) throw new Error(`updateImageRawData ${containerName}: ${result}`)
      }
      const ms = Math.round(performance.now() - started)
      const stillOn = bigType.record(ms)
      console.info(`bigtype reveal ${ms}ms${stillOn ? '' : ' (over budget: text from now on)'}`)
    } catch (err) {
      bigType.fail()
      console.warn('bigtype failed, using text', err)
      if (page === 'image') {
        await bridge.rebuildPageContainer(new RebuildPageContainer({ containerTotalNum: 1, textObject: [mainText(content)] }))
        page = 'text'
        lastRender = content
      }
    }
  })
}

let paired = false
let userId = localStorage.getItem(USER_KEY)
let sessionId: string | null = null
let cardName: string | null = null
let micOn = false
let state: State = initialState
let ended: { sent: boolean; carerName: string | null } | null = null
let ending = false
let revealTimer: number | null = null
const transcript = new Transcript()

function paint() {
  if (!paired) return
  if (ended) return showText(endedScreen(ended.sent, ended.carerName))
  const selected = state.cues[state.selected]
  switch (state.screen) {
    case 'idle':
      return showText(idleScreen(cardName, transcript.text(), micOn))
    case 'cues':
      return showText(cuesScreen(cardName, state.cues, state.selected, micOn))
    case 'reveal': {
      const word = selected?.word ?? ''
      if (!bigType.on) return showText(revealScreen(word))
      if (page === 'image' && content === revealScreen(word)) return
      void showBigWord(word).then(() => {
        // Fell back (failed or over budget) while still on this reveal: show it as text.
        if (page === 'text' && state.screen === 'reveal') showText(revealScreen(word))
      })
      return
    }
    case 'help':
      return showText(helpScreen(state.cues))
  }
}

function run(effect: Effect) {
  switch (effect.kind) {
    case 'event':
      if (sessionId) postEvent(sessionId, effect.word, effect.action).catch(err => console.warn('event failed', err))
      return
    case 'toggleMic':
      micOn = !micOn
      void bridge.audioControl(micOn, micSource)
      setStatus(micOn ? 'listening' : 'paused', micOn ? `Mic on (${micSource})` : 'Paused, tap to resume')
      return
    case 'endSession':
      void endConversation()
      return
    case 'startTimer':
      if (revealTimer !== null) clearTimeout(revealTimer)
      revealTimer = window.setTimeout(() => dispatch({ type: 'timeout' }), effect.ms)
      return
  }
}

function dispatch(input: Input) {
  const result = reduce(state, input)
  state = result.state
  result.effects.forEach(run)
  paint()
}

const CUE_RETRY_MS = 2100 // just past the server's 2 s LLM throttle
let cuesInFlight = false
let cuesPending = false

async function requestCues() {
  if (!userId || !cardName) return
  if (cuesInFlight) {
    cuesPending = true
    return
  }
  cuesInFlight = true
  try {
    const { cues, source } = await postCues(userId, transcript.text())
    dispatch({ type: 'cues', cues })
    if (source === 'cache') window.setTimeout(() => void requestCues(), CUE_RETRY_MS)
  } catch (err) {
    console.warn('cues failed', err)
  } finally {
    cuesInFlight = false
    if (cuesPending) {
      cuesPending = false
      void requestCues()
    }
  }
}

function onHeard(text: string) {
  if (ended) return
  transcript.add(text)
  setTranscript(transcript.text(), '')
  if (state.screen === 'idle') paint()
  void requestCues()
}

const stt = startSttStream(
  onHeard,
  err => {
    setStatus('error', `STT error: ${(err as Error)?.message ?? err}`)
    console.error('STT error', err)
  },
  () => (paired ? userId : null),
)
onInject(onHeard)

async function endConversation() {
  if (ended || ending) return
  ending = true
  micOn = false
  void bridge.audioControl(false)
  showText('Ending…\n\nsending recap')
  try {
    ended = sessionId ? await endSession(sessionId, transcript.text()) : { sent: false, carerName: null }
  } catch (err) {
    console.warn('end failed', err)
    ended = { sent: false, carerName: null }
  }
  ending = false
  micOn = false
  void bridge.audioControl(false)
  transcript.clear()
  state = initialState
  setStatus('paused', ended.sent ? 'Recap sent' : 'Recap not sent')
  paint()
}

async function newConversation() {
  ended = null
  try {
    sessionId = (await startSession(userId!)).sessionId
  } catch (err) {
    console.warn('session start failed', err)
  }
  micOn = await bridge.audioControl(true, micSource)
  setStatus(micOn ? 'listening' : 'error', micOn ? `Mic on (${micSource})` : `audioControl failed (${micSource})`)
  paint()
}

onEnd(() => void endConversation())

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function pair() {
  while (true) {
    try {
      const fresh = await newPairCode(userId)
      userId = fresh.userId
      localStorage.setItem(USER_KEY, userId)
      render(pairingScreen(fresh.code, fresh.botUsername))
      setStatus('connecting', `Pair code ${fresh.code}: send /pair ${fresh.code} to @${fresh.botUsername}`)
      // Codes expire after 10 min server-side; ask for a new one before that.
      for (let i = 0; i < 270; i++) {
        await sleep(2000)
        if ((await pairStatus(userId)).paired) return
      }
    } catch (err) {
      render(errorScreen((err as Error).message))
      await sleep(3000)
    }
  }
}

async function refreshCard() {
  if (!userId) return
  try {
    const card = await activeCard(userId)
    if (card.name !== cardName) {
      cardName = card.name
      dispatch({ type: 'cues', cues: [] }) // old card's cues no longer apply
      if (transcript.text()) void requestCues()
    }
  } catch (err) {
    console.warn('card refresh failed', err)
  }
}

async function pollInjected() {
  try {
    const { lines, end } = await injectedLines()
    lines.forEach(onHeard)
    if (end) void endConversation()
  } catch {
    // backend briefly down: next poll retries
  }
}

async function start() {
  paired = true
  await refreshCard()
  await newConversation()
  window.setInterval(refreshCard, 5000)
  window.setInterval(pollInjected, 1500)
}

// CLICK_EVENT is 0 and protobuf omits zero fields, so a tap arrives with eventType undefined.
// Resolve the default only when the envelope exists, or every audio frame would count as a tap.
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

const GESTURES: Partial<Record<OsEventTypeList, Gesture>> = {
  [OsEventTypeList.CLICK_EVENT]: 'tap',
  [OsEventTypeList.DOUBLE_CLICK_EVENT]: 'double',
  [OsEventTypeList.SCROLL_TOP_EVENT]: 'up',
  [OsEventTypeList.SCROLL_BOTTOM_EVENT]: 'down',
  [OsEventTypeList.LONG_PRESS_EVENT]: 'long',
}

const unsubscribe = bridge.onEvenHubEvent(event => {
  const pcm = event.audioEvent?.audioPcm
  if (pcm) {
    if (micOn) stt.sendPcm(toBytes(pcm))
    return
  }

  const type = eventTypeOf(event.sysEvent) ?? eventTypeOf(event.textEvent)
  if (type === null) return
  if (type === OsEventTypeList.SYSTEM_EXIT_EVENT || type === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
    cleanup()
    return
  }
  const gesture = GESTURES[type]
  if (!gesture) return
  if (ending) return
  if (!paired || ended) {
    // Always let the user leave, even before pairing or after ending.
    if (gesture === 'double') void bridge.shutDownPageContainer(1)
    if (ended && gesture === 'tap') void newConversation()
    return
  }
  dispatch({ type: 'gesture', gesture })
})

let cleanedUp = false
function cleanup() {
  if (cleanedUp) return
  cleanedUp = true
  void bridge.audioControl(false)
  stt.close()
  unsubscribe()
}

window.addEventListener('beforeunload', cleanup)

const alreadyPaired = userId ? await pairStatus(userId).then(s => s.paired).catch(() => false) : false
if (!alreadyPaired) await pair()
await start()
