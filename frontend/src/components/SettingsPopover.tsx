'use client'

import { useState, useEffect, useRef } from 'react'
import { Settings } from 'lucide-react'
import Link from 'next/link'
import { getAppVersion } from '@/lib/api'
import { BED_SIZE_MAX_MM, BED_SIZE_MIN_MM, getSettings, saveSettings } from '@/lib/settings'
import { IconButton } from '@/components/IconButton'
import { NumericInput } from '@/components/NumericInput'
import { sliderFill } from '@/lib/utils'

export function SettingsPopover() {
  const [open, setOpen] = useState(false)
  const [bedSize, setBedSize] = useState(256)
  const [version, setVersion] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setBedSize(getSettings().bedSize)
  }, [])

  useEffect(() => {
    if (!open || version !== null) return
    getAppVersion().then(setVersion).catch(() => {})
  }, [open, version])

  useEffect(() => {
    if (!open) return
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  function handleBedSizeChange(v: number) {
    setBedSize(v)
    saveSettings({ bedSize: v })
  }

  return (
    <div ref={ref} className="relative">
      <IconButton onClick={() => { if (!open) setBedSize(getSettings().bedSize); setOpen(!open) }} title="Settings">
        <Settings className="h-5 w-5" />
      </IconButton>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 w-64 panel rounded-xl text-text-primary shadow-pop z-50 p-4">
          <h3 className="text-sm font-semibold text-text-primary mb-3">Settings</h3>
          <Link href="/settings" onClick={() => setOpen(false)} className="block text-sm text-accent mb-4">Open all settings →</Link>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-text-primary">Default Bed Size</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={BED_SIZE_MIN_MM}
                max={BED_SIZE_MAX_MM}
                step={1}
                value={bedSize}
                onChange={(e) => handleBedSizeChange(parseInt(e.target.value))}
                className="flex-1 min-w-0"
                style={sliderFill(bedSize, BED_SIZE_MIN_MM, BED_SIZE_MAX_MM)}
              />
              <div className="flex items-center gap-1">
                <NumericInput
                  min={BED_SIZE_MIN_MM}
                  max={BED_SIZE_MAX_MM}
                  step={1}
                  value={bedSize}
                  onChange={handleBedSizeChange}
                  className="w-14 h-7 bg-elevated text-right text-xs font-semibold text-text-primary rounded pr-2 focus:outline-none"
                />
                <span className="text-2xs text-text-muted w-5">mm</span>
              </div>
            </div>
            <p className="text-2xs text-text-muted leading-tight mt-1">
              Bins wider than this are automatically split into printable pieces.
            </p>
          </div>

          {version && (
            <p className="text-2xs text-text-muted mt-4 pt-3 border-t border-border">
              Version {version}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
