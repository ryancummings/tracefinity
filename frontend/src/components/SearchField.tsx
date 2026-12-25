'use client'

import { Search } from 'lucide-react'

export function SearchField({ label, value, onChange, className = 'min-w-0 flex-1 sm:w-52 sm:flex-none' }: {
  label: string
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') onChange('') }}
        className="field h-9 w-full pl-8 pr-2 text-xs"
      />
    </div>
  )
}
