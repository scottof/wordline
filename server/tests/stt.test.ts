import { describe, expect, it } from 'vitest'
import { cleanTranscript, isWav } from '../src/stt'

describe('cleanTranscript', () => {
  it('keeps real speech, collapsing whitespace', () => {
    expect(cleanTranscript('  Hi,   what can I get you? ')).toBe('Hi, what can I get you?')
  })

  it('drops whisper silence hallucinations regardless of case and punctuation', () => {
    expect(cleanTranscript('Thank you.')).toBe('')
    expect(cleanTranscript(' you ')).toBe('')
    expect(cleanTranscript('Thanks for watching!')).toBe('')
  })

  it('drops empty and punctuation-only text', () => {
    expect(cleanTranscript('')).toBe('')
    expect(cleanTranscript(' ... ')).toBe('')
  })

  it('keeps a sentence that merely contains a filler phrase', () => {
    expect(cleanTranscript('Thank you, do you have a prescription?')).toBe('Thank you, do you have a prescription?')
  })
})

describe('isWav', () => {
  const header = (riff: string, wave: string) => {
    const b = new Uint8Array(100)
    b.set([...riff].map(c => c.charCodeAt(0)), 0)
    b.set([...wave].map(c => c.charCodeAt(0)), 8)
    return b
  }

  it('accepts a RIFF/WAVE body', () => {
    expect(isWav(header('RIFF', 'WAVE'))).toBe(true)
  })

  it('rejects other formats and bodies too short for a header', () => {
    expect(isWav(header('OggS', 'WAVE'))).toBe(false)
    expect(isWav(new Uint8Array(10))).toBe(false)
  })
})
