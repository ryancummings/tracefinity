import { describe, expect, it } from 'vitest'
import { spreadLabels } from './labelLayout'

const label = (x: number, y: number) => ({ x, y, width: 100, height: 20 })

describe('spreadLabels', () => {
  it('leaves labels alone when none overlap', () => {
    const labels = [label(50, 50), label(200, 50), label(50, 100)]
    expect(spreadLabels(labels, 400, 400)).toEqual(labels)
  })

  it('separates labels that share a row, and keeps the first in place', () => {
    const [a, b, c] = spreadLabels([label(50, 100), label(80, 100), label(110, 100)], 400, 400)
    expect(a.y).toBe(100)
    for (const [p, q] of [[a, b], [a, c], [b, c]]) {
      expect(Math.abs(p.y - q.y)).toBeGreaterThanOrEqual(20)
    }
  })

  it('keeps moved labels inside the canvas', () => {
    const spread = spreadLabels([label(50, 10), label(50, 10), label(50, 10)], 400, 80)
    for (const { y } of spread) {
      expect(y).toBeGreaterThanOrEqual(10)
      expect(y).toBeLessThanOrEqual(70)
    }
  })

  it('pulls labels in from the sides', () => {
    const spread = spreadLabels([label(10, 50), label(395, 100)], 400, 400)
    expect(spread.map(({ x }) => x)).toEqual([50, 350])
  })

  it('leaves a label in place when there is no room to move it', () => {
    expect(spreadLabels([label(50, 10), label(50, 10)], 400, 20)[1].y).toBe(10)
  })
})
