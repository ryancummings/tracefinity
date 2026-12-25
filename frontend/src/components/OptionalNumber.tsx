'use client'

import { useState } from 'react'

interface Props {
  label: string
  value: number | null
  placeholder: string
  min: number
  max: number
  onCommit: (value: number | null) => void
}

/** A number field that may be empty. Commits on Enter or blur. */
export function OptionalNumber({ label, value, placeholder, min, max, onCommit }: Props) {
  // text being typed; null shows the stored value
  const [draft, setDraft] = useState<string | null>(null)
  const stored = value === null ? '' : String(value)

  function commit() {
    if (draft === null) return
    setDraft(null)
    const text = draft.trim()
    const parsed = text === '' ? null : Number(text)
    if (parsed !== null && !Number.isFinite(parsed)) return
    // zero is how people say "flat"
    const next = parsed === null || parsed <= 0 ? null : Math.min(max, Math.max(min, parsed))
    if (next !== value) onCommit(next)
  }

  return (
    <input
      type="number"
      inputMode="decimal"
      step="any"
      min={0}
      max={max}
      aria-label={label}
      value={draft ?? stored}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setDraft(null)
      }}
      className="field h-8 w-16 px-2 text-right text-xs coarse:h-11 coarse:w-20"
    />
  )
}
