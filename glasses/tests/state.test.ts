import { describe, expect, it } from 'vitest'
import { initialState, reduce, REVEAL_MS, type Cue, type Gesture, type State } from '../src/state'

const cues: Cue[] = [
  { word: 'ibuprofen', cue: 'ib' },
  { word: 'prescription', cue: 'pre' },
  { word: 'receipt', cue: 'rec' },
]
const withCues = (): State => reduce(initialState, { type: 'cues', cues }).state
const g = (state: State, gesture: Gesture) => reduce(state, { type: 'gesture', gesture })

describe('idle', () => {
  it('tap toggles the mic and double tap ends the session', () => {
    expect(g(initialState, 'tap').effects).toEqual([{ kind: 'toggleMic' }])
    expect(g(initialState, 'double').effects).toEqual([{ kind: 'endSession' }])
    expect(g(initialState, 'up').effects).toEqual([])
  })

  it('moves to the cue screen when cues arrive', () => {
    expect(withCues().screen).toBe('cues')
  })
})

describe('cues', () => {
  it('scroll wraps around in both directions', () => {
    let s = withCues()
    s = g(s, 'up').state
    expect(s.selected).toBe(2)
    s = g(s, 'down').state
    expect(s.selected).toBe(0)
  })

  it('tap reveals the selected word, logs it and starts the 4 s timer', () => {
    const s1 = g(withCues(), 'down').state
    const { state, effects } = g(s1, 'tap')
    expect(state.screen).toBe('reveal')
    expect(effects).toEqual([
      { kind: 'event', word: 'prescription', action: 'reveal' },
      { kind: 'startTimer', ms: REVEAL_MS },
    ])
    expect(reduce(state, { type: 'timeout' }).state.screen).toBe('cues')
  })

  it('double tap logs "said" without revealing', () => {
    const { state, effects } = g(withCues(), 'double')
    expect(state.screen).toBe('cues')
    expect(state.said).toEqual(['ibuprofen'])
    expect(effects).toEqual([{ kind: 'event', word: 'ibuprofen', action: 'said' }])
  })

  it('long press shows help for all three words', () => {
    const { state, effects } = g(withCues(), 'long')
    expect(state.screen).toBe('help')
    expect(effects.filter(e => e.kind === 'event')).toHaveLength(3)
  })

  it('empty cues go back to idle', () => {
    expect(reduce(withCues(), { type: 'cues', cues: [] }).state.screen).toBe('idle')
  })
})

describe('reveal and help', () => {
  it('tap returns to cues; double tap logs "said" and returns', () => {
    const revealed = g(withCues(), 'tap').state
    expect(g(revealed, 'tap').state.screen).toBe('cues')
    const said = g(revealed, 'double')
    expect(said.state.screen).toBe('cues')
    expect(said.effects).toEqual([{ kind: 'event', word: 'ibuprofen', action: 'said' }])
  })

  it('new cues never change the revealed word; they apply on return and reset the selection', () => {
    const revealed = g(g(withCues(), 'down').state, 'tap').state
    const during = reduce(revealed, { type: 'cues', cues: [cues[2], cues[0], cues[1]] })
    expect(during.state.screen).toBe('reveal')
    expect(during.state.cues[during.state.selected].word).toBe('prescription')
    // "said it" during the reveal is logged for the word on screen, not the new list
    expect(g(during.state, 'double').effects).toEqual([{ kind: 'event', word: 'prescription', action: 'said' }])
    const back = reduce(during.state, { type: 'timeout' }).state
    expect(back.screen).toBe('cues')
    expect(back.cues[0].word).toBe('receipt')
    expect(back.selected).toBe(0)
    expect(back.pending).toBeNull()
  })

  it('same cues keep the selection', () => {
    const s = g(withCues(), 'down').state
    expect(reduce(s, { type: 'cues', cues: [...cues] }).state.selected).toBe(1)
  })
})
