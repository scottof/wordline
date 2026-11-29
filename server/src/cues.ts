import { OpenRouter } from '@openrouter/sdk'
import type { Card } from './store'

export interface Cue {
  word: string
  cue: string
}

export const DEFAULT_MODEL = 'anthropic/claude-haiku-5.5'
export const CUE_COUNT = 3
export const MIN_INTERVAL_MS = 2000

/** First sound of a word: up to and including the first vowel, padded to 3 characters max. */
export function cueFor(word: string): string {
  const w = word.trim().toLowerCase()
  const firstVowel = w.search(/[aeiouy]/)
  if (firstVowel <= 0) return w.slice(0, 2) // starts with a vowel, or a number like "400 mg"
  return w.slice(0, Math.min(3, Math.max(firstVowel + 1, 3))).trim()
}

export function toCues(words: string[]): Cue[] {
  return words.map(word => ({ word, cue: cueFor(word) }))
}

export function fallbackCues(card: Card): Cue[] {
  return toCues(card.words.slice(0, CUE_COUNT))
}

/**
 * Keep only words that are on the card (case-insensitive, card spelling wins),
 * de-duplicated, topped up from the card in order so there are always 3.
 */
export function validateWords(proposed: unknown, card: Card): string[] {
  const byLower = new Map(card.words.map(w => [w.toLowerCase(), w]))
  const out: string[] = []
  if (Array.isArray(proposed)) {
    for (const p of proposed) {
      const match = typeof p === 'string' ? byLower.get(p.trim().toLowerCase()) : undefined
      if (match && !out.includes(match)) out.push(match)
    }
  }
  for (const w of card.words) {
    if (out.length >= Math.min(CUE_COUNT, card.words.length)) break
    if (!out.includes(w)) out.push(w)
  }
  return out.slice(0, CUE_COUNT)
}

/** Pull the first JSON object out of a model reply (models sometimes wrap it in prose or fences). */
export function parseModelJson(text: string): unknown {
  const match = text.match(/\{[\s\S]*\}/)
  if (!match) return undefined
  try {
    return JSON.parse(match[0])
  } catch {
    return undefined
  }
}

export const CUE_INSTRUCTIONS =
  'You help a person with aphasia find words during a live conversation. ' +
  'Given a context card and what the other person just said, pick the 3 card words the user ' +
  'most likely needs in their NEXT reply, most likely first. Use ONLY words copied exactly from the card. ' +
  'If nothing fits, return the first 3 card words. ' +
  'Reply with JSON only: {"words":["w1","w2","w3"]}'

export function buildInput(card: Card, transcriptTail: string): string {
  return `Card "${card.name}": ${JSON.stringify(card.words)}\nConversation so far (other person speaking):\n"${transcriptTail.slice(-600)}"`
}

let client: OpenRouter | null = null
function openRouter(apiKey: string): OpenRouter {
  client ??= new OpenRouter({ apiKey, appTitle: 'Wordline' })
  return client
}

/** One non-streaming Responses API call; returns the reply text or throws with the API's reason. */
export async function askOpenRouter(apiKey: string, model: string, instructions: string, input: string): Promise<string> {
  const response = await openRouter(apiKey).responses.send(
    { responsesRequest: { model, instructions, input, temperature: 0, maxOutputTokens: 400 } },
    { timeoutMs: 6000 },
  )
  if (response.status !== 'completed') {
    throw new Error(`OpenRouter response ${response.status}: ${response.error?.message ?? 'no detail'}`)
  }
  if (response.outputText) return response.outputText
  const message = response.output.find(item => item.type === 'message')
  const part = message && 'content' in message && Array.isArray(message.content)
    ? message.content.find((p: { type: string }) => p.type === 'output_text')
    : undefined
  return part && 'text' in part && typeof part.text === 'string' ? part.text : ''
}

export async function pickCues(card: Card, transcriptTail: string, apiKey: string, model: string): Promise<Cue[]> {
  if (!transcriptTail.trim()) return fallbackCues(card)
  const text = await askOpenRouter(apiKey, model, CUE_INSTRUCTIONS, buildInput(card, transcriptTail))
  const parsed = parseModelJson(text) as { words?: unknown } | undefined
  return toCues(validateWords(parsed?.words, card))
}

/**
 * Per-user throttle: at most one LLM call per MIN_INTERVAL_MS; in between, reuse the last answer.
 * Falls back to the last good cues (or the card's first words) when the model fails.
 */
export class CueService {
  private last = new Map<string, { at: number; key: string; cues: Cue[] }>()

  constructor(
    private readonly pick: (card: Card, tail: string) => Promise<Cue[]>,
    private readonly now: () => number = Date.now,
  ) {}

  async get(userId: string, card: Card, tail: string): Promise<{ cues: Cue[]; source: 'llm' | 'cache' | 'fallback' }> {
    const key = `${card.name}|${tail}`
    const prev = this.last.get(userId)
    const sameCard = prev?.key.startsWith(`${card.name}|`)
    if (prev && sameCard && (prev.key === key || this.now() - prev.at < MIN_INTERVAL_MS)) {
      return { cues: prev.cues, source: 'cache' }
    }
    this.last.set(userId, { at: this.now(), key, cues: prev && sameCard ? prev.cues : fallbackCues(card) })
    try {
      const cues = await this.pick(card, tail)
      this.last.set(userId, { at: this.now(), key, cues })
      return { cues, source: 'llm' }
    } catch (err) {
      console.error('cue pick failed:', (err as Error).message)
      return { cues: this.last.get(userId)!.cues, source: 'fallback' }
    }
  }
}
