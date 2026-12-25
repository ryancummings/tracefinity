import type { ReactNode } from 'react'

/** Stays in view at the bottom of a long list while something in it is selected. */
export function SelectionBar({ count, clearLabel = 'Clear', onClear, children }: { count: number; clearLabel?: string; onClear: () => void; children: ReactNode }) {
  return (
    <div className="sticky bottom-3 z-20 mt-3 flex items-center gap-2 rounded-lg border border-border-subtle bg-surface p-2 pl-4 shadow-pop">
      <span role="status" className="text-sm tabular-nums">{count} selected</span>
      <button onClick={onClear} className="btn-secondary ml-auto h-10 px-3 text-sm">{clearLabel}</button>
      {children}
    </div>
  )
}
