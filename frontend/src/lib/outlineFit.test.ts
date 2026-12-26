import { describe, expect, it } from 'vitest'
import type { Point } from '@/types'
import { TIDY_MM, fitOutline, outlineFitter } from './outlineFit'
import { accuracyForEpsilon, distanceToOutline, simplifyEpsilon, simplifyPolygon } from './svg'

// repeatable noise between -1 and 1
function noise(seed = 7) {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 1073741824 - 1
  }
}

/** Points every `step` mm along a closed outline, each moved by up to `wobble` mm. */
function trace(outline: Point[], step: number, wobble: number): Point[] {
  const next = noise()
  return outline.flatMap((a, i) => {
    const b = outline[(i + 1) % outline.length]
    const parts = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step))
    return Array.from({ length: parts }, (_, k) => ({
      x: a.x + (b.x - a.x) * k / parts + wobble * next(), y: a.y + (b.y - a.y) * k / parts + wobble * next(),
    }))
  })
}

const circle = (r: number, n = 200): Point[] =>
  Array.from({ length: n }, (_, i) => ({ x: r * Math.cos(2 * Math.PI * i / n), y: r * Math.sin(2 * Math.PI * i / n) }))
const farthest = (points: Point[], outline: Point[]) => Math.max(...points.map(p => distanceToOutline(p, outline)))
const tidy = (points: Point[]) => fitOutline(outlineFitter(points), TIDY_MM)

const rectangle = [{ x: 0, y: 0 }, { x: 90, y: 20 }, { x: 80, y: 60 }, { x: -10, y: 40 }]

describe('fitOutline', () => {
  it('leaves only the corners of a straight-sided outline, where the sides meet', () => {
    const fitted = tidy(trace(rectangle, 3, 0.2))

    expect(fitted).toHaveLength(4)
    for (const corner of rectangle) {
      expect(Math.min(...fitted.map(p => Math.hypot(p.x - corner.x, p.y - corner.y)))).toBeLessThan(0.25)
    }
  })

  it('does not depend on where along a side the outline starts', () => {
    const points = trace(rectangle, 3, 0.2)
    for (const shift of [5, 17, 40]) expect(tidy([...points.slice(shift), ...points.slice(0, shift)])).toHaveLength(4)
  })

  it('spaces points evenly round a curve', () => {
    const fitted = tidy(trace(circle(25), 2, 0.2))
    const gaps = fitted.map((p, i) => Math.hypot(p.x - fitted[(i + 1) % fitted.length].x, p.y - fitted[(i + 1) % fitted.length].y))

    expect(fitted.length).toBeLessThan(35)
    expect(Math.max(...gaps) / Math.min(...gaps)).toBeLessThan(1.3)
    expect(farthest(circle(25), fitted)).toBeLessThan(0.4)
  })

  it('follows a slot-shaped tool with straight sides and round ends more closely than picking points does', () => {
    const end = (x: number, from: number) => Array.from({ length: 41 }, (_, i) => {
      const angle = from + Math.PI * i / 40
      return { x: x + 12 * Math.cos(angle), y: 12 * Math.sin(angle) }
    })
    const slot = [...end(50, -Math.PI / 2), ...end(-50, Math.PI / 2)]
    const points = trace(slot, 2.5, 0.25)
    const fitted = tidy(points)
    let picked = points
    for (let epsilon = 0.05; picked.length > fitted.length; epsilon += 0.02) picked = simplifyPolygon(points, epsilon)

    expect(fitted.length).toBeLessThan(points.length / 3)
    const average = (outline: Point[]) => slot.reduce((sum, p) => sum + distanceToOutline(p, outline), 0) / slot.length
    expect(average(fitted)).toBeLessThan(average(picked) * 0.8)
    // nothing but the ends of the straight sides on them
    expect(fitted.filter(p => Math.abs(p.x) < 45)).toHaveLength(0)
  })

  it('ends a curve where the straight side starts, without doubling back or leaving a flat', () => {
    // short samples on exact ends: the traced split and the fitted joint are farthest apart
    for (const r of [6, 9, 12, 16]) {
      for (const step of [1, 2, 3]) {
        const end = (x: number, from: number) => Array.from({ length: 41 }, (_, i) => {
          const angle = from + Math.PI * i / 40
          return { x: x + r * Math.cos(angle), y: r * Math.sin(angle) }
        })
        const slot = [...end(40, -Math.PI / 2), ...end(-40, Math.PI / 2)]
        const fitted = tidy(trace(slot, step, 0.05))
        const turns = fitted.map((p, i) => {
          const a = fitted[(i + fitted.length - 1) % fitted.length], b = fitted[(i + 1) % fitted.length]
          return Math.atan2((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x), (p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y))
        })
        expect(Math.min(...turns), `radius ${r}, step ${step}`).toBeGreaterThan(-0.05)
        expect(farthest(slot, fitted), `radius ${r}, step ${step}`).toBeLessThan(0.2)
      }
    }
  })

  it('keeps a narrow slot open', () => {
    const open = [
      { x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 14 }, { x: 20, y: 14 }, { x: 20, y: 16 }, { x: 60, y: 16 }, { x: 60, y: 30 }, { x: 0, y: 30 },
    ]
    const fitted = tidy(trace(open, 3, 0.15))
    expect(fitted).toHaveLength(8)
    expect(farthest(open, fitted)).toBeLessThan(0.5)
  })

  it('needs no more points as the tolerance grows, and never strays far past it', () => {
    const points = trace(circle(30), 2, 0.3)
    const fitter = outlineFitter(points)
    let last = points.length
    for (const tolerance of [0.3, 0.5, 1, 2]) {
      const fitted = fitOutline(fitter, tolerance)
      expect(fitted.length).toBeLessThanOrEqual(last)
      expect(farthest(points, fitted)).toBeLessThanOrEqual(2 * tolerance)
      last = fitted.length
    }
  })

  it('handles an outline of thousands of points and one of three', () => {
    expect(tidy(circle(60, 5000)).length).toBeLessThan(60)
    const triangle = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }]
    expect(tidy(triangle)).toEqual(triangle)
  })

  it('finishes on a long strip too thin to thin out by tolerance', () => {
    const side = (y: number) => Array.from({ length: 200 }, (_, i) => ({ x: i / 2, y: y + (i % 2 ? 0.045 : -0.045) }))
    const strip = [...side(0), ...side(0.01).reverse()]
    const fitter = outlineFitter(strip)

    expect(fitter.vertices.length).toBeLessThanOrEqual(240)
    expect(farthest(strip, fitOutline(fitter, TIDY_MM))).toBeLessThan(1)
  })

  it('keeps the teeth of a finely serrated edge', () => {
    // 150 teeth, 1.2 mm deep: more corners than the fit looks at
    const teeth = Array.from({ length: 300 }, (_, i) => ({ x: i, y: i % 2 ? 1.2 : 0 }))
    const comb = [...teeth, { x: 300, y: 20 }, { x: 0, y: 20 }]
    expect(farthest(comb, tidy(comb))).toBeLessThanOrEqual(2 * TIDY_MM)
  })

  it('leaves an outline alone when its points are nearly all in one place', () => {
    const speck = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 0 }]
    expect(tidy(speck)).toEqual(speck)
  })
})

describe('accuracyForEpsilon', () => {
  it('is the slider position with that tolerance', () => {
    expect(simplifyEpsilon(rectangle, accuracyForEpsilon(rectangle, 0.4))).toBeCloseTo(0.4)
    expect(accuracyForEpsilon([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], 0.4)).toBe(0)
  })
})
