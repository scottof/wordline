// Batch STT over our backend: chunk the mic stream with a simple VAD and POST each chunk as WAV.
// Chunks are sent one at a time so transcript order is kept; audio is dropped after sending.
import { Chunker, wavFromPcm } from '../audio'
import { postStt } from '../api'

export interface SttClient {
  sendPcm(chunk: Uint8Array): void
  close(): void
}

const MAX_QUEUE = 3

export function startSttStream(
  onText: (text: string) => void,
  onError: (err: unknown) => void,
  getUserId: () => string | null,
): SttClient {
  const chunker = new Chunker()
  const queue: Uint8Array[] = []
  let busy = false
  let closed = false

  async function drain() {
    if (busy) return
    busy = true
    while (queue.length > 0 && !closed) {
      const pcm = queue.shift()!
      const userId = getUserId()
      if (!userId) continue // not paired yet: drop audio, never send it anonymously
      try {
        const text = await postStt(wavFromPcm(pcm), userId)
        if (text) onText(text)
      } catch (err) {
        onError(err)
      }
    }
    busy = false
  }

  function enqueue(pcm: Uint8Array | null) {
    if (!pcm) return
    queue.push(pcm)
    // If the backend falls behind, stale speech is worth less than fresh speech.
    while (queue.length > MAX_QUEUE) queue.shift()
    void drain()
  }

  return {
    sendPcm(chunk) {
      if (!closed) enqueue(chunker.push(chunk))
    },
    close() {
      enqueue(chunker.flush())
      closed = true
    },
  }
}
