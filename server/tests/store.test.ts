import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PAIR_TTL_MS, parseCard, Store } from '../src/store'
import { AppError } from '../src/errors'

describe('parseCard', () => {
  it('parses name and comma-separated words, trimming and de-duplicating', () => {
    expect(parseCard('Pharmacy: ibuprofen, 400 mg ,prescription, Ibuprofen,, receipt')).toEqual({
      name: 'Pharmacy',
      words: ['ibuprofen', '400 mg', 'prescription', 'receipt'],
    })
  })

  it('rejects input without a name, colon or words', () => {
    expect(() => parseCard('Pharmacy ibuprofen')).toThrow(AppError)
    expect(() => parseCard(': ibuprofen')).toThrow(AppError)
    expect(() => parseCard('Pharmacy: , ,')).toThrow(/at least one word/)
  })

  it('rejects cards with too many words', () => {
    const words = Array.from({ length: 31 }, (_, i) => `w${i}`).join(',')
    expect(() => parseCard(`Big: ${words}`)).toThrow(/At most/)
  })
})

describe('Store pairing', () => {
  it('links a chat to the glasses user with a valid code, once', () => {
    const store = new Store()
    const { code, userId } = store.newPairCode()
    expect(code).toMatch(/^\d{6}$/)
    const user = store.claimPairCode(code, 42, 'Anna')
    expect(user.id).toBe(userId)
    expect(store.userForChat(42)?.carerName).toBe('Anna')
    expect(() => store.claimPairCode(code, 43, 'Bob')).toThrow(/unknown or expired/)
  })

  it('re-pairing moves the chat to the new glasses user', () => {
    const store = new Store()
    const old = store.newPairCode()
    store.claimPairCode(old.code, 42, 'Anna')
    const fresh = store.newPairCode()
    store.claimPairCode(fresh.code, 42, 'Anna')
    expect(store.userForChat(42)?.id).toBe(fresh.userId)
    expect(store.getUser(old.userId)?.chatId).toBeUndefined()
  })

  it('rejects an expired code', () => {
    let now = 0
    const store = new Store(undefined, () => now)
    const { code } = store.newPairCode()
    now = PAIR_TTL_MS + 1
    expect(() => store.claimPairCode(code, 1, 'Anna')).toThrow(/unknown or expired/)
  })

  it('reuses the existing user id when the glasses ask for a fresh code', () => {
    const store = new Store()
    const first = store.newPairCode()
    const again = store.newPairCode(first.userId)
    expect(again.userId).toBe(first.userId)
    expect(again.code).not.toBe(first.code)
  })
})

describe('Store cards', () => {
  it('saving a card activates it and replaces a card with the same name', () => {
    const store = new Store()
    const { userId } = store.newPairCode()
    store.saveCard(userId, { name: 'Pharmacy', words: ['a'] })
    store.saveCard(userId, { name: 'Cafe', words: ['latte'] })
    expect(store.activeCard(userId)?.name).toBe('Cafe')
    store.saveCard(userId, { name: 'pharmacy', words: ['b'] })
    expect(store.getUser(userId)?.cards.map(c => c.name)).toEqual(['Cafe', 'pharmacy'])
    expect(store.activateCard(userId, 'Cafe').words).toEqual(['latte'])
    expect(() => store.activateCard(userId, 'Nope')).toThrow(AppError)
  })

  it('records session events with the card active at start, and rejects events after end', () => {
    const store = new Store()
    const { userId, code } = store.newPairCode()
    store.claimPairCode(code, 7, 'Anna')
    store.saveCard(userId, { name: 'Pharmacy', words: ['ibuprofen'] })
    const s = store.startSession(userId)
    expect(s.cardName).toBe('Pharmacy')
    store.addEvent(s.id, 'ibuprofen', 'reveal')
    expect(store.getSession(s.id)?.events.map(e => e.action)).toEqual(['reveal'])
    expect(() => store.addEvent('nope', 'x', 'said')).toThrow(/Unknown session/)
  })

  it('ends a session once and finds the latest ended one', () => {
    let now = 100
    const store = new Store(undefined, () => now)
    const { userId, code } = store.newPairCode()
    store.claimPairCode(code, 7, 'Anna')
    const a = store.startSession(userId)
    const b = store.startSession(userId)
    now = 200
    store.endSession(a.id, 'first')
    now = 300
    store.endSession(b.id, 'second')
    now = 400
    expect(store.endSession(b.id, 'again').endedAt).toBe(300)
    expect(store.lastEndedSession(userId)?.summary).toBe('second')
    expect(() => store.addEvent(b.id, 'x', 'said')).toThrow(/already ended/)
  })

  it('persists to disk and reloads', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'wordline-')), 'store.json')
    const a = new Store(file)
    const { userId, code } = a.newPairCode()
    const unpaired = a.newPairCode()
    a.claimPairCode(code, 7, 'Anna')
    a.saveCard(userId, { name: 'Pharmacy', words: ['ibuprofen'] })
    const b = new Store(file)
    expect(b.activeCard(userId)?.words).toEqual(['ibuprofen'])
    expect(b.getUser(unpaired.userId)).toBeUndefined() // unpaired users never hit disk
  })
})

describe('Store abuse limits', () => {
  it('refuses sessions for unpaired glasses and caps events per session', () => {
    const store = new Store()
    const { userId, code } = store.newPairCode()
    expect(() => store.startSession(userId)).toThrow(/Pair the glasses/)
    store.claimPairCode(code, 1, 'Anna')
    const s = store.startSession(userId)
    for (let i = 0; i < 500; i++) store.addEvent(s.id, 'w', 'said')
    expect(() => store.addEvent(s.id, 'w', 'said')).toThrow(/Too many events/)
  })

  it('forgets unpaired users once their code expires', () => {
    let now = 0
    const store = new Store(undefined, () => now)
    const { userId } = store.newPairCode()
    now = 11 * 60_000
    store.newPairCode()
    expect(store.getUser(userId)).toBeUndefined()
  })
})
