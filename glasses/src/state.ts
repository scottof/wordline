// Screen + gesture state machine. Pure: returns the next state and the side effects to run.
//
//   IDLE ──cues arrive──▶ CUES ──tap──▶ REVEAL (4 s) ──timeout/tap──▶ CUES
//    │ tap: mic on/off    │ up/down: move selection
//    │ 2×tap: end session │ 2×tap: "said it" (no reveal)
//                         └ long press: HELP (all 3 words, 4 s) ──timeout/tap──▶ CUES
//   REVEAL/HELP 2×tap: "said it" for the revealed/selected word, back to CUES.
// Every action works without long press (the OS may take it for its menu).

export interface Cue {
  word: string
  cue: string
}

export type Screen = 'idle' | 'cues' | 'reveal' | 'help'

export interface State {
  screen: Screen
  cues: Cue[]
  selected: number
  said: string[]
  /** Cues that arrived during a reveal/help; applied on return so the shown word never changes mid-reveal. */
  pending: Cue[] | null
}

export type Gesture = 'tap' | 'double' | 'up' | 'down' | 'long'

export type Input = { type: 'gesture'; gesture: Gesture } | { type: 'cues'; cues: Cue[] } | { type: 'timeout' }

export type Effect =
  | { kind: 'event'; word: string; action: 'reveal' | 'said' | 'help' }
  | { kind: 'toggleMic' }
  | { kind: 'endSession' }
  | { kind: 'startTimer'; ms: number }

export const REVEAL_MS = 4000

export const initialState: State = { screen: 'idle', cues: [], selected: 0, said: [], pending: null }

const sameWords = (a: Cue[], b: Cue[]) => a.length === b.length && a.every((c, i) => c.word === b[i].word)

function backToCues(state: State, extra: Partial<State> = {}): State {
  const base: State = { ...state, ...extra, screen: 'cues', pending: null }
  if (!state.pending) return base
  return { ...base, cues: state.pending, selected: sameWords(state.cues, state.pending) ? state.selected : 0 }
}

export function reduce(state: State, input: Input): { state: State; effects: Effect[] } {
  if (input.type === 'cues') {
    if (input.cues.length === 0) {
      return { state: { ...state, screen: 'idle', cues: [], selected: 0, pending: null }, effects: [] }
    }
    // Never change the revealed word under the user: hold new cues until they return to the list.
    if (state.screen === 'reveal' || state.screen === 'help') return { state: { ...state, pending: input.cues }, effects: [] }
    const keepSelection = sameWords(state.cues, input.cues)
    const next: State = { ...state, cues: input.cues, selected: keepSelection ? state.selected : 0 }
    if (state.screen === 'idle') next.screen = 'cues'
    return { state: next, effects: [] }
  }

  if (input.type === 'timeout') {
    if (state.screen === 'reveal' || state.screen === 'help') return { state: backToCues(state), effects: [] }
    return { state, effects: [] }
  }

  const selectedWord = state.cues[state.selected]?.word
  const g = input.gesture

  switch (state.screen) {
    case 'idle':
      if (g === 'tap') return { state, effects: [{ kind: 'toggleMic' }] }
      if (g === 'double') return { state, effects: [{ kind: 'endSession' }] }
      return { state, effects: [] }

    case 'cues': {
      const n = state.cues.length
      if (g === 'up' && n > 0) return { state: { ...state, selected: (state.selected - 1 + n) % n }, effects: [] }
      if (g === 'down' && n > 0) return { state: { ...state, selected: (state.selected + 1) % n }, effects: [] }
      if (!selectedWord) return { state, effects: [] }
      if (g === 'tap') {
        return {
          state: { ...state, screen: 'reveal' },
          effects: [{ kind: 'event', word: selectedWord, action: 'reveal' }, { kind: 'startTimer', ms: REVEAL_MS }],
        }
      }
      if (g === 'double') {
        return {
          state: { ...state, said: [...state.said, selectedWord] },
          effects: [{ kind: 'event', word: selectedWord, action: 'said' }],
        }
      }
      if (g === 'long') {
        return {
          state: { ...state, screen: 'help' },
          effects: [
            ...state.cues.map(c => ({ kind: 'event' as const, word: c.word, action: 'help' as const })),
            { kind: 'startTimer', ms: REVEAL_MS },
          ],
        }
      }
      return { state, effects: [] }
    }

    case 'reveal':
    case 'help':
      if (g === 'tap') return { state: backToCues(state), effects: [] }
      if (g === 'double' && selectedWord) {
        return {
          state: backToCues(state, { said: [...state.said, selectedWord] }),
          effects: [{ kind: 'event', word: selectedWord, action: 'said' }],
        }
      }
      return { state, effects: [] }
  }
}
