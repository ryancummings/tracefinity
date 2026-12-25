'use client'

import { Alert } from '@/components/Alert'
import { OptionalNumber } from '@/components/OptionalNumber'
import type { HeightPreview, Polygon } from '@/types'

// bounds the backend accepts
export const MAX_HEIGHT_MM = 300
const MIN_DISTANCE_CM = 10
const MAX_DISTANCE_CM = 1000

interface Props {
  polygons: Polygon[]
  preview: HeightPreview | null
  error: string | null
  onHeightChange: (polygonId: string, heightMm: number | null) => void
  onDistanceChange: (distanceMm: number | null) => void
}

export function ToolHeightPanel({ polygons, preview, error, onHeightChange, onDistanceChange }: Props) {
  const anyHeight = polygons.some((p) => p.height_mm)
  const distance = preview?.camera_distance_mm ?? null
  const entered = preview?.camera_distance_source === 'entered'
  const missingDistance = anyHeight && preview !== null && distance === null && !preview.error
  const problem = error ?? preview?.error

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Tool height</h3>
      <p className="text-xs text-text-secondary">
        Thick tools trace too big. Enter how far the top edge is above the paper. For a round handle, enter half its thickness.
      </p>

      <div className="space-y-1.5">
        {polygons.map((poly) => {
          const size = poly.height_mm ? preview?.sizes_mm[poly.id] : undefined
          return (
            <div key={poly.id} className="text-xs">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{poly.label}</span>
                <OptionalNumber
                  label={`Height of ${poly.label} in mm`}
                  value={poly.height_mm ?? null}
                  placeholder="flat"
                  min={0.1}
                  max={MAX_HEIGHT_MM}
                  onCommit={(value) => onHeightChange(poly.id, value)}
                />
                <span className="w-5 text-text-muted">mm</span>
              </div>
              {size && (
                <p className="text-2xs tabular-nums text-text-secondary">
                  Saves as {size[0].toFixed(1)} × {size[1].toFixed(1)} mm
                </p>
              )}
            </div>
          )
        })}
      </div>

      <div className="border-t border-border pt-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1">Camera distance</span>
          <OptionalNumber
            label="Camera distance in cm"
            value={entered && distance !== null ? Math.round(distance / 10) : null}
            placeholder={distance !== null ? String(Math.round(distance / 10)) : ''}
            min={MIN_DISTANCE_CM}
            max={MAX_DISTANCE_CM}
            onCommit={(value) => onDistanceChange(value === null ? null : value * 10)}
          />
          <span className="w-5 text-text-muted">cm</span>
        </div>
        {preview && !missingDistance && !preview.error && (
          <p className="mt-1 text-2xs tabular-nums text-text-secondary">
            {entered
              ? 'Entered by you. Clear it to use the photo’s lens data.'
              : distance !== null
                ? 'Worked out from the photo’s lens data. Type over it if it looks wrong.'
                : 'This photo has no lens data.'}
          </p>
        )}
      </div>

      {missingDistance && (
        <Alert variant="warning">
          This photo has no lens data. Enter how far the camera was from the paper to use tool heights.
        </Alert>
      )}
      {problem && <Alert variant="error">{problem}</Alert>}
    </section>
  )
}
