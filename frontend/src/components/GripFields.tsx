'use client'

import type { FingerHole } from '@/types'
import { NumericInput } from '@/components/NumericInput'
import { isRectangularCutout } from '@/lib/cutouts'
import { FINGER_ROOM, GRIP_KINDS, changeShape, fingerRoomOf, isGrip, type FingerRoom } from '@/lib/grips'

const segment = (active: boolean) =>
  `min-h-8 flex-1 px-1.5 text-xs font-medium coarse:min-h-11 ${active ? 'bg-accent text-on-accent' : 'text-text-secondary hover:bg-hover'}`
const group = 'flex overflow-hidden rounded border border-border-subtle'
const field = 'w-16 rounded bg-elevated px-2 py-1 text-right text-xs text-text-primary border border-border-subtle'

export function FingerRoomChoice({ value, onChange }: { value: FingerRoom | null; onChange: (room: FingerRoom) => void }) {
  return (
    <div role="group" aria-label="Finger room" className={group}>
      {(Object.keys(FINGER_ROOM) as FingerRoom[]).map(room => (
        <button key={room} type="button" aria-pressed={value === room} onClick={() => onChange(room)} className={segment(value === room)}>
          {FINGER_ROOM[room].label}
        </button>
      ))}
    </div>
  )
}

interface Props {
  hole: FingerHole
  maxDepth: number
  // why a finger does not fit, or null when it does
  blocked: string | null
  note?: { text: string; warning: boolean } | null
  onUpdate: (updates: Partial<FingerHole>) => void
  onDepthChange: (depth: number | null) => void
}

/** Settings of a finger grip, shared by the bin editor and the tool editor. */
export function GripFields({ hole, maxDepth, blocked, note, onUpdate, onDepthChange }: Props) {
  const kind = GRIP_KINDS.find(k => k.shape === hole.shape) ?? GRIP_KINDS[0]
  return (
    <div className="space-y-3">
      <div>
        <div role="group" aria-label="Grip" className={group}>
          {GRIP_KINDS.map(k => (
            <button key={k.shape} type="button" aria-pressed={hole.shape === k.shape} onClick={() => { if (hole.shape !== k.shape) onUpdate(changeShape(hole, k.shape)) }} className={segment(hole.shape === k.shape)}>
              {k.label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-2xs text-text-muted">{kind.hint} Drag it along the edge to move it.</p>
      </div>
      <p role="status" className={`text-xs font-medium ${blocked ? 'text-warning' : 'text-success'}`}>{blocked ?? 'A finger fits.'}</p>
      {note && <p className={`text-2xs ${note.warning ? 'text-warning' : 'text-text-muted'}`}>{note.text}</p>}
      <div>
        <p className="mb-1 text-xs text-text-muted">Finger room</p>
        <FingerRoomChoice value={fingerRoomOf(hole)} onChange={room => onUpdate({ width: FINGER_ROOM[room].width, height: FINGER_ROOM[room].height })} />
      </div>
      <details>
        <summary className="cursor-pointer text-xs font-medium text-text-secondary">Exact sizes</summary>
        <div className="mt-2 space-y-2">
          <label className="flex items-center justify-between text-xs">Along the edge (mm)
            <NumericInput value={hole.width || FINGER_ROOM.normal.width} min={10} max={200} step={0.5} onChange={width => onUpdate({ width })} className={field} />
          </label>
          <label className="flex items-center justify-between text-xs">Beside the tool (mm)
            <NumericInput value={hole.height || FINGER_ROOM.normal.height} min={5} max={100} step={0.5} onChange={height => onUpdate({ height })} className={field} />
          </label>
          <DepthField hole={hole} maxDepth={maxDepth} onDepthChange={onDepthChange} />
        </div>
      </details>
    </div>
  )
}

/** A cutout's own depth. Blank follows the pocket, or the tool for a grip. */
export function DepthField({ hole, maxDepth, automatic = isGrip(hole.shape) ? 'Set from the tool' : "Same as the bin's pocket", onDepthChange }: Pick<Props, 'maxDepth' | 'onDepthChange'> & {
  hole: Pick<FingerHole, 'shape' | 'depth_override'>
  automatic?: string
}) {
  return (
    <div>
      <label className="flex items-center justify-between text-xs">Depth (mm)
        <input
          key={hole.depth_override ?? 'auto'}
          type="text" inputMode="decimal" placeholder="Auto" defaultValue={hole.depth_override ?? ''} className={field}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          onBlur={e => {
            const typed = e.currentTarget.value.trim()
            const depth = typed === '' ? null : Number(typed)
            if (depth !== null && !(depth > 0)) { e.currentTarget.value = String(hole.depth_override ?? ''); return }
            const next = depth === null ? null : Math.min(maxDepth, Math.max(Math.min(5, maxDepth), depth))
            if (next !== (hole.depth_override ?? null)) onDepthChange(next)
            else e.currentTarget.value = next === null ? '' : String(next)
          }}
        />
      </label>
      <p className="mt-1 text-2xs text-text-muted">{hole.depth_override == null ? `${automatic}.` : 'Clear it to set the depth automatically.'}</p>
    </div>
  )
}

/** Width and height, or diameter, of a plain cutout. */
export function PocketSizeFields({ hole, onUpdate }: Pick<Props, 'hole' | 'onUpdate'>) {
  if (isRectangularCutout(hole.shape)) {
    return (['width', 'height'] as const).map(dim => (
      <label key={dim} className="flex items-center justify-between text-xs capitalize">{dim} (mm)
        <NumericInput value={hole[dim] ?? hole.radius * 2} min={1} max={200} step={0.5} onChange={v => onUpdate({ [dim]: v })} className={field} />
      </label>
    ))
  }
  return (
    <label className="flex items-center justify-between text-xs">{hole.shape === 'square' ? 'Side' : 'Diameter'} (mm)
      <NumericInput value={hole.radius * 2} min={1} max={200} step={0.5} onChange={v => onUpdate({ radius: v / 2 })} className={field} />
    </label>
  )
}
