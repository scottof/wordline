// All network calls go to our backend; the app holds no API keys.
export const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:8787'

// Longer than the server's slowest path (STT 10 s timeout) so we never abort a request that would succeed.
const REQUEST_TIMEOUT_MS = 15_000

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  const data = (await res.json()) as T & { error?: string }
  if (!res.ok) throw new Error(data.error ?? `${path} ${res.status}`)
  return data
}

export function postStt(wav: Uint8Array<ArrayBuffer>, userId: string): Promise<string> {
  return call<{ text?: string }>(`/stt?userId=${encodeURIComponent(userId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/wav' },
    body: wav,
  }).then(d => d.text ?? '')
}

export function newPairCode(userId: string | null) {
  return call<{ code: string; userId: string; botUsername: string }>('/pair/new', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(userId ? { userId } : {}),
  })
}

export function pairStatus(userId: string) {
  return call<{ paired: boolean; carerName: string | null }>(`/pair/status?userId=${encodeURIComponent(userId)}`)
}

export function activeCard(userId: string) {
  return call<{ name: string | null; words: string[] }>(`/card/active?userId=${encodeURIComponent(userId)}`)
}

export function postCues(userId: string, transcriptTail: string) {
  return call<{ cues: { word: string; cue: string }[]; card: string | null; source?: 'llm' | 'cache' | 'fallback' }>('/cues', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, transcriptTail }),
  })
}

export function startSession(userId: string) {
  return call<{ sessionId: string; cardName: string | null }>('/session/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId }),
  })
}

export function postEvent(sessionId: string, word: string, action: 'reveal' | 'said' | 'help') {
  return call<{ ok: boolean }>('/session/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, word, action }),
  })
}

export function injectedLines() {
  return call<{ lines: string[]; end?: boolean }>('/debug/transcript')
}

export function endSession(sessionId: string, transcriptTail: string) {
  return call<{ ok: boolean; sent: boolean; carerName: string | null }>('/session/end', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, transcriptTail }),
  })
}
