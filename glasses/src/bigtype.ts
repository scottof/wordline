// Big type for the reveal screen. The SDK has no font size, so the word is drawn on a canvas
// and sent as images. One image container is at most 288x144, so a 576x144 band is split
// into two halves (left, right). updateImageRawData takes PNG bytes; the SDK converts to 4-bit.

export const BAND_W = 576
export const BAND_H = 144
export const HALF_W = BAND_W / 2
export const MAX_FONT_PX = 120
export const MIN_FONT_PX = 40
export const SIDE_MARGIN_PX = 16

/** Largest font size (step 4 px) at which `measure(size)` fits the band, never below MIN_FONT_PX. */
export function fitFontSize(measure: (sizePx: number) => number, maxWidth = BAND_W - 2 * SIDE_MARGIN_PX): number {
  for (let size = MAX_FONT_PX; size > MIN_FONT_PX; size -= 4) {
    if (measure(size) <= maxWidth) return size
  }
  return MIN_FONT_PX
}

const fontAt = (px: number) => `bold ${px}px -apple-system, "Helvetica Neue", Arial, sans-serif`

function toPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async b => (b ? resolve(new Uint8Array(await b.arrayBuffer())) : reject(new Error('toBlob failed'))), 'image/png')
  })
}

/** Draws `word` white-on-black, as large as fits, and returns [left, right] PNG halves. */
export async function renderWordHalves(word: string): Promise<[Uint8Array, Uint8Array]> {
  const band = document.createElement('canvas')
  band.width = BAND_W
  band.height = BAND_H
  const ctx = band.getContext('2d')
  if (!ctx) throw new Error('2d canvas context unavailable')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, BAND_W, BAND_H)
  const size = fitFontSize(px => {
    ctx.font = fontAt(px)
    return ctx.measureText(word).width
  })
  ctx.font = fontAt(size)
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(word, BAND_W / 2, BAND_H / 2)

  const halves = [0, HALF_W].map(x => {
    const half = document.createElement('canvas')
    half.width = HALF_W
    half.height = BAND_H
    half.getContext('2d')!.drawImage(band, x, 0, HALF_W, BAND_H, 0, 0, HALF_W, BAND_H)
    return toPng(half)
  })
  const [left, right] = await Promise.all(halves)
  return [left, right]
}

/** Kill rule from the spec: once an image reveal takes longer than this, stay on text. */
export const BIG_TYPE_BUDGET_MS = 1000

export class BigTypeGate {
  private enabled: boolean
  private readonly forced: boolean

  constructor(mode: string | null) {
    this.enabled = mode !== '0'
    this.forced = mode === '1'
  }

  get on(): boolean {
    return this.enabled
  }

  /** Record one reveal's duration; returns false once big type has been switched off. */
  record(ms: number): boolean {
    if (!this.forced && ms > BIG_TYPE_BUDGET_MS) this.enabled = false
    return this.enabled
  }

  fail() {
    if (!this.forced) this.enabled = false
  }
}
