'use client'

import { Check } from 'lucide-react'

interface Props {
  steps: string[]
  current: number
  onStepClick?: (index: number) => void
}

export function StepBar({ steps, current, onStepClick }: Props) {
  // four names do not fit across a phone
  const tight = steps.length > 3
  return (
    <div className="flex items-center justify-center gap-0 px-4 py-2 border-b border-border bg-surface">
      {steps.map((label, i) => {
        const completed = i < current
        const active = i === current
        const clickable = onStepClick && i < current

        return (
          <div key={label} className="flex items-center">
            {i > 0 && (
              <div className={`w-6 sm:w-12 h-0.5 mx-2 transition-colors duration-300 ${
                i <= current ? 'bg-accent' : 'bg-border-subtle'
              }`} />
            )}
            <button
              onClick={() => clickable && onStepClick(i)}
              disabled={!clickable}
              className={`flex items-center gap-1.5 transition-all duration-150 ${
                clickable ? 'cursor-pointer hover:opacity-80' : 'cursor-default'
              }`}
            >
              <div className={`
                w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold transition-all duration-300
                ${completed ? 'bg-accent text-on-accent' : active ? 'bg-accent text-on-accent' : 'bg-elevated text-text-muted border border-border-subtle'}
              `}>
                {completed ? <Check className="w-3 h-3" /> : i + 1}
              </div>
              <span className={`text-xs font-medium transition-colors duration-150 ${tight && !active ? 'max-sm:sr-only' : ''} ${
                active ? 'text-text-primary' : completed ? 'text-text-secondary' : 'text-text-muted'
              }`}>
                {label}
              </span>
            </button>
          </div>
        )
      })}
    </div>
  )
}
