import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react'

export function useDebouncedSave(
  saveFn: () => Promise<void> | void,
  deps: unknown[],
  delay: number = 150,
  options?: { skipInitial?: boolean; enabled?: boolean }
): {
  pending: boolean
  saving: boolean
  saved: boolean
  saveCount: number
  error: Error | null
  flush: (options?: { force?: boolean }) => Promise<void>
} {
  const [pending, setPending] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveCount, setSaveCount] = useState(0)
  const [error, setError] = useState<Error | null>(null)
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const pendingSaveRef = useRef<(() => Promise<void> | void) | null>(null)
  const inFlightRef = useRef<Promise<void> | null>(null)
  // with skipInitial, the first enabled run is the loaded state, not an edit
  const initialSkippedRef = useRef(!options?.skipInitial)
  const saveFnRef = useRef(saveFn)
  // updated in the commit, before effects or timers can read it
  useLayoutEffect(() => {
    saveFnRef.current = saveFn
  })

  // Saves run one at a time; edits made meanwhile coalesce into the next one.
  // Rejects when a save fails, and does nothing when idle unless forced.
  const flush = useCallback(async (options?: { force?: boolean }) => {
    if (options?.force) pendingSaveRef.current = saveFnRef.current
    if (!pendingSaveRef.current && !inFlightRef.current) return
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current)
      saveTimeoutRef.current = null
    }
    setSaving(true)
    setSaved(false)

    try {
      while (pendingSaveRef.current || inFlightRef.current) {
        if (inFlightRef.current) {
          await inFlightRef.current
          continue
        }
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current)
          saveTimeoutRef.current = null
        }
        const save = pendingSaveRef.current!
        pendingSaveRef.current = null
        setPending(false)
        const request = Promise.resolve().then(save)
        inFlightRef.current = request
        try {
          await request
          setSaveCount(c => c + 1)
          setError(null)
        } catch (err) {
          // keep a newer edit if one arrived; otherwise retry this one next time
          pendingSaveRef.current ??= save
          throw err
        } finally {
          if (inFlightRef.current === request) inFlightRef.current = null
        }
      }
      // only once nothing newer is waiting: an older request finishing is not "saved"
      setSaved(true)
    } catch (err) {
      // a failed request must never be reported as saved
      const failure = err instanceof Error ? err : new Error('save failed')
      setError(failure)
      throw failure
    } finally {
      if (!inFlightRef.current) setSaving(false)
    }
  }, [])

  useEffect(() => {
    if (options?.enabled === false) return
    if (!initialSkippedRef.current) {
      initialSkippedRef.current = true
      setSaved(true)
      return
    }
    pendingSaveRef.current = saveFnRef.current
    setSaved(false)
    setPending(true)
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = null
      void flush().catch(() => {})
    }, delay)
    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, options?.enabled])

  // In-app navigation unmounts the editor without firing beforeunload.
  useEffect(() => {
    const onUnload = () => {
      if (pendingSaveRef.current) void flush().catch(() => {})
    }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      if (pendingSaveRef.current) void flush().catch(() => {})
    }
  }, [flush])

  return { pending, saving, saved, saveCount, error, flush }
}
