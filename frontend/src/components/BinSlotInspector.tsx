'use client'

import type { FingerSlot, PlacedTool } from '@/types'
import { BinInspectorPanel } from '@/components/BinInspectorPanel'
import { DepthField, FingerRoomChoice } from '@/components/GripFields'
import { type SlotArea, type SlotBlocked, resolveSlot, slotDepth, slotDepthNote } from '@/lib/fingerSlots'
import { FINGER_ROOM, fingerRoomOf } from '@/lib/grips'

interface Props {
  slot: FingerSlot
  area: SlotArea
  tools: PlacedTool[]
  nameOf: (toolId: string) => string
  pocketDepthOf: (toolId: string) => number
  maxDepth: number
  // why a finger does not fit, or null when it does
  blocked: SlotBlocked | null
  // not set when a fixed-size bin has no room for it
  onSpaceOut?: () => void
  onUpdate: (updates: Partial<FingerSlot>) => void
  onRemove: () => void
}

/** Settings of a finger slot shared by a row of tools. */
export function BinSlotInspector({ slot, area, tools, nameOf, pocketDepthOf, maxDepth, blocked, onSpaceOut, onUpdate, onRemove }: Props) {
  const { under } = slotDepth(slot, area, pocketDepthOf, maxDepth)
  const note = slotDepthNote(area, under, nameOf)
  const reached = new Set(area.crossings.map(c => c.toolId))
  const missed = slot.tool_ids.filter(id => !reached.has(id) && tools.some(t => t.id === id))
  const inLine = tools.filter(t => slot.tool_ids.includes(t.id) || resolveSlot({ ...slot, tool_ids: [t.id] }, tools))
  return (
    <BinInspectorPanel label="Finger slot settings" title={`Finger slot for ${area.crossings.length} tool${area.crossings.length === 1 ? '' : 's'}`}>
      <p className="mb-3 text-2xs text-text-muted">One slot across the row, so every tool in it can be grabbed. Drag it to where you want to grab them.</p>
      <div className="space-y-3">
        <div>
          <p role="status" className={`text-xs font-medium ${blocked ? 'text-warning' : 'text-success'}`}>{blocked?.text ?? 'Fingers fit beside every tool.'}</p>
          {blocked && blocked.at !== 'edge' && (onSpaceOut
            ? <button onClick={onSpaceOut} className="min-h-7 text-xs font-medium text-accent hover:underline coarse:min-h-11">Space the tools out</button>
            : <p className="mt-1 text-2xs text-text-muted">The bin is too small to space them out. Make it bigger, or turn on auto-size.</p>)}
        </div>
        {missed.length > 0 && <p className="text-2xs text-warning">It does not reach {missed.map(nameOf).join(', ')}.</p>}
        <p className={`text-2xs ${note.warning ? 'text-warning' : 'text-text-muted'}`}>{note.text}</p>
        <div>
          <p className="mb-1 text-xs text-text-muted">Finger room</p>
          <FingerRoomChoice value={fingerRoomOf({ width: slot.width ?? undefined, height: slot.room ?? undefined })} onChange={room => onUpdate({ width: FINGER_ROOM[room].width, room: FINGER_ROOM[room].height })} />
        </div>
        <fieldset>
          <legend className="mb-1 text-xs text-text-muted">Tools it runs to</legend>
          {inLine.map(t => {
            const on = slot.tool_ids.includes(t.id)
            const ids = on ? slot.tool_ids.filter(id => id !== t.id) : [...slot.tool_ids, t.id]
            return (
              <label key={t.id} className="flex min-h-7 items-center gap-2 text-xs coarse:min-h-11">
                <input
                  type="checkbox" checked={on} disabled={!resolveSlot({ ...slot, tool_ids: ids }, tools)}
                  onChange={() => onUpdate({ tool_ids: ids })}
                />
                <span className="min-w-0 truncate">{nameOf(t.id)}</span>
              </label>
            )
          })}
        </fieldset>
        <DepthField hole={{ depth_override: slot.depth_override }} automatic="Set from the tools" maxDepth={maxDepth} onDepthChange={depth_override => onUpdate({ depth_override })} />
      </div>
      <button onClick={onRemove} data-delete-shortcut className="mt-4 w-full rounded border border-danger-line px-2 py-1.5 text-xs text-danger hover:bg-danger-soft">Remove slot</button>
    </BinInspectorPanel>
  )
}
