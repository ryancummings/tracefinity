'use client'

import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export function SectionHeader({ title, count, collapsed, onToggleCollapsed, children }: {
  title: string
  count?: number
  collapsed: boolean
  onToggleCollapsed: () => void
  children?: ReactNode
}) {
  return (
    <div className="mb-3 flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h2 className="text-lg font-semibold">
        <button
          onClick={onToggleCollapsed}
          className="touch-target -ml-1 flex cursor-pointer items-center gap-1.5 rounded pr-2 hover:text-accent"
          aria-expanded={!collapsed}
        >
          <ChevronDown className={`h-5 w-5 text-text-muted transition-transform duration-150 ${collapsed ? '-rotate-90' : ''}`} />
          {title}
          {count !== undefined && <span className="text-sm font-normal tabular-nums text-text-muted">{count}</span>}
        </button>
      </h2>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}
