import { AppError } from './errors'

const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
const GROQ_MODEL = 'whisper-large-v3-turbo'

// Whisper invents these on near-silent chunks. Drop a chunk whose whole text is one of them.
const HALLUCINATIONS = new Set([
  'you',
  'thank you',
  'thanks',
  'thank you very much',
  'thanks for watching',
  'thank you for watching',
  'bye',
  'okay',
  'so',
  'uh',
  'um',
])

export function cleanTranscript(raw: string): string {
  const text = raw.replace(/\s+/g, ' ').trim()
  const key = text.toLowerCase().replace(/[^a-z' ]/g, '').trim()
  if (!key || HALLUCINATIONS.has(key)) return ''
  return text
}

export function isWav(body: Uint8Array): boolean {
  return (
    body.length > 44 &&
    String.fromCharCode(body[0], body[1], body[2], body[3]) === 'RIFF' &&
    String.fromCharCode(body[8], body[9], body[10], body[11]) === 'WAVE'
  )
}

export async function transcribe(wav: Uint8Array<ArrayBuffer>, apiKey: string): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'chunk.wav')
  form.append('model', GROQ_MODEL)
  form.append('response_format', 'json')
  form.append('language', 'en')
  form.append('temperature', '0')

  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200)
    throw new AppError(`Groq STT failed: ${res.status} ${detail}`, 502)
  }
  const data = (await res.json()) as { text?: unknown }
  return cleanTranscript(typeof data.text === 'string' ? data.text : '')
}
