// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useHistory } from '../useHistory'

describe('useHistory', () => {
  it('records the first edit made after an undo', () => {
    const onChange = vi.fn()
    const { result } = renderHook(() => useHistory<string>('a', onChange))

    act(() => result.current.set('b'))
    act(() => result.current.set('c'))
    act(() => result.current.undo())
    expect(onChange).toHaveBeenLastCalledWith('b')

    // a new edit after undo must be undoable on its own
    act(() => result.current.set('d'))
    act(() => result.current.undo())
    expect(onChange).toHaveBeenLastCalledWith('b')
    expect(result.current.canRedo).toBe(true)
  })

  it('redoes with Ctrl+Shift+Z, which browsers report as a capital Z', () => {
    const onChange = vi.fn()
    const { result } = renderHook(() => useHistory<string>('a', onChange))
    act(() => result.current.set('b'))

    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })) })
    expect(onChange).toHaveBeenLastCalledWith('a')
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', ctrlKey: true, shiftKey: true })) })
    expect(onChange).toHaveBeenLastCalledWith('b')
  })

  it('records the first edit made after a redo', () => {
    const onChange = vi.fn()
    const { result } = renderHook(() => useHistory<string>('a', onChange))

    act(() => result.current.set('b'))
    act(() => result.current.undo())
    act(() => result.current.redo())
    act(() => result.current.set('c'))
    act(() => result.current.undo())
    expect(onChange).toHaveBeenLastCalledWith('b')
  })

  it('records a new edit after undo and discards the replaced redo branch', () => {
    const onChange = vi.fn()
    const { result } = renderHook(() => useHistory<string>('original', onChange))
    act(() => result.current.set('corrected'))
    act(() => result.current.set('simplified'))
    act(() => result.current.undo())
    expect(onChange).toHaveBeenLastCalledWith('corrected')
    act(() => result.current.set('different correction'))
    expect(result.current.canRedo).toBe(false)
    act(() => result.current.undo())
    expect(onChange).toHaveBeenLastCalledWith('corrected')
    act(() => result.current.redo())
    expect(onChange).toHaveBeenLastCalledWith('different correction')
  })
})
