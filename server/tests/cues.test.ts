import { describe, expect, it, vi } from 'vitest'
import { CueService, cueFor, fallbackCues, MIN_INTERVAL_MS, parseModelJson, validateWords } from '../src/cues'

const card = { name: 'Pharmacy', words: ['ibuprofen', '400 mg', 'prescription', 'receipt', 'headache'] }

describe('cueFor', () => {
  it('gives the first sound, 2-3 letters', () => {
    expect(cueFor('ibuprofen')).toBe('ib')
    expect(cueFor('prescription')).toBe('pre')
    expect(cueFor('receipt')).toBe('rec')
    expect(cueFor('Croissant')).toBe('cro')
    expect(cueFor('400 mg')).toBe('40')
    expect(cueFor('card payment')).toBe('car')
  })
})

describe('validateWords', () => {
  it('keeps only card words, using card spelling, and tops up to 3', () => {
    expect(validateWords(['RECEIPT', 'aspirin', 'receipt'], card)).toEqual(['receipt', 'ibuprofen', '400 mg'])
  })

  it('falls back to the first card words for garbage input', () => {
    expect(validateWords('nope', card)).toEqual(['ibuprofen', '400 mg', 'prescription'])
    expect(validateWords(undefined, card)).toEqual(['ibuprofen', '400 mg', 'prescription'])
  })

  it('returns fewer than 3 when the card is short', () => {
    expect(validateWords(['latte'], { name: 'Cafe', words: ['latte', 'oat milk'] })).toEqual(['latte', 'oat milk'])
  })
})

describe('parseModelJson', () => {
  it('extracts JSON wrapped in prose or code fences', () => {
    expect(parseModelJson('Sure!\n```json\n{"words":["a"]}\n```')).toEqual({ words: ['a'] })
  })

  it('returns undefined for no or broken JSON', () => {
    expect(parseModelJson('no json')).toBeUndefined()
    expect(parseModelJson('{"words": [}')).toBeUndefined()
  })
})

describe('CueService', () => {
  it('throttles to one model call per interval and reuses the last answer', async () => {
    let now = 0
    const pick = vi.fn(async () => [{ word: 'receipt', cue: 'rec' }])
    const svc = new CueService(pick, () => now)
    expect((await svc.get('u', card, 'hello')).source).toBe('llm')
    now = MIN_INTERVAL_MS - 1
    expect((await svc.get('u', card, 'hello there')).source).toBe('cache')
    now = MIN_INTERVAL_MS + 1
    expect((await svc.get('u', card, 'hello there')).source).toBe('llm')
    expect(pick).toHaveBeenCalledTimes(2)
  })

  it('calls again immediately when the card changes', async () => {
    const pick = vi.fn(async () => [{ word: 'x', cue: 'x' }])
    const svc = new CueService(pick, () => 0)
    await svc.get('u', card, 'hi')
    const cafe = { name: 'Cafe', words: ['latte'] }
    expect((await svc.get('u', cafe, 'hi')).source).toBe('llm')
  })

  it('falls back to card words when the model fails', async () => {
    const svc = new CueService(async () => {
      throw new Error('timeout')
    })
    const out = await svc.get('u', card, 'hi')
    expect(out.source).toBe('fallback')
    expect(out.cues).toEqual(fallbackCues(card))
  })
})
