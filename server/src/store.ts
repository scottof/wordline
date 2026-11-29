import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomInt, randomUUID } from 'node:crypto'
import { AppError } from './errors'

// Pairing:  glasses POST /pair/new ─▶ code (10 min) ─▶ carer sends /pair <code> ─▶ user.chatId set
// Cards:    carer /card Name: a, b ─▶ user.cards (same name replaces) ─▶ activeCard = Name

export const PAIR_TTL_MS = 10 * 60_000
export const MAX_CARD_WORDS = 30
export const MAX_LIVE_PAIR_CODES = 1000
export const MAX_SESSION_EVENTS = 500

// Persistence: only paired users (and their sessions) are written to disk. Unpaired users and pair
// codes live in memory, so unauthenticated /pair/new calls never grow or rewrite the store file.

export interface Card {
  name: string
  words: string[]
}

export interface User {
  id: string
  chatId?: number
  carerName?: string
  cards: Card[]
  activeCard?: string
}

interface PairCode {
  userId: string
  expiresAt: number
}

export type CueAction = 'reveal' | 'said' | 'help'

export interface SessionEvent {
  word: string
  action: CueAction
  at: number
}

export interface Session {
  id: string
  userId: string
  cardName: string | null
  startedAt: number
  endedAt?: number
  summary?: string | null
  events: SessionEvent[]
}

interface Data {
  users: Record<string, User>
  pairCodes: Record<string, PairCode>
  sessions: Record<string, Session>
}

export function parseCard(input: string): Card {
  const idx = input.indexOf(':')
  if (idx < 1) throw new AppError('Use: /card Name: word, word, word', 400)
  const name = input.slice(0, idx).trim().slice(0, 40)
  const seen = new Set<string>()
  const words: string[] = []
  for (const raw of input.slice(idx + 1).split(',')) {
    const word = raw.trim().replace(/\s+/g, ' ')
    if (word && !seen.has(word.toLowerCase())) {
      seen.add(word.toLowerCase())
      words.push(word)
    }
  }
  if (!name) throw new AppError('The card needs a name before the colon', 400)
  if (words.length === 0) throw new AppError('The card needs at least one word', 400)
  if (words.length > MAX_CARD_WORDS) throw new AppError(`At most ${MAX_CARD_WORDS} words per card`, 400)
  return { name, words }
}

export class Store {
  private data: Data = { users: {}, pairCodes: {}, sessions: {} }

  constructor(
    private readonly file?: string,
    private readonly now: () => number = Date.now,
  ) {
    if (file && existsSync(file)) this.data = { ...this.data, ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<Data>) }
  }

  newPairCode(existingUserId?: string): { code: string; userId: string } {
    this.pruneCodes()
    if (Object.keys(this.data.pairCodes).length >= MAX_LIVE_PAIR_CODES) {
      throw new AppError('Too many pairing requests, try again in a few minutes', 429)
    }
    const user = existingUserId ? this.data.users[existingUserId] : undefined
    const userId = user?.id ?? randomUUID()
    if (!user) this.data.users[userId] = { id: userId, cards: [] }
    let code: string
    do code = String(randomInt(100_000, 1_000_000))
    while (this.data.pairCodes[code])
    this.data.pairCodes[code] = { userId, expiresAt: this.now() + PAIR_TTL_MS }
    return { code, userId }
  }

  claimPairCode(code: string, chatId: number, carerName: string): User {
    this.pruneCodes()
    const entry = this.data.pairCodes[code.trim()]
    if (!entry) throw new AppError('That code is unknown or expired. Open Wordline on the glasses for a new one.', 404)
    delete this.data.pairCodes[code.trim()]
    const user = this.mustUser(entry.userId)
    // A chat follows the glasses it paired with last (e.g. after the WebView storage was wiped).
    for (const other of Object.values(this.data.users)) if (other.chatId === chatId) delete other.chatId
    user.chatId = chatId
    user.carerName = carerName
    this.save()
    return user
  }

  getUser(userId: string): User | undefined {
    return this.data.users[userId]
  }

  userForChat(chatId: number): User | undefined {
    return Object.values(this.data.users).find(u => u.chatId === chatId)
  }

  saveCard(userId: string, card: Card): User {
    const user = this.mustUser(userId)
    user.cards = [...user.cards.filter(c => c.name.toLowerCase() !== card.name.toLowerCase()), card]
    user.activeCard = card.name
    this.save()
    return user
  }

  activateCard(userId: string, name: string): Card {
    const user = this.mustUser(userId)
    const card = user.cards.find(c => c.name === name)
    if (!card) throw new AppError(`No card called ${name}`, 404)
    user.activeCard = card.name
    this.save()
    return card
  }

  activeCard(userId: string): Card | undefined {
    const user = this.data.users[userId]
    return user?.cards.find(c => c.name === user.activeCard)
  }

  startSession(userId: string): Session {
    const user = this.mustUser(userId)
    if (!user.chatId) throw new AppError('Pair the glasses with a carer first', 403)
    const session: Session = {
      id: randomUUID(),
      userId,
      cardName: user.activeCard ?? null,
      startedAt: this.now(),
      events: [],
    }
    this.data.sessions[session.id] = session
    this.save()
    return session
  }

  addEvent(sessionId: string, word: string, action: CueAction): Session {
    const session = this.mustSession(sessionId)
    if (session.endedAt) throw new AppError('Session already ended', 409)
    if (session.events.length >= MAX_SESSION_EVENTS) throw new AppError('Too many events in this session', 429)
    session.events.push({ word, action, at: this.now() })
    this.save()
    return session
  }

  /** Idempotent: ending twice returns the already-ended session. */
  endSession(sessionId: string, summary: string | null): Session {
    const session = this.mustSession(sessionId)
    if (!session.endedAt) {
      session.endedAt = this.now()
      session.summary = summary
      this.save()
    }
    return session
  }

  lastEndedSession(userId: string): Session | undefined {
    return Object.values(this.data.sessions)
      .filter(s => s.userId === userId && s.endedAt)
      .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))[0]
  }

  getSession(sessionId: string): Session | undefined {
    return this.data.sessions[sessionId]
  }

  private mustSession(sessionId: string): Session {
    const session = this.data.sessions[sessionId]
    if (!session) throw new AppError('Unknown session', 404)
    return session
  }

  private mustUser(userId: string): User {
    const user = this.data.users[userId]
    if (!user) throw new AppError('Unknown user', 404)
    return user
  }

  private pruneCodes() {
    const now = this.now()
    for (const [code, entry] of Object.entries(this.data.pairCodes)) {
      if (entry.expiresAt <= now) delete this.data.pairCodes[code]
    }
    // Unpaired users exist only while one of their codes is live.
    const waiting = new Set(Object.values(this.data.pairCodes).map(e => e.userId))
    for (const user of Object.values(this.data.users)) {
      if (!user.chatId && !waiting.has(user.id)) delete this.data.users[user.id]
    }
  }

  private persistable(): Data {
    const users = Object.fromEntries(Object.entries(this.data.users).filter(([, u]) => u.chatId))
    const sessions = Object.fromEntries(Object.entries(this.data.sessions).filter(([, s]) => users[s.userId]))
    return { users, pairCodes: {}, sessions }
  }

  private save() {
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true })
    // Write then rename so a crash mid-write never leaves a half-written store.
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.persistable(), null, 2))
    renameSync(`${this.file}.tmp`, this.file)
  }
}
