type Status = 'connecting' | 'listening' | 'paused' | 'error'

let statusEl: HTMLDivElement
let finalEl: HTMLSpanElement
let interimEl: HTMLSpanElement

export function mountUi() {
  const app = document.querySelector<HTMLDivElement>('#app')!
  app.innerHTML = `
    <main class="panel">
      <header>
        <h1>Wordline</h1>
        <div id="status" class="status status-connecting">Connecting…</div>
      </header>
      <section class="transcript" aria-live="polite">
        <span id="final"></span><span id="interim" class="interim"></span>
      </section>
      <form id="inject" class="inject">
        <input id="inject-text" placeholder="Type what the other person says (demo fallback)" autocomplete="off" />
        <button type="submit">Send</button>
      </form>
      <button id="end" class="end" type="button">End conversation and send recap</button>
      <footer>Tap a cue to see the word · double-tap: said it · long press: help</footer>
    </main>
  `
  statusEl = app.querySelector<HTMLDivElement>('#status')!
  finalEl = app.querySelector<HTMLSpanElement>('#final')!
  interimEl = app.querySelector<HTMLSpanElement>('#interim')!
  injectStyles()
}

/** Demo fallback: lines typed here are treated exactly like transcribed speech. */
export function onInject(handler: (text: string) => void) {
  const form = document.querySelector<HTMLFormElement>('#inject')!
  const input = document.querySelector<HTMLInputElement>('#inject-text')!
  form.addEventListener('submit', e => {
    e.preventDefault()
    const text = input.value.trim()
    if (text) handler(text)
    input.value = ''
  })
}

export function onEnd(handler: () => void) {
  document.querySelector<HTMLButtonElement>('#end')!.addEventListener('click', handler)
}

export function setStatus(kind: Status, text: string) {
  if (!statusEl) return
  statusEl.className = `status status-${kind}`
  statusEl.textContent = text
}

export function setTranscript(finalText: string, interimText: string) {
  if (!finalEl) return
  finalEl.textContent = finalText
  interimEl.textContent = interimText
}

function injectStyles() {
  // ER brand dark-theme surfaces: #232323 / #2E2E2E / #3E3E3E.
  // ER OS green (#3CFA44) + signal red (#FF453A) for state chips.
  const css = `
    :root { color-scheme: dark; }
    html, body { margin: 0; height: 100%; background: #232323; color: #E5E5E5;
      font: 16px/1.4 -apple-system, BlinkMacSystemFont, 'Helvetica Neue', system-ui, sans-serif;
      touch-action: manipulation; -webkit-text-size-adjust: 100%;
      overscroll-behavior: none; }
    #app { display: flex; height: 100%; }
    .panel { display: flex; flex-direction: column; gap: 16px;
      width: 100%; max-width: 640px; margin: 0 auto; padding: 24px; box-sizing: border-box; }
    header { display: flex; align-items: center; justify-content: space-between; }
    h1 { font-size: 18px; font-weight: 600; margin: 0; letter-spacing: 0.02em; }
    .status { font-size: 12px; padding: 4px 10px; border-radius: 999px;
      border: 1px solid transparent; letter-spacing: 0.04em; text-transform: uppercase; }
    .status-connecting { color: #A7A7A7; border-color: #3E3E3E; }
    .status-listening  { color: #3CFA44; border-color: #3CFA44; background: rgba(60,250,68,0.08); }
    .status-paused     { color: #E5E5E5; border-color: #7B7B7B; background: rgba(229,229,229,0.06); }
    .status-error      { color: #FF453A; border-color: #FF453A; background: rgba(255,69,58,0.08); }
    .transcript { flex: 1; overflow: auto; background: #2E2E2E; border: 1px solid #3E3E3E;
      color: #E5E5E5;
      border-radius: 12px; padding: 20px; font-size: 18px; line-height: 1.5;
      min-height: 180px; white-space: pre-wrap; word-break: break-word; }
    .interim { color: #919191; }
    .inject { display: flex; gap: 8px; }
    .inject input { flex: 1; background: #2E2E2E; color: #E5E5E5; border: 1px solid #3E3E3E;
      border-radius: 8px; padding: 10px; font-size: 16px; }
    .inject button { background: #3CFA44; color: #232323; border: 0; border-radius: 8px;
      padding: 0 16px; font-weight: 600; font-size: 16px; }
    .end { background: transparent; color: #E5E5E5; border: 1px solid #7B7B7B; border-radius: 8px;
      padding: 12px; font-size: 16px; }
    footer { font-size: 12px; color: #7B7B7B; text-align: center; }
  `
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
}
