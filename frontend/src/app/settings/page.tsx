'use client'

import { useEffect, useState } from 'react'
import { Check, Loader2, TriangleAlert } from 'lucide-react'
import type { CutoutShape, PaperSize } from '@/types'
import { BinConfigurator } from '@/components/BinConfigurator'
import { NumericInput } from '@/components/NumericInput'
import { ConfirmModal } from '@/components/ConfirmModal'
import { useSettings, useSettingsSyncStatus } from '@/hooks/useSettings'
import { getAppVersion } from '@/lib/api'
import { FACTORY_BIN_CONFIG, getDefaultBinConfig, resetDefaultBinConfig, saveDefaultBinConfig } from '@/lib/binDefaults'
import { Switch } from '@/components/Switch'
import { FingerRoomChoice } from '@/components/GripFields'
import { POCKET_SHAPES } from '@/lib/cutouts'
import { FINGER_ROOM, fingerRoomOf, type FingerRoom } from '@/lib/grips'
import { changedBinSettings } from '@/lib/binSettings'
import { flushSettings } from '@/lib/settingsSync'
import { DEFAULT_TEXT_SIZE, FACTORY_CUTOUT_DEFAULTS, PAPER_SIZE_OPTIONS, getDefaultPaperSize, saveSettings, type CutoutDefaults } from '@/lib/settings'

const SECTIONS = [
  { id: 'bins', label: 'Bins' },
  { id: 'photos', label: 'Photos' },
  { id: 'cutouts', label: 'Cutouts and labels' },
]

function SyncNote() {
  const status = useSettingsSyncStatus()
  if (status === 'off') return null
  if (status === 'error') {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-sm font-semibold text-danger">
        <TriangleAlert className="h-4 w-4" />
        Saved in this browser only. The server could not be reached.
        <button onClick={() => { void flushSettings() }} className="btn-secondary h-8 px-3 text-xs">Try again</button>
      </p>
    )
  }
  return (
    <p role="status" className="flex items-center gap-1.5 text-xs text-text-secondary">
      {status === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5 text-success" />}
      {status === 'saving' ? 'Saving...' : 'Saved for all your devices'}
    </p>
  )
}

export default function SettingsPage() {
  const saved = useSettings()
  const [config, setConfig] = useState(() => getDefaultBinConfig())
  const [confirmReset, setConfirmReset] = useState(false)
  const [version, setVersion] = useState<string | null>(null)
  const paperSizeChosen = saved.paperSize !== undefined
  const paperSize = getDefaultPaperSize()
  const textSize = saved.textSize ?? DEFAULT_TEXT_SIZE
  const cutouts = Object.fromEntries((Object.keys(FACTORY_CUTOUT_DEFAULTS) as CutoutShape[]).map(key => [key, {
    ...FACTORY_CUTOUT_DEFAULTS[key], ...saved.cutoutDefaults?.[key],
  }])) as CutoutDefaults
  const changedCount = changedBinSettings(config, FACTORY_BIN_CONFIG).length

  // another device may have saved while this page was open
  const [prevDefaults, setPrevDefaults] = useState(saved.binDefaults)
  if (saved.binDefaults !== prevDefaults) {
    setPrevDefaults(saved.binDefaults)
    setConfig(getDefaultBinConfig())
  }

  useEffect(() => { getAppVersion().then(setVersion, () => {}) }, [])

  const choosePaperSize = (size: PaperSize) => saveSettings({ paperSize: size })

  const updateCutout = (shape: CutoutShape, key: 'radius' | 'width' | 'height', value: number) => {
    saveSettings({ cutoutDefaults: { ...cutouts, [shape]: { ...cutouts[shape], [key]: value } } })
  }

  const chooseFingerRoom = (room: FingerRoom) => {
    const { width, height } = FINGER_ROOM[room]
    saveSettings({ cutoutDefaults: { ...cutouts, pinch: { ...cutouts.pinch, width, height }, lift: { ...cutouts.lift, width, height } } })
  }

  return (
    <div className="mx-auto max-w-2xl space-y-10 py-4">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="mb-3 mt-1 text-sm text-text-secondary">These are starting values for new work. Bins and tools you already made keep theirs.</p>
        <SyncNote />
        <nav aria-label="Settings sections" className="mt-4 flex flex-wrap gap-1.5">
          {SECTIONS.map(({ id, label }) => <a key={id} href={`#${id}`} className="chip">{label}</a>)}
        </nav>
      </div>
      <section id="bins" className="scroll-mt-20 border-t border-border pt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">New bins</h2>
            <p className="text-xs text-text-secondary">
              {changedCount === 0 ? 'Using the built-in values.' : `${changedCount} changed from the built-in values.`} A project can set its own on top of these.
            </p>
          </div>
          {changedCount > 0 && <button className="btn-secondary h-9 flex-shrink-0 px-3 text-xs" onClick={() => setConfirmReset(true)}>Reset bin defaults</button>}
        </div>
        <div className="max-w-md">
          <BinConfigurator
            config={config}
            onChange={next => { setConfig(next); saveDefaultBinConfig(next) }}
            base={FACTORY_BIN_CONFIG}
            baseLabel="Built-in"
            forDefaults
          />
        </div>
      </section>
      <section id="photos" className="border-t border-border pt-6 scroll-mt-20">
        <h2 className="text-lg font-semibold mb-1">Photos</h2>
        <p className="text-xs text-text-secondary mb-4">The paper size a new photo starts with. You can still change it for each photo.</p>
        <fieldset>
          <legend className="sr-only">Default paper size</legend>
          <div className="grid w-full max-w-md grid-cols-4 gap-0.5 rounded-lg bg-inset p-0.5">
            {PAPER_SIZE_OPTIONS.map(option => (
              <label key={option.value} className="relative">
                {/* native radios give arrow-key movement and a single tab stop */}
                <input
                  type="radio"
                  name="default-paper-size"
                  value={option.value}
                  checked={paperSize === option.value}
                  onChange={() => choosePaperSize(option.value)}
                  // a click on the already-selected size fires no change, but still means "keep this"
                  onClick={() => choosePaperSize(option.value)}
                  className="peer sr-only"
                />
                <span className="flex h-9 items-center justify-center rounded px-2 text-xs coarse:h-11 font-medium whitespace-nowrap cursor-pointer text-text-secondary hover:text-text-primary peer-checked:bg-surface peer-checked:text-text-primary peer-checked:ring-1 peer-checked:ring-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  {option.label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {!paperSizeChosen && (
          <p className="text-xs text-text-secondary mt-2">Following your browser&apos;s region until you choose a size.</p>
        )}
      </section>
      <section id="cutouts" className="border-t border-border pt-6 scroll-mt-20">
        <h2 className="text-lg font-semibold mb-1">Cutouts and labels</h2>
        <p className="text-xs text-text-secondary mb-5">Sizes are in millimetres.</p>
        <div className="divide-y divide-border">
          <div role="group" aria-label="Finger grips" className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
            <div>
              <h3 className="text-sm font-medium">Finger room for new grips</h3>
              <p className="text-xs text-text-secondary">Snug saves space. Gloves suits thick fingers too.</p>
            </div>
            <div className="w-56"><FingerRoomChoice value={fingerRoomOf(cutouts.pinch)} onChange={chooseFingerRoom} /></div>
          </div>
          <div className="flex min-h-14 items-center justify-between gap-4 py-2">
            <div>
              <h3 className="text-sm font-medium">Add grips to new bins</h3>
              <p className="text-xs text-text-secondary">For tools with no grip or cutout of their own, where one fits without a bigger bin.</p>
            </div>
            <Switch label="Add grips to new bins" checked={saved.autoGrips ?? true} onChange={autoGrips => saveSettings({ autoGrips })} />
          </div>
          {POCKET_SHAPES.map(({ shape: key, label }) => (
            <div key={key} role="group" aria-label={label} className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
              <h3 className="text-sm font-medium">{label}</h3>
              <div className="flex flex-wrap gap-4">
                {cutouts[key].width === undefined && (
                  <label className="text-xs text-text-secondary flex items-center gap-2">{key === 'square' ? 'Side' : 'Diameter'}
                    <NumericInput value={cutouts[key].radius * 2} min={1} max={200} step={0.5} onChange={v => updateCutout(key, 'radius', v / 2)} className="field h-9 w-20 px-2 text-right text-text-primary" /> mm
                  </label>
                )}
                {(['width', 'height'] as const).map(dim => cutouts[key][dim] !== undefined && (
                  <label key={dim} className="text-xs text-text-secondary flex items-center gap-2">{dim === 'width' ? 'Width' : 'Height'}
                    <NumericInput value={cutouts[key][dim] ?? 1} min={1} max={200} step={0.5} onChange={v => updateCutout(key, dim, v)} className="field h-9 w-20 px-2 text-right text-text-primary" /> mm
                  </label>
                ))}
              </div>
            </div>
          ))}
          <div role="group" aria-label="Text labels" className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
            <h3 className="text-sm font-medium">Text labels</h3>
            <label className="text-xs text-text-secondary flex items-center gap-2">Default text size
              <NumericInput value={textSize} min={1} max={30} step={0.5} onChange={v => { saveSettings({ textSize: v }) }} className="field h-9 w-20 px-2 text-right text-text-primary" /> mm
            </label>
          </div>
        </div>
      </section>
      {version && <p className="border-t border-border pt-4 text-xs text-text-muted">Version {version}</p>}
      <ConfirmModal
        open={confirmReset}
        title="Reset bin defaults?"
        message="New bins go back to the built-in values. Your bins and projects do not change."
        confirmText="Reset"
        variant="danger"
        onConfirm={() => { setConfig(resetDefaultBinConfig()); setConfirmReset(false) }}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  )
}
