export interface LabelBox {
  // centre of the label
  x: number
  y: number
  width: number
  height: number
}

const GAP = 3

function overlaps(a: LabelBox, b: LabelBox) {
  return Math.abs(a.x - b.x) * 2 < a.width + b.width + GAP && Math.abs(a.y - b.y) * 2 < a.height + b.height + GAP
}

/**
 * Moves labels up or down until none covers another, and keeps them inside
 * the `width` by `height` canvas. Earlier labels hold their place. A label with no free spot stays
 * where it was.
 */
export function spreadLabels(labels: LabelBox[], width: number, height: number): LabelBox[] {
  const placed: LabelBox[] = []
  for (const { x, ...rest } of labels) {
    const label = { ...rest, x: Math.max(rest.width / 2, Math.min(x, width - rest.width / 2)) }
    const step = (label.height + GAP) / 2
    const tries = Math.ceil(height / step)
    let spot = label
    for (let i = 0; i <= tries * 2; i++) {
      const offset = Math.ceil(i / 2) * step * (i % 2 === 0 ? -1 : 1)
      const candidate = { ...label, y: label.y + offset }
      const inside = i === 0 || (candidate.y >= label.height / 2 && candidate.y <= height - label.height / 2)
      if (inside && !placed.some(other => overlaps(other, candidate))) {
        spot = candidate
        break
      }
    }
    placed.push(spot)
  }
  return placed
}
