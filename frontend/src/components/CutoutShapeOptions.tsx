import type { CutoutShape } from '@/types'
import { GRIP_KINDS } from '@/lib/grips'
import { POCKET_SHAPES } from '@/lib/cutouts'

/** Options for a cutout shape select. `current` keeps an old finger scoop selectable on itself. */
export function CutoutShapeOptions({ current }: { current?: CutoutShape }) {
  return (
    <>
      <optgroup label="Finger grips">
        {GRIP_KINDS.map(k => <option key={k.shape} value={k.shape}>{k.label}</option>)}
      </optgroup>
      <optgroup label="Extra pockets">
        {POCKET_SHAPES.map(s => <option key={s.shape} value={s.shape}>{s.label}</option>)}
        {current === 'scoop' && <option value="scoop">Finger scoop</option>}
      </optgroup>
    </>
  )
}
