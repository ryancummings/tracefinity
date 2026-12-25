'use client'

import type { PlacedTool } from '@/types'
import { NumericInput } from '@/components/NumericInput'
import { BinInspectorPanel } from '@/components/BinInspectorPanel'
import { sliderFill } from '@/lib/utils'

interface Props {
  tool: PlacedTool
  binDepth: number
  maxDepth: number
  smoothed: boolean
  smoothLevel: number
  onToggleSmoothed?: (toolId: string, smoothed: boolean) => void
  onSmoothLevelChange?: (toolId: string, level: number) => void
  onDepthChange: (depth: number | null) => void
  onEdit?: (toolId: string) => void
  onRemove: () => void
}

export function BinToolInspector({ tool, binDepth, maxDepth, smoothed, smoothLevel, onToggleSmoothed, onSmoothLevelChange, onDepthChange, onEdit, onRemove }: Props) {
  const clampDepth = (value: number) => Math.min(maxDepth, Math.max(Math.min(5, maxDepth), value))
  const defaultDepth = clampDepth(binDepth)
  const effectiveDepth = clampDepth(tool.depth_override ?? binDepth)

  return (
    <BinInspectorPanel label="Tool settings" title={tool.name}>
      <p className="text-2xs text-text-muted mb-3">Settings for this tool in this bin.</p>
      <div className="flex items-center gap-1.5">
        <label className="flex flex-1 items-center justify-between text-xs gap-2">Tool pocket depth (mm)
          <NumericInput value={effectiveDepth} min={Math.min(5, maxDepth)} max={maxDepth} step={0.25}
            onChange={onDepthChange} className="w-16 rounded bg-elevated px-2 py-1 text-right text-xs text-text-primary border border-border-subtle" />
        </label>
        <button
          onClick={() => onDepthChange(maxDepth)}
          disabled={effectiveDepth >= maxDepth}
          title={`Deepest this bin allows: ${maxDepth.toFixed(2)} mm`}
          className="rounded border border-border-subtle px-1.5 py-1 text-xs text-accent disabled:opacity-40 disabled:text-text-muted"
        >Max</button>
      </div>
      <p className="text-2xs text-text-muted mt-1">The pocket under this tool. Bin default: {defaultDepth.toFixed(2)} mm.</p>
      <p className="mt-1 text-xs font-semibold text-text-primary">Maximum for this bin: {maxDepth.toFixed(2)} mm</p>
      {tool.depth_override != null && <button className="mt-1 text-xs text-accent" onClick={() => onDepthChange(null)}>Use bin default</button>}
      {tool.depth_override != null && tool.depth_override > maxDepth && <p className="text-2xs text-text-muted">Limited by bin depth to {effectiveDepth.toFixed(2)} mm.</p>}
      {onToggleSmoothed && (
        <div className="mt-4">
          <span className="text-xs text-text-muted">Outline</span>
          <div className="mt-1 flex rounded border border-border overflow-hidden">
            <button onClick={() => onToggleSmoothed(tool.tool_id, false)} className={`flex-1 px-2 py-1.5 text-xs font-medium ${!smoothed ? 'bg-accent text-on-accent' : 'text-text-secondary hover:bg-hover'}`}>Accurate</button>
            <button onClick={() => onToggleSmoothed(tool.tool_id, true)} className={`flex-1 px-2 py-1.5 text-xs font-medium ${smoothed ? 'bg-accent text-on-accent' : 'text-text-secondary hover:bg-hover'}`}>Smooth</button>
          </div>
          {smoothed && onSmoothLevelChange && <input aria-label="Smooth level" type="range" min={0} max={1} step={0.05} value={smoothLevel}
            onChange={e => onSmoothLevelChange(tool.tool_id, parseFloat(e.target.value))} className="mt-2 w-full" style={sliderFill(smoothLevel, 0, 1)} />}
        </div>
      )}
      <div className="mt-4 flex gap-2">
        {onEdit && <button onClick={() => onEdit(tool.tool_id)} className="flex-1 rounded border border-border-subtle px-2 py-1.5 text-xs text-accent">Edit source</button>}
        <button onClick={onRemove} data-delete-shortcut aria-label="Remove tool" className="flex-1 rounded border border-danger-line px-2 py-1.5 text-xs text-danger">Remove</button>
      </div>
    </BinInspectorPanel>
  )
}
