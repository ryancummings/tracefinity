'use client'

import { X } from 'lucide-react'
import { PhotoIllustration, CornersIllustration, TraceIllustration, OrganiseIllustration } from './OnboardingIllustrations'

interface Props {
  open: boolean
  onClose: () => void
}

const STEPS = [
  { Illustration: PhotoIllustration, label: '1. Photograph', caption: 'Place your tools on a sheet of A4, Letter, A3, or Tabloid paper and take a photo from above.' },
  { Illustration: CornersIllustration, label: '2. Adjust corners', caption: 'Drag the corner handles to match the paper edges. This gives us the scale.' },
  { Illustration: TraceIllustration, label: '3. Trace', caption: 'AI generates a silhouette mask and traces the tool outlines automatically.' },
  { Illustration: OrganiseIllustration, label: '4. Organise & export', caption: 'Arrange tools in a gridfinity bin layout and download the STL for 3D printing.' },
]

export function HowItWorksSteps({ columns = 'sm:grid-cols-2 lg:grid-cols-4' }: { columns?: string }) {
  return (
    <ol className={`grid gap-x-4 gap-y-6 ${columns}`}>
      {STEPS.map(({ Illustration, label, caption }) => (
        <li key={label}>
          <div className="overflow-hidden rounded-lg bg-inset p-3">
            <Illustration />
          </div>
          <p className="mt-2 text-sm font-semibold">{label}</p>
          <p className="text-xs text-text-secondary">{caption}</p>
        </li>
      ))}
    </ol>
  )
}

export function GuidedTour({ open, onClose }: Props) {
  if (!open) return null

  return (
    <div role="dialog" aria-modal="true" aria-label="How it works" className="fixed inset-0 z-[100] flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative bg-surface border border-border rounded-lg shadow-pop max-w-xl w-full mx-4 p-5 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">How it works</h2>
          <button onClick={onClose} aria-label="Close" className="btn-icon">
            <X className="h-4 w-4" />
          </button>
        </div>
        <HowItWorksSteps columns="sm:grid-cols-2" />
        <div className="mt-4 flex justify-end">
          <button onClick={onClose} className="btn-primary h-10 px-4 text-sm">
            Got it
          </button>
        </div>
      </div>
    </div>
  )
}
