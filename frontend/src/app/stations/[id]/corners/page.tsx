'use client'

import { useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { Alert } from '@/components/Alert'
import { CornersHint } from '@/components/OnboardingIllustrations'
import { PaperCornerEditor } from '@/components/PaperCornerEditor'
import { StepBar } from '@/components/StepBar'
import { getImageUrl, getPhotoStation, updatePhotoStation } from '@/lib/api'
import type { PaperSize, PhotoStation, Point } from '@/types'
import { PAPER_SIZE_OPTIONS } from '@/lib/settings'

const STEPS = ['Stations', 'Corners']

function fallbackStationImage(station: PhotoStation): string {
  const width = Math.max(1, station.image_width)
  const height = Math.max(1, station.image_height)
  const gridW = width / 12
  const gridH = height / 12
  const stroke = Math.max(width, height) * 0.001
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect width="${width}" height="${height}" fill="#18181b"/>
      <defs>
        <pattern id="grid" width="${gridW}" height="${gridH}" patternUnits="userSpaceOnUse">
          <path d="M ${gridW} 0 L 0 0 0 ${gridH}" fill="none" stroke="#3f3f46" stroke-width="${stroke}" opacity="0.7"/>
        </pattern>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#grid)"/>
    </svg>
  `
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export default function StationCornersPage() {
  const params = useParams()
  const router = useRouter()
  const stationId = params.id as string
  const [station, setStation] = useState<PhotoStation | null>(null)
  const [paperSize, setPaperSize] = useState<PaperSize>('a4')
  const [corners, setCorners] = useState<Point[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // the page stays mounted when the address names another station
  const [prevStationId, setPrevStationId] = useState(stationId)
  if (stationId !== prevStationId) {
    setPrevStationId(stationId)
    setLoading(true)
    setError(null)
  }

  useEffect(() => {
    let cancelled = false

    getPhotoStation(stationId)
      .then((found) => {
        if (cancelled) return
        setStation(found)
        setPaperSize(found.paper_size)
        setCorners(found.corners.map((point) => ({ ...point })))
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'failed to load station')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => { cancelled = true }
  }, [stationId])

  const imageUrl = useMemo(() => {
    if (!station) return ''
    const imagePath = station.image_path
    return imagePath ? getImageUrl(`/storage/${imagePath}`) : fallbackStationImage(station)
  }, [station])

  async function handleSave() {
    if (!station) return
    setSaving(true)
    setError(null)
    try {
      await updatePhotoStation(station.id, {
        paper_size: paperSize,
        corners,
      })
      router.push('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to update station')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="h-[calc(100dvh-var(--app-header-height))] flex flex-col w-full">
      <StepBar
        steps={STEPS}
        current={1}
        onStepClick={(index) => {
          if (index === 0) router.push('/')
        }}
      />

      <div className="flex min-h-0 flex-1 flex-col-reverse md:flex-row">
        <div className="flex max-h-[42%] flex-shrink-0 flex-col border-border bg-surface max-md:border-t md:max-h-none md:w-72 md:border-r">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 scrollbar-thin">
            <div>
              <h3 className="mb-2 text-lg font-semibold">
                Adjust Corners
              </h3>
              <div className="space-y-3">
                <div className="max-md:hidden"><CornersHint /></div>
                <p className="text-xs text-text-secondary">
                  Drag the corner handles to match the paper edges.
                </p>

                <div>
                  <span className="text-xs text-text-primary">Paper Size</span>
                  <div className="mt-1.5 grid w-full grid-cols-4 gap-0.5 rounded-lg bg-inset p-0.5 md:grid-cols-2">
                    {PAPER_SIZE_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setPaperSize(option.value)}
                        className={`h-8 cursor-pointer whitespace-nowrap rounded px-2 text-xs font-medium coarse:h-10 ${
                          paperSize === option.value
                            ? 'bg-surface text-text-primary ring-1 ring-accent'
                            : 'text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>

                {station && !station.image_path && (
                  <p className="text-xs leading-snug text-warning">
                    Station photo unavailable; showing a grid.
                  </p>
                )}
              </div>
            </div>

            {error && <Alert variant="error">{error}</Alert>}
          </div>

          <div className="flex flex-shrink-0 gap-2 border-t border-border p-3 md:flex-col">
            <button
              type="button"
              onClick={handleSave}
              disabled={!station || loading || saving || corners.length !== 4}
              className="btn-primary h-11 w-full px-3 text-sm"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {saving ? 'Saving...' : 'Save Station'}
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 bg-base overflow-hidden p-3">
          {loading ? (
            <div className="w-full h-full flex items-center justify-center text-text-muted">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : station && imageUrl ? (
            <PaperCornerEditor
              imageUrl={imageUrl}
              corners={corners}
              onCornersChange={setCorners}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-sm text-text-muted">
              Station unavailable.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
