import { describe, expect, it } from 'vitest'
import { BAND_W, BigTypeGate, fitFontSize, MAX_FONT_PX, MIN_FONT_PX, SIDE_MARGIN_PX } from '../src/bigtype'

describe('fitFontSize', () => {
  const widthPerPx = (chars: number) => (px: number) => chars * px * 0.6

  it('uses the max size for a short word', () => {
    expect(fitFontSize(widthPerPx(3))).toBe(MAX_FONT_PX)
  })

  it('shrinks a long word until it fits inside the margins', () => {
    const measure = widthPerPx(12)
    const size = fitFontSize(measure)
    expect(measure(size)).toBeLessThanOrEqual(BAND_W - 2 * SIDE_MARGIN_PX)
    expect(measure(size + 4)).toBeGreaterThan(BAND_W - 2 * SIDE_MARGIN_PX)
  })

  it('never goes below the minimum size', () => {
    expect(fitFontSize(widthPerPx(200))).toBe(MIN_FONT_PX)
  })
})

describe('BigTypeGate (kill rule)', () => {
  it('stays on while reveals are fast and switches off after one slow reveal', () => {
    const gate = new BigTypeGate(null)
    expect(gate.record(400)).toBe(true)
    expect(gate.record(1200)).toBe(false)
    expect(gate.on).toBe(false)
    expect(gate.record(100)).toBe(false)
  })

  it('?big=0 disables it, ?big=1 keeps it on even when slow or failing', () => {
    expect(new BigTypeGate('0').on).toBe(false)
    const forced = new BigTypeGate('1')
    forced.record(5000)
    forced.fail()
    expect(forced.on).toBe(true)
  })
})
