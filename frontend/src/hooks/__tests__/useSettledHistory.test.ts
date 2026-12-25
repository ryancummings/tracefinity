// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMemo, useState } from 'react'
import { useSettledHistory } from '../useSettledHistory'

function setup() {
  return renderHook(({ enabled }) => {
    const [n, setN] = useState(0)
    const value = useMemo(() => ({ n }), [n])
    return { n, setN, ...useSettledHistory(value, v => setN(v.n), { enabled }) }
  }, { initialProps: { enabled: true } })
}
const settle = () => act(() => { vi.advanceTimersByTime(500) })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('useSettledHistory', () => {
  it('starts with nothing to undo', () => {
    const { result } = setup()
    settle()
    expect(result.current.canUndo).toBe(false)
  })

  it('can undo an edit made right after loading', () => {
    const { result } = setup()
    act(() => { vi.advanceTimersByTime(0) })
    act(() => result.current.setN(1))
    settle()
    act(() => result.current.undo())
    expect(result.current.n).toBe(0)
  })

  it('treats edits made close together as one step', () => {
    const { result } = setup()
    settle()
    act(() => result.current.setN(1))
    act(() => result.current.setN(2))
    settle()
    act(() => result.current.undo())
    expect(result.current.n).toBe(0)
    expect(result.current.canUndo).toBe(false)
    act(() => result.current.redo())
    expect(result.current.n).toBe(2)
  })

  it('undoes an edit that has not settled yet', () => {
    const { result } = setup()
    settle()
    act(() => result.current.setN(1))
    settle()
    act(() => result.current.setN(2))
    act(() => result.current.undo())
    expect(result.current.n).toBe(1)
    settle()
    act(() => result.current.undo())
    expect(result.current.n).toBe(0)
  })

  it('drops redo after a new edit', () => {
    const { result } = setup()
    settle()
    act(() => result.current.setN(1))
    settle()
    act(() => result.current.undo())
    act(() => result.current.setN(5))
    settle()
    expect(result.current.canRedo).toBe(false)
  })

  it('takes no step while disabled, such as during a drag', () => {
    const { result, rerender } = setup()
    settle()
    rerender({ enabled: false })
    act(() => result.current.setN(1))
    settle()
    act(() => result.current.setN(2))
    rerender({ enabled: true })
    settle()
    act(() => result.current.undo())
    expect(result.current.n).toBe(0)
  })
})
