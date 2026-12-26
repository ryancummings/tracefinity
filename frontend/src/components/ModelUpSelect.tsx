'use client'

import type { ModelUp } from '@/types'

const SIDES: ModelUp[] = ['z', '-z', 'y', '-y', 'x', '-x']

const opposite = (up: ModelUp) => (up.startsWith('-') ? up.slice(1) : `-${up}`) as ModelUp

/** Which axis of a 3D model points up as the tool lies in its pocket. */
export function ModelUpSelect({ value, disabled, onChange }: { value: ModelUp; disabled?: boolean; onChange: (up: ModelUp) => void }) {
  return (
    <span className="flex items-center gap-2 text-xs">
      <label className="flex items-center gap-2">
        Axis facing up
        <select value={value} disabled={disabled} onChange={e => onChange(e.target.value as ModelUp)} className="field h-8 px-2 text-xs coarse:h-11">
          {SIDES.map(side => <option key={side} value={side}>{side.toUpperCase()}</option>)}
        </select>
      </label>
      <button onClick={() => onChange(opposite(value))} disabled={disabled} className="btn-secondary h-8 px-3 text-xs">Turn over</button>
    </span>
  )
}
