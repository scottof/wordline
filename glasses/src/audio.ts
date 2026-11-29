// Mic pipeline, pure functions only (no SDK, no network) so it can be unit tested.
//
//   100 ms PCM frames ─▶ Chunker (energy VAD) ─▶ chunk ─▶ wavFromPcm ─▶ POST /stt
//                         │ idle: keep 300 ms pre-roll only
//                         │ speaking: cut at 2 s, or after 500 ms of silence
//                         └ drop chunks with < 200 ms of voice (never sent)

export const SAMPLE_RATE = 16_000
const BYTES_PER_MS = (SAMPLE_RATE * 2) / 1000

// The SDK hands PCM over as Uint8Array on device but as number[] (or base64) in the simulator.
export function toBytes(pcm: unknown): Uint8Array {
  if (pcm instanceof Uint8Array) return pcm
  if (Array.isArray(pcm)) return Uint8Array.from(pcm as number[])
  if (pcm instanceof ArrayBuffer) return new Uint8Array(pcm)
  if (typeof pcm === 'string') return Uint8Array.from(atob(pcm), c => c.charCodeAt(0))
  return new Uint8Array()
}

export function rms(frame: Uint8Array): number {
  const n = Math.floor(frame.length / 2)
  if (n === 0) return 0
  const view = new DataView(frame.buffer, frame.byteOffset, n * 2)
  let sum = 0
  for (let i = 0; i < n; i++) {
    const s = view.getInt16(i * 2, true)
    sum += s * s
  }
  return Math.sqrt(sum / n)
}

export interface ChunkerOptions {
  minThreshold: number
  maxChunkMs: number
  silenceCutMs: number
  minVoiceMs: number
  prerollMs: number
}

const DEFAULTS: ChunkerOptions = {
  minThreshold: 150,
  maxChunkMs: 2000,
  silenceCutMs: 500,
  minVoiceMs: 200,
  prerollMs: 300,
}

export class Chunker {
  private frames: Uint8Array[] = []
  private speaking = false
  private voiceMs = 0
  private silenceMs = 0
  private noiseFloor = 0
  private readonly opts: ChunkerOptions

  constructor(opts: Partial<ChunkerOptions> = {}) {
    this.opts = { ...DEFAULTS, ...opts }
  }

  /** Returns a PCM chunk ready for STT, or null if still collecting. */
  push(frame: Uint8Array): Uint8Array | null {
    if (frame.length === 0) return null
    const ms = frame.length / BYTES_PER_MS
    const level = rms(frame)
    const voiced = level > Math.max(this.opts.minThreshold, this.noiseFloor * 3)
    if (!voiced) {
      // Slow-moving estimate of room noise so a loud room does not count as speech.
      this.noiseFloor = this.noiseFloor === 0 ? level : this.noiseFloor * 0.95 + level * 0.05
    }

    this.frames.push(frame)

    if (!this.speaking) {
      if (voiced) {
        this.speaking = true
        this.voiceMs = ms
        this.silenceMs = 0
      } else {
        this.trimTo(this.opts.prerollMs)
      }
      return null
    }

    if (voiced) {
      this.voiceMs += ms
      this.silenceMs = 0
    } else {
      this.silenceMs += ms
    }

    if (this.durationMs() >= this.opts.maxChunkMs || this.silenceMs >= this.opts.silenceCutMs) {
      return this.flush()
    }
    return null
  }

  /** Emit whatever voiced audio is buffered (e.g. when the mic stops). */
  flush(): Uint8Array | null {
    const enough = this.speaking && this.voiceMs >= this.opts.minVoiceMs
    const out = enough ? concat(this.frames) : null
    this.frames = []
    this.speaking = false
    this.voiceMs = 0
    this.silenceMs = 0
    return out
  }

  private durationMs(): number {
    return this.frames.reduce((n, f) => n + f.length, 0) / BYTES_PER_MS
  }

  private trimTo(ms: number) {
    while (this.frames.length > 1 && this.durationMs() > ms) this.frames.shift()
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

/** Wrap s16le mono PCM in a 44-byte WAV header. */
export function wavFromPcm(pcm: Uint8Array, sampleRate = SAMPLE_RATE): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(44 + pcm.length)
  const v = new DataView(out.buffer)
  const ascii = (offset: number, s: string) => [...s].forEach((c, i) => v.setUint8(offset + i, c.charCodeAt(0)))
  ascii(0, 'RIFF')
  v.setUint32(4, 36 + pcm.length, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  v.setUint32(16, 16, true) // fmt chunk size
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * 2, true) // byte rate
  v.setUint16(32, 2, true) // block align
  v.setUint16(34, 16, true) // bits per sample
  ascii(36, 'data')
  v.setUint32(40, pcm.length, true)
  out.set(pcm, 44)
  return out
}

/** Rolling transcript: keeps only lines from the last `windowMs`. */
export class Transcript {
  private lines: { at: number; text: string }[] = []

  constructor(private readonly windowMs = 30_000) {}

  add(text: string, now = Date.now()) {
    if (text) this.lines.push({ at: now, text })
    this.lines = this.lines.filter(l => now - l.at <= this.windowMs)
  }

  text(): string {
    return this.lines.map(l => l.text).join(' ')
  }

  clear() {
    this.lines = []
  }
}
