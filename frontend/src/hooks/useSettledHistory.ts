import { useCallback, useEffect, useMemo, useState } from 'react'
import { MAX_HISTORY } from '@/lib/constants'

interface Step<T> { key: string; value: T }
interface History<T> { past: Step<T>[]; present: Step<T> | null; future: Step<T>[] }

/**
 * Undo for a document held in several pieces of state. A step is taken once
 * edits pause, so one drag or slider move is one step. Memoise `value`: it is
 * compared as text whenever it changes.
 */
export function useSettledHistory<T>(value: T, restore: (value: T) => void, { enabled, delay = 400 }: { enabled: boolean; delay?: number }) {
  const now = useMemo<Step<T>>(() => ({ key: JSON.stringify(value), value }), [value])
  const [{ past, present, future }, setHistory] = useState<History<T>>({ past: [], present: null, future: [] })
  const unsettled = present !== null && present.key !== now.key

  useEffect(() => {
    if (!enabled || present?.key === now.key) return
    const timer = setTimeout(() => {
      setHistory(h => h.present
        ? { past: [...h.past, h.present].slice(-MAX_HISTORY), present: now, future: [] }
        : { ...h, present: now })
      // the loaded state is recorded at once, or a quick first edit could not be undone
    }, present ? delay : 0)
    return () => clearTimeout(timer)
  }, [enabled, now, present, delay])

  const undo = useCallback(() => {
    if (!enabled || !present) return
    // an edit that has not settled yet is the newest step
    const target = unsettled ? present : past.at(-1)
    if (!target) return
    setHistory({ past: unsettled ? past : past.slice(0, -1), present: target, future: [now, ...(unsettled ? [] : future)] })
    restore(target.value)
  }, [enabled, present, unsettled, past, future, now, restore])

  const redo = useCallback(() => {
    const [target, ...rest] = future
    if (!enabled || !present || unsettled || !target) return
    setHistory({ past: [...past, present], present: target, future: rest })
    restore(target.value)
  }, [enabled, present, unsettled, past, future, restore])

  return { canUndo: past.length > 0 || unsettled, canRedo: future.length > 0 && !unsettled, undo, redo }
}
