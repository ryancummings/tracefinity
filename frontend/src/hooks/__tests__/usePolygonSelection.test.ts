// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { usePolygonSelection } from '../usePolygonSelection'

const polys = (...ids: string[]) => ids.map(id => ({ id }))

function setup(...ids: string[]) {
  return renderHook(({ polygons }) => usePolygonSelection(polygons), { initialProps: { polygons: polys(...ids) } })
}

describe('usePolygonSelection', () => {
  it('starts with every outline chosen', () => {
    expect([...setup('a', 'b').result.current[0]]).toEqual(['a', 'b'])
  })

  it('is empty without outlines', () => {
    expect(setup().result.current[0].size).toBe(0)
  })

  it('keeps an outline left out while others are edited', () => {
    const { result, rerender } = setup('a', 'b', 'c')
    act(() => result.current[1](new Set(['a', 'c'])))
    rerender({ polygons: polys('a', 'b', 'c') })
    expect([...result.current[0]]).toEqual(['a', 'c'])
  })

  it('never counts outlines a re-trace replaced, and chooses the new ones', () => {
    const { result, rerender } = setup('a', 'b')
    act(() => result.current[1](new Set()))
    rerender({ polygons: polys('d', 'e') })
    expect([...result.current[0]]).toEqual(['d', 'e'])
  })

  it('chooses an outline drawn later without bringing back one left out', () => {
    const { result, rerender } = setup('a', 'b')
    act(() => result.current[1](new Set(['a'])))
    rerender({ polygons: polys('a', 'b', 'drawn') })
    expect([...result.current[0]]).toEqual(['a', 'drawn'])
  })

  it('returns the same set while the outlines are unchanged', () => {
    const { result, rerender } = setup('a', 'b')
    const before = result.current[0]
    rerender({ polygons: polys('a', 'b') })
    expect(result.current[0]).toBe(before)
  })
})
