'use client'

import { useEffect, useState } from 'react'

interface Props {
  title?: string
  description?: string
  placeholder?: string
  onConfirm: (name: string) => void
  onCancel: () => void
}

export function NameModal({ open, ...props }: Props & { open: boolean }) {
  // mounted afresh each time, so the name starts empty
  return open ? <NameDialog {...props} /> : null
}

function NameDialog({ title = 'New bin', description = 'Give your bin a name.', placeholder = 'e.g. Screwdrivers tray', onConfirm, onCancel }: Props) {
  const [value, setValue] = useState('')

  useEffect(() => {
    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [onCancel])

  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60" onClick={onCancel} />
      <div className="relative panel rounded-xl shadow-pop max-w-sm w-full mx-4 p-6">
        <h3 className="text-lg font-semibold">{title}</h3>
        <label className="mt-1 block text-sm text-text-secondary">
          {description}
          <input
            autoFocus
            type="text"
            value={value}
            onChange={e => setValue(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') onConfirm(value.trim() || 'Untitled') }}
            placeholder={placeholder}
            className="field mt-3 h-11 w-full px-3 text-sm"
          />
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} className="btn-secondary h-10 px-4 text-sm">Cancel</button>
          <button onClick={() => onConfirm(value.trim() || 'Untitled')} className="btn-primary h-10 px-4 text-sm">Create</button>
        </div>
      </div>
    </div>
  )
}
