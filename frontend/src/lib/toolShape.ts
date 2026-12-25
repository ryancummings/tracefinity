import type { AffineMatrix, Point, ProfilePoint, SidePhotoResult } from '@/types'
import { applyAffine } from '@/lib/affine'

// closest two heights of a profile may be along the tool
const MIN_GAP = 0.002

/** What a profile's places and heights are drawn over: a side photo, or nothing. */
export interface ProfileFrame {
  width: number
  height: number
  // the part of it to show: x, y, width, height
  view: [number, number, number, number]
  // from mm along the tool and mm above the table to the picture
  transform: AffineMatrix
  lengthMm: number
}

/** A frame for a profile without a photo, one unit per mm. */
export function plainFrame(lengthMm: number, heightMm: number): ProfileFrame {
  const margin = Math.max(4, lengthMm * 0.04)
  const headroom = Math.max(heightMm * 0.35, 4)
  const [width, height] = [lengthMm + 2 * margin, heightMm + headroom + margin]
  return {
    width,
    height,
    view: [0, 0, width, height],
    transform: [1, 0, 0, -1, margin, heightMm + headroom],
    lengthMm,
  }
}

/** The photo's full width, so a missed end is in view, and as much height as the tool needs. */
export function photoFrame(photo: SidePhotoResult): ProfileFrame {
  const frame: ProfileFrame = {
    width: photo.image_width,
    height: photo.image_height,
    view: [0, 0, photo.image_width, photo.image_height],
    transform: photo.photo_transform,
    lengthMm: photo.length_mm,
  }
  const tool = photo.profile.points.flatMap(p => [framePoint(frame, p.at, p.top), framePoint(frame, p.at, p.bottom)])
  const ys = tool.map(p => p.y)
  const room = Math.max((Math.max(...ys) - Math.min(...ys)) * 0.5, frame.width * 0.1)
  const top = Math.max(0, Math.min(...ys) - room)
  const bottom = Math.min(frame.height, Math.max(...ys) + room)
  return { ...frame, view: [0, top, frame.width, bottom - top] }
}

export function framePoint(frame: ProfileFrame, at: number, height: number): Point {
  return applyAffine(frame.transform, { x: at * frame.lengthMm, y: height })
}

export function profileHeight(points: ProfilePoint[]): number {
  return Math.max(...points.map(p => p.top))
}

/** The side of the tool as a closed outline. */
export function profileOutline(points: ProfilePoint[], frame: ProfileFrame): string {
  const corners = [
    ...points.map(p => framePoint(frame, p.at, p.top)),
    ...[...points].reverse().map(p => framePoint(frame, p.at, p.bottom)),
  ]
  return `M ${corners.map(p => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' L ')} Z`
}

export function edgeLine(points: ProfilePoint[], edge: 'top' | 'bottom', frame: ProfileFrame): string {
  return points.map(p => framePoint(frame, p.at, p[edge])).map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')
}

/** Swap which end of the tool is which. The picture stays, so its frame turns too. */
export function flipEnds(points: ProfilePoint[], frame: ProfileFrame): { points: ProfilePoint[]; frame: ProfileFrame } {
  const [a, b, c, d, e, f] = frame.transform
  return {
    points: [...points].reverse().map(p => ({ ...p, at: 1 - p.at })),
    frame: { ...frame, transform: [-a, -b, c, d, e + a * frame.lengthMm, f + b * frame.lengthMm] },
  }
}

/** Stretch the heights to a measured thickness. They stay where they were in the picture. */
export function stretchTo(points: ProfilePoint[], frame: ProfileFrame, heightMm: number): { points: ProfilePoint[]; frame: ProfileFrame } {
  const by = heightMm / profileHeight(points)
  const [a, b, c, d, e, f] = frame.transform
  return {
    points: points.map(p => ({ ...p, bottom: p.bottom * by, top: p.top * by })),
    frame: { ...frame, transform: [a, b, c / by, d / by, e, f] },
  }
}

/**
 * Put one end of the tool somewhere else in the picture, for a photo where an
 * end was missed. The tool's length is known, so this changes the scale of the
 * photo and with it every height. `alongMm` is the new place in the old scale.
 */
export function moveEnd(points: ProfilePoint[], frame: ProfileFrame, end: 'first' | 'last', alongMm: number): { points: ProfilePoint[]; frame: ProfileFrame } {
  const length = frame.lengthMm
  const gap = length * MIN_GAP
  // an end stops at the next point, so no point is lost on the way
  const from = end === 'first' ? Math.min(alongMm, points[1].at * length - gap) : 0
  const to = end === 'last' ? Math.max(alongMm, points[points.length - 2].at * length + gap) : length
  const by = length / (to - from)
  const [a, b, c, d, e, f] = frame.transform
  return {
    points: points.map((p, i) => ({
      at: i === 0 ? 0 : i === points.length - 1 ? 1 : (p.at * length - from) / (to - from),
      bottom: p.bottom * by,
      top: p.top * by,
    })),
    frame: { ...frame, transform: [a / by, b / by, c / by, d / by, e + a * from, f + b * from] },
  }
}

/** Move one edge of a profile at one place, never through the table or the other edge. */
export function moveEdge(points: ProfilePoint[], index: number, edge: 'top' | 'bottom', height: number, maxHeight: number): ProfilePoint[] {
  const point = points[index]
  const value = edge === 'top'
    ? Math.min(maxHeight, Math.max(point.bottom, height))
    : Math.max(0, Math.min(point.top, height))
  return points.map((p, i) => i === index ? { ...p, [edge]: value } : p)
}

/** Add a place halfway to the next one, or to the one before at the far end. */
export function addPlace(points: ProfilePoint[], index: number): { points: ProfilePoint[]; index: number } | null {
  const left = Math.min(index, points.length - 2)
  const [p, q] = [points[left], points[left + 1]]
  if (!q || q.at - p.at < 2 * MIN_GAP) return null
  const middle = { at: (p.at + q.at) / 2, bottom: (p.bottom + q.bottom) / 2, top: (p.top + q.top) / 2 }
  return { points: [...points.slice(0, left + 1), middle, ...points.slice(left + 1)], index: left + 1 }
}

/** The profile without needless digits, as it is saved. */
export function settled(points: ProfilePoint[]): ProfilePoint[] {
  const round = (value: number, digits: number) => Number(value.toFixed(digits))
  return points.map(p => ({ at: round(p.at, 4), bottom: round(p.bottom, 2), top: round(p.top, 2) }))
}
