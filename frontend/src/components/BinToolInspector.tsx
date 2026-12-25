'use client'

import type { DepthSplit, PlacedTool } from '@/types'
import { NumericInput } from '@/components/NumericInput'
import { BinInspectorPanel } from '@/components/BinInspectorPanel'
import { sliderFill } from '@/lib/utils'
import { defaultDepthSplit, normaliseAngle, swapSplitSides } from '@/lib/depthSplit'

const inputClass = 'field h-8 w-16 px-2 text-right text-xs coarse:h-11'
const linkClass = 'min-h-8 cursor-pointer text-xs font-medium text-accent hover:underline coarse:min-h-11'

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
  // only for tools with a shape
  onShapedFloorChange?: (shaped: boolean) => void
  onEdit?: (toolId: string) => void
  onRemove: () => void
}

export function BinToolInspector({ tool, binDepth, maxDepth, smoothed, smoothLevel, onToggleSmoothed, onSmoothLevelChange, onDepthChange, onDepthSplitChange, onShapedFloorChange, onEdit, onRemove }: Props) {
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
      <p className="mb-2 text-2xs text-text-secondary">Depth applies to this tool in this bin.</p>
      <div className="flex items-center gap-1.5">
        <label className="flex flex-1 items-center justify-between text-xs gap-2">Tool pocket depth (mm)
          <NumericInput value={effectiveDepth} min={Math.min(5, maxDepth)} max={maxDepth} step={0.25}
            onChange={onDepthChange} className={inputClass} />
        </label>
        <button
          onClick={() => onDepthChange(maxDepth)}
          disabled={effectiveDepth >= maxDepth}
          title={`Deepest this bin allows: ${maxDepth.toFixed(2)} mm`}
          className="min-h-8 rounded border border-border-subtle px-2 text-xs text-accent coarse:min-h-11 coarse:min-w-11 disabled:opacity-40 disabled:text-text-muted"
        >Max</button>
      </div>
      <p className="text-2xs text-text-muted mt-1">The pocket under this tool. Bin default: {defaultDepth.toFixed(2)} mm.</p>
      <p className="mt-1 text-xs font-semibold text-text-primary">Maximum for this bin: {maxDepth.toFixed(2)} mm</p>
      {tool.depth_override != null && <button className={linkClass} onClick={() => onDepthChange(null)}>Use bin default</button>}
      {tool.depth_override != null && tool.depth_override > maxDepth && <p className="text-2xs text-text-muted">Limited by bin depth to {effectiveDepth.toFixed(2)} mm.</p>}
      {onShapedFloorChange && (split ? (
        <p className="mt-3 text-2xs text-text-secondary">The second depth takes the place of this tool’s shaped floor.</p>
      ) : (
        <div className="mt-3">
          <span className="text-xs">Pocket floor</span>
          <div role="group" aria-label="Pocket floor" className="mt-1 flex rounded border border-border overflow-hidden">
            {([['Follow tool', true], ['Flat', false]] as const).map(([label, shaped]) => {
              const active = (tool.shaped_floor ?? true) === shaped
              return (
                <button key={label} aria-pressed={active} onClick={() => onShapedFloorChange(shaped)} className={`min-h-8 flex-1 px-2 text-xs font-medium coarse:min-h-11 ${active ? 'bg-accent text-on-accent' : 'text-text-secondary hover:bg-hover'}`}>{label}</button>
              )
            })}
          </div>
          {(tool.shaped_floor ?? true) && <p className="mt-1 text-2xs text-text-muted">The depth above is the deepest part of the pocket.</p>}
        </div>
      ))}
      {onDepthSplitChange && (split ? (
        <div role="group" aria-label="Second depth" className="mt-3 space-y-2 border-t border-border pt-3">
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
              onChange={e => onDepthSplitChange({ ...split, position: parseFloat(e.target.value) })} style={sliderFill(split.position, 0.02, 0.98)} className="mt-1 w-full" />
          </label>
          <p className="text-2xs text-text-muted">The blue part of the pocket gets the second depth. Drag the blue line to move the divider.</p>
          <div className="flex justify-between">
            <button className={linkClass} onClick={() => onDepthSplitChange(swapSplitSides(split))}>Swap sides</button>
            <button className={linkClass} onClick={() => onDepthSplitChange(null)}>Use one depth</button>
          </div>
        </div>
      ) : maxDepth > 5 && (
        <button className={`mt-1 block ${linkClass}`} onClick={addSplit}>Add a second depth</button>
      ))}
      {onToggleSmoothed && (
        <div className="mt-4">
          <span className="text-xs">Outline <span className="text-text-secondary">(in every bin with this tool)</span></span>
          <div className="mt-1 flex rounded border border-border overflow-hidden">
            <button onClick={() => onToggleSmoothed(tool.tool_id, false)} className={`min-h-8 flex-1 px-2 text-xs font-medium coarse:min-h-11 ${!smoothed ? 'bg-accent text-on-accent' : 'text-text-secondary hover:bg-hover'}`}>Accurate</button>
            <button onClick={() => onToggleSmoothed(tool.tool_id, true)} className={`min-h-8 flex-1 px-2 text-xs font-medium coarse:min-h-11 ${smoothed ? 'bg-accent text-on-accent' : 'text-text-secondary hover:bg-hover'}`}>Smooth</button>
          </div>
          {smoothed && onSmoothLevelChange && <input aria-label="Smooth level" type="range" min={0} max={1} step={0.05} value={smoothLevel}
            onChange={e => onSmoothLevelChange(tool.tool_id, parseFloat(e.target.value))} className="mt-2 w-full" style={sliderFill(smoothLevel, 0, 1)} />}
        </div>
      )}
      <div className="mt-4 flex gap-2">
        {onEdit && <button onClick={() => onEdit(tool.tool_id)} className="min-h-8 flex-1 rounded border border-border-subtle px-2 text-xs text-accent coarse:min-h-11">Edit outline</button>}
        <button onClick={onRemove} data-delete-shortcut aria-label="Remove tool" className="min-h-8 flex-1 rounded border border-danger-line px-2 text-xs text-danger coarse:min-h-11">Remove</button>
      </div>
    </BinInspectorPanel>
  )
}
