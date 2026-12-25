'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, Check, Loader2, TriangleAlert } from 'lucide-react'

interface Props {
  href: string
  label: string
  pending: boolean
  saving: boolean
  saved: boolean
  error: Error | null
  // usually the breadcrumb
  children?: ReactNode
}

export function EditorNavigation({ href, label, pending, saving, saved, error, children }: Props) {
  const status = error && !pending && !saving
    ? 'Not saved'
    : pending || saving
      ? 'Saving...'
      : saved
        ? 'Saved'
        : null

  const failed = status === 'Not saved'

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <Link href={href} title={label} aria-label={label} className="btn-icon touch-target">
        <ArrowLeft className="h-4 w-4" />
      </Link>
      {children}
      {status && (
        <span
          role="status"
          aria-live="polite"
          className={`ml-2 inline-flex flex-shrink-0 items-center gap-1 text-2xs ${failed ? 'font-semibold text-danger' : 'text-text-muted'}`}
        >
          {failed ? <TriangleAlert className="h-3.5 w-3.5" />
            : pending || saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
              : <Check className="h-3.5 w-3.5 text-success" />}
          {/* a saved tick is enough on a phone, where the name needs the room */}
          <span className={status === 'Saved' ? 'max-sm:sr-only' : ''}>{status}</span>
        </span>
      )}
    </div>
  )
}
