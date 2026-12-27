'use client'

import { MousePointer2, Trash2, Magnet, Plus, Type, Maximize2, Hand } from 'lucide-react'
import type { CutoutShape, TextLabel } from '@/types'
import { SNAP_GRID_MIN, SNAP_GRID_MAX } from '@/lib/constants'
import { CutoutShapeOptions } from '@/components/CutoutShapeOptions'
import { NumericInput } from '@/components/NumericInput'

type Tool = 'select' | 'text' | 'choose-cutout-tool' | 'cutout'

interface Props {
  activeTool: Tool
  setActiveTool: (tool: Tool) => void
  onStartCutout: () => void
  snapEnabled: boolean
  setSnapEnabled: (enabled: boolean) => void
  snapGrid: number
  setSnapGrid: (grid: number) => void
  handleRecenter: () => void
  selectedLabel: TextLabel | null
  onRemoveLabel: () => void
  onUpdateLabel: (updates: Partial<TextLabel>) => void
  cutoutShape: CutoutShape
  onCutoutShapeChange: (shape: CutoutShape) => void
  // not set when the bin has no row of tools to serve
  onAddSlot?: () => void
}

const tbBtn = 'flex flex-shrink-0 items-center gap-1.5 px-2.5 py-1.5 rounded coarse:min-h-11 max-sm:px-2 text-2xs font-medium transition-colors cursor-pointer whitespace-nowrap'
const tbActive = 'bg-accent-muted text-accent'
const tbInactive = 'text-text-secondary hover:text-text-primary hover:bg-hover'

export function BinEditorToolbar({
  activeTool,
  setActiveTool,
  onStartCutout,
  snapEnabled,
  setSnapEnabled,
  snapGrid,
  setSnapGrid,
  handleRecenter,
  selectedLabel,
  onRemoveLabel,
  onUpdateLabel,
  cutoutShape,
  onCutoutShapeChange,
  onAddSlot,
}: Props) {
  return (
    <>
      <button
        onClick={() => setActiveTool('select')}
        className={`${tbBtn} ${activeTool === 'select' ? tbActive : tbInactive}`}
        title="Select & move tools"
      >
        <MousePointer2 className="w-3.5 h-3.5" />
        Select
      </button>
      <button
        onClick={() => setActiveTool('text')}
        className={`${tbBtn} ${activeTool === 'text' ? tbActive : tbInactive}`}
        title="Place text label"
      >
        <Type className="w-3.5 h-3.5" />
        Text
      </button>
      <div className="flex-shrink-0 text-2xs text-text-muted flex items-center gap-1">
        <button onClick={onStartCutout} className={`${tbBtn} ${activeTool === 'cutout' || activeTool === 'choose-cutout-tool' ? tbActive : tbInactive}`} title="Add a finger grip or an extra pocket"><Plus className="h-3.5 w-3.5 sm:hidden" /><span className="max-sm:sr-only">Add cutout</span></button>
        <select aria-label="Cutout shape" value={cutoutShape} onChange={e => onCutoutShapeChange(e.target.value as CutoutShape)} className="rounded bg-elevated px-1 py-1 text-text-primary coarse:min-h-11 max-sm:w-28">
          <CutoutShapeOptions />
        </select>
      </div>
      {onAddSlot && (
        <button onClick={onAddSlot} className={`${tbBtn} ${tbInactive}`} title="Add one finger slot across a row of tools">
          <Hand className="h-3.5 w-3.5" />
          Finger slot
        </button>
      )}

      <div className="w-px h-4 bg-border mx-1 flex-shrink-0" />

      <button
        onClick={() => setSnapEnabled(!snapEnabled)}
        className={`${tbBtn} ${snapEnabled ? 'text-accent' : tbInactive}`}
        title={`Snap to ${snapGrid}mm grid${snapEnabled ? ' (on)' : ' (off)'}`}
      >
        <Magnet className="w-3.5 h-3.5" />
        <span className="max-sm:sr-only">Snap</span>
      </button>
      {snapEnabled && (
        <NumericInput
          value={snapGrid}
          onChange={setSnapGrid}
          min={SNAP_GRID_MIN}
          max={SNAP_GRID_MAX}
          step={0.5}
          title="Snap distance (mm) — how far apart the snap grid points are"
          className="flex-shrink-0 w-12 px-1 py-1 bg-elevated border border-border-subtle rounded text-text-primary text-2xs text-center outline-none focus:border-accent"
        />
      )}
      <button
        onClick={handleRecenter}
        className={`${tbBtn} ${tbInactive}`}
        title="Recenter view"
      >
        <Maximize2 className="w-3.5 h-3.5" />
        <span className="max-sm:sr-only">Recenter</span>
      </button>

      {selectedLabel && (
        <>
          <div className="w-px h-4 bg-border mx-1 flex-shrink-0" />
          <input
            type="text"
            value={selectedLabel.text}
            onChange={e => onUpdateLabel({ text: e.target.value })}
            className="flex-shrink-0 w-24 px-2 py-1 bg-elevated border border-border-subtle rounded text-text-primary text-2xs outline-none focus:border-accent"
            placeholder="Label text"
          />
          <div className="flex flex-shrink-0 items-center gap-1 text-2xs text-text-muted" title="Text size">
            <span>Size</span>
            <NumericInput
              value={selectedLabel.font_size}
              onChange={v => onUpdateLabel({ font_size: v })}
              className="flex-shrink-0 w-12 px-1 py-1 bg-elevated border border-border-subtle rounded text-text-primary text-2xs text-center outline-none focus:border-accent"
              min={1} max={50} step={0.5}
            />
          </div>
          <div className="flex flex-shrink-0 items-center gap-1 text-2xs text-text-muted" title="Depth into surface">
            <span>Depth</span>
            <NumericInput
              value={selectedLabel.depth}
              onChange={v => onUpdateLabel({ depth: v })}
              className="flex-shrink-0 w-12 px-1 py-1 bg-elevated border border-border-subtle rounded text-text-primary text-2xs text-center outline-none focus:border-accent"
              min={0.1} max={5} step={0.1}
            />
          </div>
          <div className="flex flex-shrink-0 items-center rounded overflow-hidden border border-border">
            <button
              onClick={() => onUpdateLabel({ emboss: true })}
              className={`px-2 py-1 text-2xs font-medium transition-colors cursor-pointer ${
                selectedLabel.emboss ? 'bg-accent-muted text-accent' : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              Emboss
            </button>
            <button
              onClick={() => onUpdateLabel({ emboss: false })}
              className={`px-2 py-1 text-2xs font-medium transition-colors cursor-pointer ${
                !selectedLabel.emboss ? 'bg-accent-muted text-accent' : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              Recess
            </button>
          </div>
          <button onClick={onRemoveLabel} data-delete-shortcut aria-label="Remove label" className={`${tbBtn} text-danger hover:bg-danger-soft`}>
            <Trash2 className="w-3 h-3" />
          </button>
        </>
      )}

    </>
  )
}
