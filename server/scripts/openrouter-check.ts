// One real OpenRouter request end to end: card + clerk line -> 3 cues.
// Run: npm run check:openrouter
import { DEFAULT_MODEL, pickCues } from '../src/cues'

const apiKey = process.env.OPENROUTER_API_KEY
if (!apiKey) {
  console.error('OPENROUTER_API_KEY is not set. Create a key at https://openrouter.ai/keys and put it in server/.env')
  process.exit(1)
}

const model = process.env.OPENROUTER_MODEL || DEFAULT_MODEL
const card = { name: 'Pharmacy', words: ['ibuprofen', '400 mg', 'prescription', 'receipt', 'headache', 'card payment'] }
const line = 'Hi, what can I get you? Do you have a prescription for that?'

const started = Date.now()
try {
  const cues = await pickCues(card, line, apiKey, model)
  console.info(`model ${model}, ${Date.now() - started} ms`)
  console.info(cues.map(c => `${c.cue}... (${c.word})`).join('   '))
} catch (err) {
  console.error(`OpenRouter request failed: ${(err as Error).message}`)
  process.exit(1)
}
