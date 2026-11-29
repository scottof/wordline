// Lens text for each screen (576x288, fixed system font, no alignment or size control).
// Pure functions so the copy can be tested without the SDK.
import type { Cue } from './state'

export function pairingScreen(code: string, botUsername: string): string {
  return `Wordline\n\nAsk your carer to send\n/pair ${code}\nto @${botUsername} on Telegram`
}

function header(cardName: string | null, micOn: boolean): string {
  return cardName ? `${cardName}  ·  ${micOn ? 'listening' : 'paused'}` : 'No card yet'
}

export function idleScreen(cardName: string | null, transcriptTail: string, micOn: boolean): string {
  const body = cardName ? transcriptTail.slice(-180) : 'Carer: send /card Name: word, word'
  return `${header(cardName, micOn)}\n\n${body}`
}

export function cuesScreen(cardName: string | null, cues: Cue[], selected: number, micOn: boolean): string {
  const rows = cues.map((c, i) => `${i === selected ? '▶' : '   '}  ${c.cue}...`).join('\n\n')
  return `${header(cardName, micOn)}\n\n${rows}\n\ntap: word   2× tap: said it`
}

export function revealScreen(word: string): string {
  return `\n\n\n          ${word.toUpperCase()}`
}

export function helpScreen(cues: Cue[]): string {
  return `\n${cues.map(c => `   ${c.word}`).join('\n\n')}`
}

export function errorScreen(message: string): string {
  return `Wordline\n\n${message.slice(0, 120)}\n\nRetrying…`
}

export function endedScreen(sent: boolean, carerName: string | null): string {
  const line = sent ? `Recap sent to ${carerName ?? 'your carer'}` : 'Recap could not be sent'
  return `Conversation ended\n\n${line}\n\ntap: new conversation   2× tap: exit`
}
