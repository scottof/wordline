import { describe, expect, it } from 'vitest'
import { cuesScreen, endedScreen, errorScreen, helpScreen, idleScreen, pairingScreen, revealScreen } from '../src/screens'

describe('screens', () => {
  it('pairing shows the exact command and bot', () => {
    const s = pairingScreen('483912', 'ImWordlineBot')
    expect(s).toContain('/pair 483912')
    expect(s).toContain('@ImWordlineBot')
  })

  it('idle shows card name, mic state and only the transcript tail', () => {
    const long = 'x'.repeat(500) + ' end'
    const s = idleScreen('Pharmacy', long, true)
    expect(s.startsWith('Pharmacy  ·  listening')).toBe(true)
    expect(s.endsWith(' end')).toBe(true)
    expect(s.length).toBeLessThan(220)
    expect(idleScreen('Pharmacy', '', false)).toContain('paused')
  })

  it('idle without a card tells the carer what to send', () => {
    expect(idleScreen(null, 'ignored', true)).toContain('/card Name:')
  })

  it('error screen truncates long messages', () => {
    expect(errorScreen('e'.repeat(500)).length).toBeLessThan(150)
  })
})

describe('cue screens', () => {
  const cues = [
    { word: 'ibuprofen', cue: 'ib' },
    { word: 'prescription', cue: 'pre' },
  ]

  it('marks only the selected cue and never shows full words', () => {
    const s = cuesScreen('Pharmacy', cues, 1, true)
    expect(s).toContain('▶  pre...')
    expect(s).not.toContain('▶  ib...')
    expect(s).not.toContain('ibuprofen')
  })

  it('reveal shows the word alone, help shows all words', () => {
    expect(revealScreen('ibuprofen').trim()).toBe('IBUPROFEN')
    expect(helpScreen(cues)).toContain('prescription')
  })
})

describe('ended screen', () => {
  it('names the carer when the recap was sent, and says so when it was not', () => {
    expect(endedScreen(true, 'Anna')).toContain('Recap sent to Anna')
    expect(endedScreen(false, 'Anna')).toContain('could not be sent')
  })
})
