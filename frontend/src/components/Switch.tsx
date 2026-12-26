interface Props {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}

export function Switch({ label, checked, onChange, disabled }: Props) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group flex flex-shrink-0 cursor-pointer items-center rounded-full disabled:cursor-not-allowed disabled:opacity-50 coarse:min-h-11"
    >
      <span className={`relative inline-flex h-6 w-10 items-center rounded-full border transition-colors ${
        checked ? 'border-accent bg-accent' : 'border-text-muted bg-elevated'
      }`}>
        <span
          className={`inline-block h-4 w-4 rounded-full transition-transform duration-150 ${
            checked ? 'translate-x-[19px] bg-on-accent' : 'translate-x-[3px] bg-text-muted'
          }`}
        />
      </span>
    </button>
  )
}
