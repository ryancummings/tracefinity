'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'

const COLLAPSE_KEY = 'tracefinity.binInspector.collapsed'

function loadCollapsed(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1'
  } catch {
    return false
  }
}

interface Props {
  label: string
  title: React.ReactNode
  // for a pane opened from a button: it closes instead of collapsing
  onClose?: () => void
  children: React.ReactNode
}

/**
 * Floating settings pane on the right of the bin editor. Collapsing it
 * leaves a small tab with the title, and the choice is remembered across
 * selections and visits so it stays out of the way while arranging.
 */
export function BinInspectorPanel({ label, title, onClose, children }: Props) {
  const [collapsed, setCollapsed] = useState(loadCollapsed)

  const toggle = (next: boolean) => {
    setCollapsed(next)
    try {
      window.localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0')
    } catch {
      // storage can be unavailable; the pane still toggles for this visit
    }
  }

  if (collapsed && !onClose) {
    return (
      <aside aria-label={label} className="absolute right-3 top-16 z-30 max-w-60 rounded-xl max-lg:bottom-14 max-lg:top-auto border border-border bg-surface shadow-pop text-text-primary">
        <button
          type="button"
          onClick={() => toggle(false)}
          aria-expanded={false}
          title="Show settings"
          className="flex w-full items-center gap-1.5 px-3 py-2 text-xs font-semibold coarse:min-h-11"
        >
          <ChevronLeft className="w-3.5 h-3.5 flex-shrink-0 text-text-muted" />
          <span className="truncate">{title}</span>
        </button>
      </aside>
    )
  }

  return (
    <aside aria-label={label} className="absolute right-3 top-16 z-30 w-60 max-h-[calc(100%-7.5rem)] max-lg:inset-x-3 max-lg:bottom-3 max-lg:top-auto max-lg:max-h-[50%] max-lg:w-auto overflow-y-auto rounded-xl border border-border bg-surface p-3 shadow-pop text-text-primary">
      <div className="flex items-start justify-between gap-2 mb-1">
        <h3 className="text-sm font-semibold min-w-0 break-words">{title}</h3>
        <button
          type="button"
          onClick={onClose ?? (() => toggle(true))}
          aria-expanded={onClose ? undefined : true}
          aria-label={onClose ? 'Close' : 'Collapse settings'}
          title={onClose ? 'Close' : 'Collapse settings'}
          className="touch-target -mr-2 -mt-2 inline-flex items-center justify-center rounded p-2 text-text-muted hover:text-text-primary hover:bg-elevated flex-shrink-0"
        >
          {onClose ? <X className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
      </div>
      {children}
    </aside>
  )
}
