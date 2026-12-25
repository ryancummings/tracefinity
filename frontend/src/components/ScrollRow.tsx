'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/** A toolbar row that fades at the side where more controls are out of view. */
export function ScrollRow({ className = '', children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ left: false, right: false })

  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft > 2
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    setMore(prev => prev.left === left && prev.right === right ? prev : { left, right })
  }, [])

  // after every render too: the row's own controls come and go
  useEffect(() => {
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  })

  // laid over the row rather than masking it, which would also hide its menus
  const fade = 'pointer-events-none absolute inset-y-0 z-10 w-10'
  return (
    <div className="relative">
      <div ref={ref} onScroll={measure} className={`no-scrollbar overflow-x-auto ${className}`}>
        {children}
      </div>
      {more.left && <span aria-hidden className={`${fade} left-0 bg-gradient-to-r from-surface to-transparent`} />}
      {more.right && <span aria-hidden className={`${fade} right-0 bg-gradient-to-l from-surface to-transparent`} />}
    </div>
  )
}
