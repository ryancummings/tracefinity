import type { Point } from '@/types'
import { distanceToOutline, smoothEpsilon } from '@/lib/svg'

export interface Smoothing {
  smoothed: boolean
  level: number
}

export const SMOOTHING_CHOICES = [
  { label: 'Off', smoothed: false, level: null },
  { label: 'Light', smoothed: true, level: 0 },
  { label: 'Medium', smoothed: true, level: 0.5 },
  { label: 'Strong', smoothed: true, level: 1 },
] as const

export type SmoothingLabel = (typeof SMOOTHING_CHOICES)[number]['label']

/** The choice a tool's saved smoothing is closest to. Older tools and the API can hold any level. */
export function smoothingLabel({ smoothed, level }: Smoothing): SmoothingLabel {
  if (!smoothed) return 'Off'
  return level < 0.25 ? 'Light' : level < 0.75 ? 'Medium' : 'Strong'
}

export function describeSmoothing({ smoothed, level }: Smoothing): string {
  return smoothed
    ? `Evens out wobbles up to ${smoothEpsilon(level).toFixed(1)} mm and slightly rounds sharp corners.`
    : 'Follows the trace closely and keeps corners sharp.'
}

/** How far apart, in mm, an outline and the fuller one it was reduced from get, on either side. */
export function outlineShift(full: Point[], kept: Point[]): number {
  const farthest = (points: Point[], outline: Point[]) =>
    points.reduce((most, p) => Math.max(most, distanceToOutline(p, outline)), 0)
  return Math.max(farthest(full, kept), farthest(kept, full))
}
