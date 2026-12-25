// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTouchDrag } from './useTouchDrag'

function Canvas({ enabled = true }: { enabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useTouchDrag(ref, enabled)
  return <div ref={ref}><span data-testid="handle" /></div>
}

function touch(type: string, points: [number, number][], changed = points) {
  const target = screen.getByTestId('handle')
  const toTouch = ([clientX, clientY]: [number, number]) => ({ clientX, clientY, target })
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(event, { touches: points.map(toTouch), changedTouches: changed.map(toTouch) })
  target.dispatchEvent(event)
  return event
}

describe('useTouchDrag', () => {
  let seen: [string, number, number][]
  const record = vi.fn((e: MouseEvent) => { seen.push([e.type, e.clientX, e.clientY]) })
  const types = ['mousedown', 'mousemove', 'mouseup'] as const

  beforeEach(() => {
    seen = []
    types.forEach(type => window.addEventListener(type, record))
  })
  afterEach(() => {
    types.forEach(type => window.removeEventListener(type, record))
    cleanup()
  })

  it('replays a one-finger drag as a mouse drag from where the finger landed', () => {
    render(<Canvas />)
    touch('touchstart', [[10, 10]])
    const move = touch('touchmove', [[30, 15]])
    touch('touchend', [], [[30, 15]])

    expect(seen).toEqual([['mousedown', 10, 10], ['mousemove', 30, 15], ['mouseup', 30, 15]])
    expect(move.defaultPrevented).toBe(true)
  })

  it('leaves a tap to the browser', () => {
    render(<Canvas />)
    touch('touchstart', [[10, 10]])
    const move = touch('touchmove', [[12, 10]])
    touch('touchend', [], [[12, 10]])

    expect(seen).toEqual([])
    expect(move.defaultPrevented).toBe(false)
  })

  it('ends the drag when a second finger lands', () => {
    render(<Canvas />)
    touch('touchstart', [[10, 10]])
    touch('touchmove', [[30, 10]])
    touch('touchstart', [[30, 10], [80, 80]])
    touch('touchmove', [[50, 10], [90, 90]])

    expect(seen.map(([type]) => type)).toEqual(['mousedown', 'mousemove', 'mouseup'])
  })

  it('does nothing while turned off', () => {
    render(<Canvas enabled={false} />)
    touch('touchstart', [[10, 10]])
    touch('touchmove', [[30, 10]])
    expect(seen).toEqual([])
  })
})
