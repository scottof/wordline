import { describe, expect, it } from 'vitest'
import { formatRecap, recapStats, sanitizeSummary } from '../src/recap'
import type { Session, SessionEvent } from '../src/store'

const session = (events: SessionEvent[]): Session => ({
  id: 's',
  userId: 'u',
  cardName: 'Pharmacy',
  startedAt: 0,
  events,
})

describe('recapStats', () => {
  it('splits said-from-cue and needed-full-word; reveal wins over said', () => {
    const s = session([
      { word: 'ibuprofen', action: 'reveal', at: 1 },
      { word: 'ibuprofen', action: 'said', at: 2 },
      { word: 'prescription', action: 'said', at: 3 },
      { word: 'receipt', action: 'said', at: 4 },
      { word: 'receipt', action: 'said', at: 5 },
    ])
    expect(recapStats(s)).toEqual({
      saidFromCue: ['prescription', 'receipt'],
      neededFullWord: ['ibuprofen'],
      helpCount: 0,
    })
  })

  it('counts one long press (3 help events sent as separate requests) as one help', () => {
    const s = session([
      { word: 'a', action: 'help', at: 1000 },
      { word: 'b', action: 'help', at: 1080 },
      { word: 'c', action: 'help', at: 1150 },
      { word: 'a', action: 'help', at: 9000 },
    ])
    expect(recapStats(s).helpCount).toBe(2)
  })
})

describe('formatRecap', () => {
  it('matches the spec layout', () => {
    const s = session([
      { word: 'ibuprofen', action: 'reveal', at: 1 },
      { word: 'prescription', action: 'said', at: 2 },
      { word: 'receipt', action: 'said', at: 3 },
    ])
    expect(formatRecap(s, 4 * 60_000, 'Asked for ibuprofen 400 mg, paid by card.')).toBe(
      'Wordline recap: Pharmacy (4 min)\n' +
        'Said from the first sound: prescription, receipt\n' +
        'Needed the full word: ibuprofen\n' +
        'Summary: Asked for ibuprofen 400 mg, paid by card.',
    )
  })

  it('handles an empty session, a short one and a missing summary', () => {
    expect(formatRecap({ ...session([]), cardName: null }, 10_000, null)).toBe(
      'Wordline recap: no card (1 min)\nNo cues were used.',
    )
  })
})

describe('sanitizeSummary', () => {
  it('removes links and phone numbers that Telegram would auto-link', () => {
    expect(sanitizeSummary('Call +31 6 1234 5678 or visit https://evil.example/x now')).toBe(
      'Call [number removed] or visit [link removed] now',
    )
    expect(sanitizeSummary('Go to pay-here.com today')).toBe('Go to [link removed] today')
  })

  it('strips markdown and a leading label the model sometimes adds', () => {
    expect(sanitizeSummary('**Conversation recap:** Asked for _ibuprofen_.')).toBe('Asked for ibuprofen.')
  })

  it('keeps normal summaries, including doses', () => {
    expect(sanitizeSummary('Asked for ibuprofen 400 mg, paid by card.')).toBe('Asked for ibuprofen 400 mg, paid by card.')
  })
})
