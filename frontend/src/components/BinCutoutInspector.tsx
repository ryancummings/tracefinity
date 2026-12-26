'use client'

import type { CutoutShape, FingerHole, PlacedTool } from '@/types'
import { CutoutShapeOptions } from '@/components/CutoutShapeOptions'
import { GripFields, PocketSizeFields } from '@/components/GripFields'
import { NumericInput } from '@/components/NumericInput'
import { SuggestGripButton } from '@/components/SuggestGripButton'
import { BinInspectorPanel } from '@/components/BinInspectorPanel'
import { cutoutOverlapsOutline, isRectangularCutout } from '@/lib/cutouts'
import { changeShape, gripDepthNote, isGrip, nearestEdge } from '@/lib/grips'

interface Props {
  hole: FingerHole
  tool: PlacedTool
  // every tool in the bin, to find the pockets this cutout reaches into
  placedTools: PlacedTool[]
  binDepth: number
  maxDepth: number
  // the tool's thickness in mm, when known
  thickness?: number | null
  // set when the cutout cuts into the bin wall, or no finger fits a grip
  wallWarning?: string
  onUpdate: (updates: Partial<FingerHole>) => void
  onDepthChange: (depth: number | null) => void
  // false when there is no other spot
  onTryAnother?: () => boolean
  onRemove: () => void
}

const inputClass = 'w-16 rounded bg-elevated px-2 py-1 text-right text-xs text-text-primary border border-border-subtle'

export function BinCutoutInspector({ hole, tool, placedTools, binDepth, maxDepth, thickness = null, wallWarning, onUpdate, onDepthChange, onTryAnother, onRemove }: Props) {
  const shape = hole.shape ?? 'circle'
  const isRect = isRectangularCutout(shape)
  const inheritedDepth = Math.min(maxDepth, Math.max(5, tool.depth_override ?? binDepth))
  const effectiveDepth = Math.min(maxDepth, Math.max(Math.min(5, maxDepth), hole.depth_override ?? inheritedDepth))
  const pocketDepth = (t: PlacedTool) => Math.min(maxDepth, Math.max(5, t.depth_override ?? binDepth))
  const overlapping = placedTools.filter(t => cutoutOverlapsOutline(hole, t.points, t.interior_rings))
  const ownerOverlaps = overlapping.some(t => t.id === tool.id)
  const displayRotation = ((hole.rotation ?? 0) % 360 + 540) % 360 - 180
  const updateShape = (next: CutoutShape) => {
    // a grip belongs on the edge, so show it there straight away
    const edge = isGrip(next) ? nearestEdge(tool.points, hole.x, hole.y).edge : {}
    onUpdate({ ...changeShape(hole, next), ...edge })
  }

  if (isGrip(shape)) {
    return (
      <BinInspectorPanel label="Cutout settings" title={<>Grip for {tool.name}</>}>
        <GripFields
          hole={hole} maxDepth={maxDepth} blocked={wallWarning ?? null}
          note={gripDepthNote(hole, inheritedDepth, maxDepth, thickness)}
          onUpdate={onUpdate} onDepthChange={onDepthChange}
        />
        {onTryAnother && <SuggestGripButton key={hole.id} label="Try another spot" none="There is no other good spot for a grip." onSuggest={onTryAnother} className="mt-2 block" />}
        <button onClick={() => updateShape('cylinder')} className="mt-3 text-xs text-accent">Use a plain pocket instead</button>
        <button onClick={onRemove} data-delete-shortcut className="mt-4 w-full rounded border border-danger-line px-2 py-1.5 text-xs text-danger hover:bg-danger-soft">Remove grip</button>
      </BinInspectorPanel>
    )
  }

  return (
    <BinInspectorPanel label="Cutout settings" title={<>Cutout for {tool.name}</>}>
      <p className="text-2xs text-text-muted mb-3">Drag the cutout to move it. Drag its edge handle to resize round cutouts.</p>
      {wallWarning && <p role="status" className="mb-3 text-2xs text-warning">{wallWarning}</p>}
      <label className="block text-xs text-text-muted mb-3">Shape
        <select aria-label="Selected cutout shape" value={shape} onChange={e => updateShape(e.target.value as CutoutShape)} className="mt-1 w-full rounded bg-elevated px-2 py-1.5 text-xs text-text-primary border border-border-subtle">
          <CutoutShapeOptions current={shape} />
        </select>
      </label>
      <div className="space-y-2">
        <PocketSizeFields hole={hole} onUpdate={onUpdate} />
        <label className="flex items-center justify-between text-xs">X (mm)
          <NumericInput value={hole.x} min={0} max={1000} step={0.5} onChange={v => onUpdate({ x: v })} className={inputClass} />
        </label>
        <label className="flex items-center justify-between text-xs">Y (mm)
          <NumericInput value={hole.y} min={0} max={1000} step={0.5} onChange={v => onUpdate({ y: v })} className={inputClass} />
        </label>
        {(shape === 'square' || isRect) && (
          <label className="flex items-center justify-between text-xs">Rotation (°)
            <NumericInput value={displayRotation} min={-180} max={180} step={1} onChange={v => onUpdate({ rotation: v })} className={inputClass} />
          </label>
        )}
        <label className="flex items-center justify-between text-xs">Depth (mm)
          <NumericInput value={effectiveDepth} min={Math.min(5, maxDepth)} max={maxDepth} step={0.25} onChange={onDepthChange} className={inputClass} />
        </label>
        {hole.depth_override != null && hole.depth_override > maxDepth && <p className="text-2xs text-text-muted">Limited by bin depth to {effectiveDepth.toFixed(2)} mm.</p>}
        {overlapping.map(t => {
          // the owner's pocket is matched by inheriting its depth, which then
          // follows later changes; another tool's depth is copied
          const isOwner = t.id === tool.id
          const matched = isOwner ? hole.depth_override == null : hole.depth_override === (t.depth_override ?? binDepth)
          return (
            <button key={t.id} className="block text-left text-xs text-accent disabled:text-text-muted" disabled={matched}
              onClick={() => onDepthChange(isOwner ? null : t.depth_override ?? binDepth)}>
              {matched ? `Matches ${t.name} pocket` : `Match ${t.name} pocket`} ({pocketDepth(t).toFixed(2)} mm)
            </button>
          )
        })}
        {hole.depth_override != null && !ownerOverlaps && <button className="text-xs text-accent" onClick={() => onDepthChange(null)}>Use inherited depth ({inheritedDepth.toFixed(2)} mm)</button>}
      </div>
      <button onClick={onRemove} data-delete-shortcut aria-label="Remove cutout" className="mt-4 w-full rounded border border-danger-line px-2 py-1.5 text-xs text-danger hover:bg-danger-soft">Remove cutout</button>
    </BinInspectorPanel>
  )
}
