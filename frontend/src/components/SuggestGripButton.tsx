'use client'

import { useState } from 'react'

interface Props {
  label: string
  // shown when there is nothing to suggest
  none: string
  // false when there is nothing to suggest
  onSuggest: () => boolean
  className?: string
}

/** Puts a grip on the next best spot, or says why it can't. */
export function SuggestGripButton({ label, none, onSuggest, className = '' }: Props) {
  const [failed, setFailed] = useState(false)
  return (
    <>
      <button onClick={() => setFailed(!onSuggest())} className={`min-h-8 cursor-pointer text-left text-xs font-medium text-accent hover:underline coarse:min-h-11 ${className}`}>{label}</button>
      {failed && <p role="status" className="text-2xs text-text-secondary">{none}</p>}
    </>
  )
}
