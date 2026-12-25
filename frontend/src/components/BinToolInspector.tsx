'use client'

import type { DepthSplit, PlacedTool } from '@/types'
import { NumericInput } from '@/components/NumericInput'
import { BinInspectorPanel } from '@/components/BinInspectorPanel'
import { defaultDepthSplit, normaliseAngle, swapSplitSides } from '@/lib/depthSplit'

const inputClass = 'w-16 rounded bg-elevated px-2 py-1 text-right text-xs text-text-primary border border-border-subtle'

interface Props {
  tool: PlacedTool
  binDepth: number
  maxDepth: number
  smoothed: boolean
  smoothLevel: number
  onToggleSmoothed?: (toolId: string, smoothed: boolean) => void
  onSmoothLevelChange?: (toolId: string, level: number) => void
  onDepthChange: (depth: number | null) => void
  onDepthSplitChange?: (split: DepthSplit | null) => void
  onEdit?: (toolId: string) => void
  onRemove: () => void
}

export function BinToolInspector({ tool, binDepth, maxDepth, smoothed, smoothLevel, onToggleSmoothed, onSmoothLevelChange, onDepthChange, onDepthSplitChange, onEdit, onRemove }: Props) {
  const clampDepth = (value: number) => Math.min(maxDepth, Math.max(Math.min(5, maxDepth), value))
  const defaultDepth = clampDepth(binDepth)
  const effectiveDepth = clampDepth(tool.depth_override ?? binDepth)
  const split = tool.depth_split
  const addSplit = () => {
    // half as deep suits a thin handle; a pocket already at the minimum can only go deeper
    const half = clampDepth(Math.round(effectiveDepth / 2 * 4) / 4)
    onDepthSplitChange?.(defaultDepthSplit(tool, half < effectiveDepth ? half : maxDepth))
  }

  return (
    <BinInspectorPanel label="Tool settings" title={tool.name}>
      <p className="text-[11px] text-text-muted mb-3">Settings for this tool in this bin.</p>
      <div className="flex items-center gap-1.5">
        <label className="flex flex-1 items-center justify-between text-xs gap-2">Tool pocket depth (mm)
          <NumericInput value={effectiveDepth} min={Math.min(5, maxDepth)} max={maxDepth} step={0.25}
            onChange={onDepthChange} className={inputClass} />
        </label>
        <button
          onClick={() => onDepthChange(maxDepth)}
          disabled={effectiveDepth >= maxDepth}
          title={`Deepest this bin allows: ${maxDepth.toFixed(2)} mm`}
          className="rounded border border-border-subtle px-1.5 py-1 text-xs text-accent disabled:opacity-40 disabled:text-text-muted"
        >Max</button>
      </div>
      <p className="text-[11px] text-text-muted mt-1">The pocket under this tool. Bin default: {defaultDepth.toFixed(2)} mm.</p>
      <p className="mt-1 text-xs font-semibold text-text-primary">Maximum for this bin: {maxDepth.toFixed(2)} mm</p>
      {tool.depth_override != null && <button className="mt-1 text-xs text-accent" onClick={() => onDepthChange(null)}>Use bin default</button>}
      {tool.depth_override != null && tool.depth_override > maxDepth && <p className="text-[11px] text-text-muted">Limited by bin depth to {effectiveDepth.toFixed(2)} mm.</p>}
      {onDepthSplitChange && (split ? (
        <div role="group" aria-label="Second depth" className="mt-3 rounded border border-border-subtle p-2 space-y-2">
          <label className="flex items-center justify-between text-xs">Second depth (mm)
            <NumericInput value={clampDepth(split.depth)} min={Math.min(5, maxDepth)} max={maxDepth} step={0.25}
              onChange={depth => onDepthSplitChange({ ...split, depth })} className={inputClass} />
          </label>
          <label className="flex items-center justify-between text-xs">Divider angle (°)
            <NumericInput value={normaliseAngle(split.angle + tool.rotation)} min={-180} max={180} step={1}
              onChange={angle => onDepthSplitChange({ ...split, angle: normaliseAngle(angle - tool.rotation) })} className={inputClass} />
          </label>
          <label className="block text-xs">Divider position
            <input type="range" min={0.02} max={0.98} step={0.01} value={split.position}
              onChange={e => onDepthSplitChange({ ...split, position: parseFloat(e.target.value) })} className="mt-1 w-full accent-accent" />
          </label>
          <p className="text-[11px] text-text-muted">The blue part of the pocket gets the second depth. Drag the blue line to move the divider.</p>
          <div className="flex justify-between">
            <button className="text-xs text-accent" onClick={() => onDepthSplitChange(swapSplitSides(split))}>Swap sides</button>
            <button className="text-xs text-accent" onClick={() => onDepthSplitChange(null)}>Use one depth</button>
          </div>
        </div>
      ) : maxDepth > 5 && (
        <button className="mt-2 block text-xs text-accent" onClick={addSplit}>Add a second depth</button>
      ))}
      {onToggleSmoothed && (
        <div className="mt-4">
          <span className="text-xs text-text-muted">Outline</span>
          <div className="mt-1 flex rounded border border-glass-border overflow-hidden">
            <button onClick={() => onToggleSmoothed(tool.tool_id, false)} className={`flex-1 px-2 py-1 text-xs ${!smoothed ? 'bg-accent text-white' : 'text-text-muted'}`}>Accurate</button>
            <button onClick={() => onToggleSmoothed(tool.tool_id, true)} className={`flex-1 px-2 py-1 text-xs ${smoothed ? 'bg-accent text-white' : 'text-text-muted'}`}>Smooth</button>
          </div>
          {smoothed && onSmoothLevelChange && <input aria-label="Smooth level" type="range" min={0} max={1} step={0.05} value={smoothLevel}
            onChange={e => onSmoothLevelChange(tool.tool_id, parseFloat(e.target.value))} className="mt-2 w-full accent-accent" />}
        </div>
      )}
      <div className="mt-4 flex gap-2">
        {onEdit && <button onClick={() => onEdit(tool.tool_id)} className="flex-1 rounded border border-border-subtle px-2 py-1.5 text-xs text-accent">Edit source</button>}
        <button onClick={onRemove} data-delete-shortcut aria-label="Remove tool" className="flex-1 rounded border border-red-800 px-2 py-1.5 text-xs text-red-400">Remove</button>
      </div>
    </BinInspectorPanel>
  )
}
