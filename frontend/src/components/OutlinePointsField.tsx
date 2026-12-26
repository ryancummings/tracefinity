import { sliderFill } from '@/lib/utils'

interface Props {
  count: number
  total: number
  // 0 (fewest) to 1 (all)
  level: number
  // mm the outline has moved by leaving points out
  shift: number
  disabled: boolean
  onPreview: (level: number) => void
  onCommit: () => void
  onTidyUp: () => void
}

/** Reduces an outline to fewer points, so that it is easier to edit by hand. */
export function OutlinePointsField({ count, total, level, shift, disabled, onPreview, onCommit, onTidyUp }: Props) {
  let note = 'Tidy up keeps two points on a straight edge, one on a corner and a few along a curve.'
  if (disabled) note = 'Turn off Mirror to change the number of points.'
  else if (count < total) note = `Using fewer points moved the outline by up to ${Math.max(shift, 0.1).toFixed(1)} mm.`

  return (
    <div className="mt-4">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span>Points to drag</span>
        <span className="tabular-nums text-text-secondary">{count < total ? `${count} of ${total}` : `All ${total}`}</span>
      </div>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={level}
        disabled={disabled}
        onChange={e => onPreview(parseFloat(e.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
        aria-label="Points to drag"
        aria-valuetext={`${count} of ${total} points`}
        className="mt-2 w-full disabled:cursor-not-allowed disabled:opacity-40"
        style={sliderFill(level, 0, 1)}
      />
      <div className="flex justify-between text-2xs text-text-secondary"><span>Fewer</span><span>All</span></div>
      <button onClick={onTidyUp} disabled={disabled} className="btn-secondary mt-2 h-8 w-full text-xs coarse:h-11">Tidy up points</button>
      <p className="mt-1.5 text-2xs text-text-secondary">{note}</p>
    </div>
  )
}
