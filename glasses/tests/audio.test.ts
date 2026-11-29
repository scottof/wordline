import { describe, expect, it } from 'vitest'
import { Chunker, rms, toBytes, Transcript, wavFromPcm } from '../src/audio'

// 100 ms of s16le mono at 16 kHz = 1600 samples = 3200 bytes, like one SDK audio event.
function frame(amplitude: number): Uint8Array {
  const b = new Uint8Array(3200)
  const v = new DataView(b.buffer)
  for (let i = 0; i < 1600; i++) v.setInt16(i * 2, i % 2 === 0 ? amplitude : -amplitude, true)
  return b
}
const quiet = () => frame(10)
const loud = () => frame(3000)

describe('toBytes', () => {
  it('passes Uint8Array through and converts number[] from the simulator', () => {
    const u = new Uint8Array([1, 2])
    expect(toBytes(u)).toBe(u)
    expect(Array.from(toBytes([1, 255]))).toEqual([1, 255])
  })

  it('decodes base64 and returns empty for unknown input', () => {
    expect(Array.from(toBytes(btoa('\x01\x02')))).toEqual([1, 2])
    expect(toBytes(undefined).length).toBe(0)
  })
})

describe('rms', () => {
  it('measures signed 16-bit amplitude', () => {
    expect(rms(frame(1000))).toBeCloseTo(1000)
    expect(rms(new Uint8Array())).toBe(0)
  })
})

describe('Chunker', () => {
  it('never emits during silence', () => {
    const c = new Chunker()
    for (let i = 0; i < 50; i++) expect(c.push(quiet())).toBeNull()
    expect(c.flush()).toBeNull()
  })

  it('cuts after 500 ms of silence following speech, keeping pre-roll', () => {
    const c = new Chunker()
    for (let i = 0; i < 5; i++) c.push(quiet())
    for (let i = 0; i < 5; i++) expect(c.push(loud())).toBeNull()
    let out: Uint8Array | null = null
    for (let i = 0; i < 5 && !out; i++) out = c.push(quiet())
    expect(out).not.toBeNull()
    // 3 frames pre-roll + 5 speech + 5 silence
    expect(out!.length).toBe(13 * 3200)
  })

  it('cuts at 2 s during continuous speech', () => {
    const c = new Chunker()
    let out: Uint8Array | null = null
    let pushes = 0
    while (!out && pushes < 50) {
      out = c.push(loud())
      pushes++
    }
    expect(pushes).toBe(20)
    expect(out!.length).toBe(20 * 3200)
  })

  it('drops a click shorter than 200 ms of voice', () => {
    const c = new Chunker()
    c.push(loud())
    let out: Uint8Array | null = null
    for (let i = 0; i < 6; i++) out = out ?? c.push(quiet())
    expect(out).toBeNull()
  })

  it('flush returns buffered speech when the mic stops', () => {
    const c = new Chunker()
    for (let i = 0; i < 4; i++) c.push(loud())
    expect(c.flush()?.length).toBe(4 * 3200)
  })
})

describe('wavFromPcm', () => {
  it('writes a valid 44-byte header for 16 kHz mono s16le', () => {
    const wav = wavFromPcm(new Uint8Array(3200))
    const v = new DataView(wav.buffer)
    const str = (o: number) => String.fromCharCode(...wav.slice(o, o + 4))
    expect(wav.length).toBe(3244)
    expect(str(0)).toBe('RIFF')
    expect(v.getUint32(4, true)).toBe(36 + 3200)
    expect(str(8)).toBe('WAVE')
    expect(v.getUint16(22, true)).toBe(1)
    expect(v.getUint32(24, true)).toBe(16000)
    expect(v.getUint16(34, true)).toBe(16)
    expect(str(36)).toBe('data')
    expect(v.getUint32(40, true)).toBe(3200)
  })
})

describe('Transcript', () => {
  it('keeps only the last 30 s and ignores empty text', () => {
    const t = new Transcript(30_000)
    t.add('hello', 0)
    t.add('', 1000)
    t.add('world', 20_000)
    expect(t.text()).toBe('hello world')
    t.add('again', 40_000)
    expect(t.text()).toBe('world again')
  })
})

describe('Transcript.clear', () => {
  it('drops everything for a new conversation', () => {
    const t = new Transcript()
    t.add('hello', 0)
    t.clear()
    expect(t.text()).toBe('')
  })
})
