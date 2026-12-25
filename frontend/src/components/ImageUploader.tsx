'use client'

import { useRef, useState } from 'react'
import { Camera, Loader2, Upload } from 'lucide-react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

function UploadIllustration({ reduceMotion }: { reduceMotion: boolean }) {
  const anim = reduceMotion ? '' : 'upload-anim'

  return (
    <svg viewBox="0 0 280 180" fill="none" className="w-full h-full" style={{ color: 'var(--color-surface)' }}>
      <defs>
        <filter id="paperShadow" x="-10%" y="-10%" width="130%" height="130%">
          <feDropShadow dx="2" dy="3" stdDeviation="4" floodColor="#000" floodOpacity="0.35" />
        </filter>
        <filter id="toolShadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="1" dy="2" stdDeviation="2" floodColor="#000" floodOpacity="0.4" />
        </filter>
        <linearGradient id="scanGlow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--color-pocket)" stopOpacity="0" />
          <stop offset="40%" stopColor="var(--color-pocket)" stopOpacity="0.12" />
          <stop offset="60%" stopColor="var(--color-pocket)" stopOpacity="0.12" />
          <stop offset="100%" stopColor="var(--color-pocket)" stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect x="0" y="0" width="280" height="180" rx="6" fill="currentColor" />

      {/* paper sheet */}
      <g transform="rotate(-2, 115, 92)" filter="url(#paperShadow)">
        <rect x="30" y="22" width="170" height="130" rx="2" fill="#e6ebe8" />
        <rect x="30" y="22" width="170" height="130" rx="2" fill="#f4f7f5" opacity="0.4" />
        {[42, 58, 74, 90, 106, 122, 138].map(y => (
          <line key={y} x1="40" y1={y} x2="190" y2={y} stroke="#cdd6d1" strokeWidth="0.3" opacity="0.6" />
        ))}
        <line x1="52" y1="24" x2="52" y2="150" stroke="#e8b4b8" strokeWidth="0.3" opacity="0.4" />
      </g>

      {/* screwdriver */}
      <g
        filter="url(#toolShadow)"
        className={anim}
        style={!reduceMotion ? { animation: 'upload-tool-1 0.4s ease both' } : undefined}
      >
        <g transform="rotate(15, 80, 70)">
          <rect x="74" y="80" width="12" height="50" rx="4" fill="#dc6843" />
          <rect x="76" y="82" width="8" height="46" rx="3" fill="#e07850" />
          {[90, 96, 102, 108, 114].map(y => (
            <line key={y} x1="75" y1={y} x2="85" y2={y} stroke="#c45a38" strokeWidth="0.6" />
          ))}
          <rect x="76" y="74" width="8" height="8" rx="1" fill="#93a39c" />
          <rect x="78.5" y="12" width="3" height="64" rx="1" fill="#93a39c" />
          <line x1="80" y1="14" x2="80" y2="74" stroke="#b7c4be" strokeWidth="0.5" />
        </g>
      </g>

      {/* spanner */}
      <g
        filter="url(#toolShadow)"
        className={anim}
        style={!reduceMotion ? { animation: 'upload-tool-2 0.8s ease both' } : undefined}
      >
        <g transform="rotate(-25, 160, 90)">
          <path d="M155 16 L153 28 L147 32 L147 38 L153 42 L155 54 L165 54 L167 42 L173 38 L173 32 L167 28 L165 16Z" fill="#66756f" />
          <path d="M155 16 L153 28 L147 32 L147 38 L153 42 L155 54 L160 54 L160 16Z" fill="#73837c" />
          <rect x="155" y="52" width="10" height="100" rx="1" fill="#66756f" />
          <rect x="155" y="52" width="5" height="100" rx="1" fill="#73837c" />
          <ellipse cx="160" cy="155" rx="12" ry="12" fill="#66756f" />
          <ellipse cx="160" cy="155" rx="12" ry="12" fill="#73837c" clipPath="inset(0 50% 0 0)" />
          <ellipse cx="160" cy="155" rx="6" ry="6" fill="currentColor" />
        </g>
      </g>

      {/* hex key */}
      <g
        filter="url(#toolShadow)"
        className={anim}
        style={!reduceMotion ? { animation: 'upload-tool-3 1.2s ease both' } : undefined}
      >
        <g transform="rotate(40, 120, 115)">
          <path d="M118 80 L118 125 L140 125" stroke="#93a39c" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M118 80 L118 125 L140 125" stroke="#b7c4be" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </g>
      </g>

      {/* scan line */}
      {!reduceMotion && (
        <g transform="rotate(-2, 115, 92)">
          <rect
            x="30" y="22" width="170" height="18" fill="url(#scanGlow)"
            className={anim}
            style={{ animation: 'upload-scan 3.5s ease-in-out infinite' }}
          />
        </g>
      )}

      {/* corner brackets */}
      {[
        { x: 28, y: 20, d: 'M28 32 L28 20 L40 20' },
        { x: 200, y: 16, d: 'M188 16 L200 16 L200 28' },
        { x: 203, y: 152, d: 'M203 140 L203 152 L191 152' },
        { x: 33, y: 156, d: 'M45 156 L33 156 L33 144' },
      ].map(({ x, y, d }, i) => (
        <g key={i}>
          {!reduceMotion && (
            <circle
              cx={x} cy={y} r="4" fill="none" stroke="var(--color-pocket)" strokeWidth="1"
              className={anim}
              style={{
                transformOrigin: `${x}px ${y}px`,
                animation: `upload-pulse 2s ${i * 0.5}s ease-out infinite`,
              }}
            />
          )}
          <path d={d} stroke="var(--color-pocket)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" opacity="0.8" />
          <circle cx={x} cy={y} r="2" fill="var(--color-pocket)" />
        </g>
      ))}

      {/* phone */}
      <g
        className={anim}
        style={!reduceMotion ? { animation: 'upload-phone-bob 4s ease-in-out infinite' } : undefined}
      >
        <rect x="228" y="28" width="34" height="56" rx="5" fill="#2b3230" stroke="#46524d" strokeWidth="1" />
        <rect x="232" y="34" width="26" height="40" rx="2" fill="#232a28" />
        <circle cx="245" cy="54" r="9" fill="none" stroke="#46524d" strokeWidth="1" />
        <circle
          cx="245" cy="54" r="6" fill="var(--color-pocket)"
          className={anim}
          style={!reduceMotion
            ? { animation: 'upload-lens-glow 2s ease-in-out infinite' }
            : { opacity: 0.15 }
          }
        />
        <circle cx="245" cy="54" r="3.5" fill="var(--color-pocket)" opacity="0.35" />
        <circle cx="245" cy="54" r="1.5" fill="var(--color-pocket)" opacity="0.8" />
        <circle cx="245" cy="78" r="2.5" fill="none" stroke="#46524d" strokeWidth="0.8" />
      </g>

      {/* dashed line from phone to scene */}
      <path
        d="M245 90 L245 92 Q245 102 238 108 L180 138"
        stroke="var(--color-pocket)" strokeWidth="1" strokeDasharray="3 3" opacity="0.3"
        className={anim}
        style={!reduceMotion ? { animation: 'upload-dash-march 1.5s linear infinite' } : undefined}
      />
      <circle cx="178" cy="139" r="2" fill="var(--color-pocket)" opacity="0.3" />
    </svg>
  )
}

const PRIMARY_ACTION = 'btn-primary h-11 px-5 text-sm'
const SECONDARY_ACTION = 'btn-secondary h-11 px-5 text-sm'

interface Props {
  onUpload: (file: File) => void
  // offered only where camera capture is switched on
  onCaptureRequest?: () => void
  disabled?: boolean
  uploading?: boolean
  // one row instead of the illustrated introduction, once there is a library below
  compact?: boolean
}

export function ImageUploader({ onUpload, onCaptureRequest, disabled, uploading, compact }: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)
  const reduceMotion = useReducedMotion()

  function openFilePicker() {
    if (!disabled) fileInputRef.current?.click()
  }

  function handleClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement
    if (target.closest('button,input')) return
    openFilePicker()
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file && !disabled) onUpload(file)
    e.target.value = ''
  }

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault()
    if (!disabled) setIsDragging(true)
  }

  function handleDragLeave(e: React.DragEvent) {
    e.preventDefault()
    setIsDragging(false)
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    setIsDragging(false)
    if (disabled) return
    const file = e.dataTransfer.files?.[0]
    if (file && file.type.startsWith('image/')) onUpload(file)
  }

  const actions = onCaptureRequest ? (
    <>
      <button type="button" onClick={onCaptureRequest} disabled={disabled} className={PRIMARY_ACTION}>
        <Camera className="w-4 h-4" />
        Take photo
      </button>
      <button type="button" onClick={openFilePicker} className={SECONDARY_ACTION}>
        <Upload className="w-4 h-4" />
        Upload file
      </button>
    </>
  ) : (
    <button type="button" onClick={openFilePicker} className={PRIMARY_ACTION}>
      <Upload className="w-4 h-4" />
      Upload photo
    </button>
  )

  const status = isDragging ? 'Drop the image here' : uploading ? 'Uploading...' : null

  return (
    <div
      onClick={handleClick}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`
        rounded-xl border-2 border-dashed transition-colors duration-150
        ${compact ? 'px-4 py-3 sm:px-5' : 'px-6 py-8 sm:px-10'}
        ${isDragging ? 'border-accent bg-accent-muted' : 'border-border-subtle bg-surface hover:border-accent'}
        ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}
      `}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onClick={(e) => e.stopPropagation()}
        onChange={handleChange}
        className="hidden"
      />
      {compact ? (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="text-md font-semibold">Trace more tools</h1>
            <p role="status" className="flex items-center gap-1.5 text-xs text-text-secondary">
              {uploading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {status ?? 'Take the photo from straight above, with all four paper corners in view.'}
            </p>
          </div>
          <div className="flex w-full gap-2 sm:w-auto [&>button]:flex-1">{actions}</div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-6 sm:flex-row sm:gap-12">
          <div className="w-full max-w-sm flex-shrink-0 sm:w-80">
            <UploadIllustration reduceMotion={reduceMotion} />
          </div>
          <div className="max-w-prose">
            <h1 className="text-2xl font-bold">Photograph your tools on a sheet of paper</h1>
            <p className="mt-2 text-md text-text-secondary">
              Lay them on A4, Letter, A3 or Tabloid paper and take the photo from straight above.
              Tools can hang over the edges, but all four paper corners must be visible.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">{actions}</div>
            <p role="status" className="mt-3 flex min-h-5 items-center gap-1.5 text-sm text-text-secondary">
              {uploading && <Loader2 className="h-4 w-4 animate-spin" />}
              {status}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
