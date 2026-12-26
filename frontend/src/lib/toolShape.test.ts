import { describe, expect, it } from 'vitest'
import type { ProfilePoint, SidePhotoResult } from '@/types'
import { addPlace, flipEnds, framePoint, moveEdge, moveEnd, photoFrame, plainFrame, profileHeight, stretchTo } from './toolShape'

const points: ProfilePoint[] = [
  { at: 0, bottom: 0, top: 10 },
  { at: 0.25, bottom: 4, top: 12 },
  { at: 1, bottom: 0, top: 20 },
]

const photo: SidePhotoResult = {
  profile: { points },
  height_mm: 20,
  image_width: 1000,
  image_height: 600,
  photo_transform: [4, 0, 0, -4, 100, 400],
  length_mm: 200,
  warnings: [],
  photo: 'data:image/jpeg;base64,',
}

describe('side profile over a photo', () => {
  it('keeps the drawing where it is when the ends are swapped', () => {
    const frame = photoFrame(photo)
    const flipped = flipEnds(points, frame)

    expect(flipped.points.map(p => p.at)).toEqual([0, 0.75, 1])
    expect(flipped.points[0].top).toBe(20)
    points.forEach((p, i) => {
      const before = framePoint(frame, p.at, p.top)
      const q = flipped.points[points.length - 1 - i]
      const after = framePoint(flipped.frame, q.at, q.top)
      expect(after.x).toBeCloseTo(before.x)
      expect(after.y).toBeCloseTo(before.y)
    })
  })

  it('keeps the drawing where it is when a measured thickness is entered', () => {
    const frame = photoFrame(photo)
    const stretched = stretchTo(points, frame, 30)

    expect(profileHeight(stretched.points)).toBe(30)
    expect(stretched.points[1].bottom).toBe(6)
    expect(framePoint(stretched.frame, 0.25, 6)).toEqual(framePoint(frame, 0.25, 4))
  })

  it.each(['first', 'last'] as const)('rescales the heights when the %s end was missed', end => {
    const frame = photoFrame(photo)
    // the tool really is 250 of these mm long
    const moved = moveEnd(points, frame, end, end === 'first' ? -50 : 250)

    expect(moved.points[1].top).toBeCloseTo(12 * 0.8)
    const [before, after] = [framePoint(frame, 0.25, 12), framePoint(moved.frame, moved.points[1].at, moved.points[1].top)]
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
    expect(framePoint(moved.frame, end === 'first' ? 0 : 1, 0).x).toBeCloseTo(end === 'first' ? -100 : 1100)
  })

  it('does not move an end past the next point', () => {
    const moved = moveEnd(points, photoFrame(photo), 'last', 10)
    expect(moved.points[1].at).toBeLessThan(1)
    expect(moved.points).toHaveLength(3)
  })

  it('shows the full width of the photo, with room above the tool', () => {
    const [x, y, width, height] = photoFrame(photo).view
    expect([x, width]).toEqual([0, 1000])
    expect(y).toBeLessThan(400 - 20 * 4)
    expect(y + height).toBeLessThanOrEqual(600)
  })
})

describe('editing a profile', () => {
  it('stops an edge at the table and at the other edge', () => {
    expect(moveEdge(points, 1, 'bottom', -3, 300)[1].bottom).toBe(0)
    expect(moveEdge(points, 1, 'bottom', 50, 300)[1].bottom).toBe(12)
    expect(moveEdge(points, 1, 'top', 1, 300)[1].top).toBe(4)
    expect(moveEdge(points, 1, 'top', 900, 300)[1].top).toBe(300)
    expect(points[1]).toEqual({ at: 0.25, bottom: 4, top: 12 })
  })

  it('adds a place on the line between two others', () => {
    expect(addPlace(points, 0)).toMatchObject({ index: 1, points: { length: 4, 1: { at: 0.125, bottom: 2, top: 11 } } })
    // the last place has none after it
    expect(addPlace(points, 2)?.index).toBe(2)
  })

  it('draws a saved profile without a photo', () => {
    const frame = plainFrame(200, 20)
    const top = framePoint(frame, 1, 20)
    expect(top.x).toBeLessThan(frame.width)
    expect(top.y).toBeGreaterThan(0)
  })
})
