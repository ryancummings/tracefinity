'use client'

import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'

interface Props {
  title: string
  children: ReactNode
  // buttons that stay in reach while the rest scrolls
  footer?: ReactNode
  wide?: boolean
  onClose: () => void
}

/** A dialog that fills a phone's screen and floats on larger ones. */
export function Dialog({ title, children, footer, wide, onClose }: Props) {
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const opener = document.activeElement
    panelRef.current?.focus()
    return () => { if (opener instanceof HTMLElement) opener.focus() }
  }, [])

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
      if (e.key !== 'Tab' || !panelRef.current) return
      const stops = [...panelRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]):not([type=file]), select:not([disabled]), a[href], [tabindex="0"]'
      )]
      const [first, last] = [stops[0], stops[stops.length - 1]]
      const from = document.activeElement
      if (e.shiftKey ? from === first || from === panelRef.current : from === last) {
        e.preventDefault()
        ;(e.shiftKey ? last : first)?.focus()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 !m-0 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`panel relative flex h-full w-full flex-col shadow-pop outline-none max-sm:rounded-none max-sm:border-0 sm:mx-4 sm:h-auto sm:max-h-[90dvh] sm:rounded-xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-md'}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-border py-2 pl-4 pr-2">
          <h2 className="truncate text-lg font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="btn-icon"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border p-3">{footer}</div>}
      </div>
    </div>
  )
}
