import { SMOOTHING_CHOICES, describeSmoothing, smoothingLabel, type Smoothing } from '@/lib/smoothing'

interface Props extends Smoothing {
  onChange: (smoothing: Smoothing) => void
}

/** Off, Light, Medium or Strong: the one setting for how closely a pocket follows the trace. */
export function SmoothingField({ smoothed, level, onChange }: Props) {
  const current = smoothingLabel({ smoothed, level })
  return (
    <>
      <div role="group" aria-label="Smoothing" className="mt-1 flex overflow-hidden rounded border border-border">
        {SMOOTHING_CHOICES.map(choice => (
          <button
            key={choice.label}
            aria-pressed={choice.label === current}
            // turning it off keeps the level for the next time
            onClick={() => onChange({ smoothed: choice.smoothed, level: choice.level ?? level })}
            className={`min-h-8 flex-1 cursor-pointer px-1 text-xs font-medium coarse:min-h-11 ${
              choice.label === current ? 'bg-accent text-on-accent' : 'text-text-secondary hover:bg-hover'
            }`}
          >
            {choice.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-2xs text-text-secondary">{describeSmoothing({ smoothed, level })}</p>
    </>
  )
}
