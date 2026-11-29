import type { Session } from './store'

const HELP_PRESS_WINDOW_MS = 1500

export interface RecapStats {
  saidFromCue: string[]
  neededFullWord: string[]
  helpCount: number
}

/**
 * A word "needed the full word" if it was revealed; it was "said from the first sound"
 * if marked said without a reveal. Help shows all 3 words at once, so it is counted, not attributed.
 */
export function recapStats(session: Session): RecapStats {
  const revealed = new Set<string>()
  const said: string[] = []
  let helpAt = -Infinity
  let helpCount = 0
  for (const e of session.events) {
    if (e.action === 'reveal') revealed.add(e.word)
    if (e.action === 'said' && !said.includes(e.word)) said.push(e.word)
    // One long press logs a help event per word as separate requests; count presses, not words.
    if (e.action === 'help') {
      if (e.at - helpAt > HELP_PRESS_WINDOW_MS) helpCount++
      helpAt = e.at
    }
  }
  return {
    saidFromCue: said.filter(w => !revealed.has(w)),
    neededFullWord: [...revealed],
    helpCount,
  }
}

export function formatRecap(session: Session, endedAt: number, summary: string | null): string {
  const minutes = Math.max(1, Math.round((endedAt - session.startedAt) / 60_000))
  const stats = recapStats(session)
  const lines = [`Wordline recap: ${session.cardName ?? 'no card'} (${minutes} min)`]
  if (stats.saidFromCue.length === 0 && stats.neededFullWord.length === 0 && stats.helpCount === 0) {
    lines.push('No cues were used.')
  }
  if (stats.saidFromCue.length) lines.push(`Said from the first sound: ${stats.saidFromCue.join(', ')}`)
  if (stats.neededFullWord.length) lines.push(`Needed the full word: ${stats.neededFullWord.join(', ')}`)
  if (stats.helpCount) lines.push(`Asked for help: ${stats.helpCount}×`)
  const safe = summary ? sanitizeSummary(summary) : ''
  if (safe) lines.push(`Summary: ${safe}`)
  return lines.join('\n')
}

/** Telegram auto-links URLs and phone numbers; the summary is steerable by whoever speaks, so drop them. */
export function sanitizeSummary(text: string): string {
  return text
    .replace(/[*_`#>]+/g, '') // plain-text message: markdown would show as literal symbols
    .replace(/^\s*(?:conversation\s+)?(?:recap|summary)\s*:\s*/i, '')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[link removed]')
    .replace(/\b[\w.-]+\.(?:com|net|org|io|ru|xyz|info|link|me|co)\b\S*/gi, '[link removed]')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '[number removed]')
    .trim()
}

export const SUMMARY_INSTRUCTIONS =
  'You write a recap for the carer of a person with aphasia. You get what the OTHER person said during a short ' +
  'conversation (a clerk, a doctor, a waiter). In at most 2 short lines, say what the conversation was about and its ' +
  'outcome. Plain text, no names, no medical advice, no speculation about the user.'
