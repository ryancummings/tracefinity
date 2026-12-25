'use client'

import { useEffect, useState } from 'react'
import type { CutoutShape, PaperSize } from '@/types'
import { BinConfigurator } from '@/components/BinConfigurator'
import { NumericInput } from '@/components/NumericInput'
import { getDefaultBinConfig, resetDefaultBinConfig, saveDefaultBinConfig } from '@/lib/binDefaults'
import { FACTORY_CUTOUT_DEFAULTS, PAPER_SIZE_OPTIONS, getDefaultPaperSize, getSettings, saveSettings, type CutoutDefaults } from '@/lib/settings'

const shapes: { key: CutoutShape; label: string }[] = [
  { key: 'scoop', label: 'Finger scoop' },
  { key: 'circle', label: 'Spherical hole' },
  { key: 'cylinder', label: 'Cylinder' },
  { key: 'square', label: 'Square' },
  { key: 'rectangle', label: 'Rectangle' },
  { key: 'filleted_rectangle', label: 'Filleted rectangle' },
]

export default function SettingsPage() {
  const [config, setConfig] = useState(() => getDefaultBinConfig())
  const [cutouts, setCutouts] = useState<CutoutDefaults>(FACTORY_CUTOUT_DEFAULTS)
  const [textSize, setTextSize] = useState(5)
  const [paperSize, setPaperSize] = useState<PaperSize | null>(null)
  const [paperSizeChosen, setPaperSizeChosen] = useState(false)

  useEffect(() => {
    const saved = getSettings()
    setConfig(getDefaultBinConfig())
    setCutouts(Object.fromEntries(shapes.map(({ key }) => [key, {
      ...FACTORY_CUTOUT_DEFAULTS[key], ...saved.cutoutDefaults?.[key],
    }])) as CutoutDefaults)
    setTextSize(saved.textSize ?? 5)
    setPaperSize(getDefaultPaperSize())
    setPaperSizeChosen(saved.paperSize !== undefined)
  }, [])

  const choosePaperSize = (size: PaperSize) => {
    setPaperSize(size)
    setPaperSizeChosen(true)
    saveSettings({ paperSize: size })
  }

  const updateCutout = (shape: CutoutShape, key: 'radius' | 'width' | 'height', value: number) => {
    const next = { ...cutouts, [shape]: { ...cutouts[shape], [key]: value } }
    setCutouts(next)
    saveSettings({ cutoutDefaults: next })
  }

  return (
    <div className="mx-auto max-w-2xl space-y-10 py-4">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-text-secondary mt-1">Defaults apply to new photos, bins, cutouts, and labels. Existing designs keep their saved values.</p>
      </div>
      <section className="border-t border-border pt-6">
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
      <section className="border-t border-border pt-6">
        <h2 className="text-lg font-semibold mb-1">Cutouts and labels</h2>
        <p className="text-xs text-text-secondary mb-5">Sizes are in millimetres. Finger scoops have straight sides and a bevel near the flat floor.</p>
        <div className="divide-y divide-border">
          {shapes.map(({ key, label }) => (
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
              <NumericInput value={textSize} min={1} max={30} step={0.5} onChange={v => { setTextSize(v); saveSettings({ textSize: v }) }} className="field h-9 w-20 px-2 text-right text-text-primary" /> mm
            </label>
          </div>
        </div>
      </section>
      <section className="border-t border-border pt-6">
        <div className="flex justify-between items-center mb-4">
          <div><h2 className="text-lg font-semibold">New bin defaults</h2><p className="text-xs text-text-secondary">Grid size, depth, clearance, magnets, print bed and other bin options.</p></div>
          <button className="btn-secondary h-9 flex-shrink-0 px-3 text-xs" onClick={() => setConfig(resetDefaultBinConfig())}>Reset bin defaults</button>
        </div>
        <BinConfigurator config={config} onChange={next => { setConfig(next); saveDefaultBinConfig(next) }} />
      </section>
    </div>
  )
}
