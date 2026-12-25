import { useCallback, useEffect, useRef, useState } from 'react'
import { previewHeights, setCameraDistance } from '@/lib/api'
import type { HeightPreview, Polygon } from '@/types'

const PREVIEW_DELAY_MS = 200

/**
 * The outlines as they will be saved once corrected for tool height. The
 * backend does the geometry, so the preview and the saved tool agree.
 * `photoKey` changes when the photo is corrected again.
 */
export function useHeightPreview(sessionId: string, polygons: Polygon[], enabled: boolean, photoKey: string) {
  const [preview, setPreview] = useState<HeightPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  // bumped after a new camera distance is stored, to preview again
  const [revision, setRevision] = useState(0)
  const requestRef = useRef(0)
  const distanceSaveRef = useRef<Promise<void>>(Promise.resolve())

  // only outlines with a height matter, so editing the others asks nothing
  const tall = polygons.filter((p) => p.height_mm)
  const payload = JSON.stringify(tall)

  useEffect(() => {
    if (!enabled) return
    const request = ++requestRef.current
    const timer = setTimeout(async () => {
      try {
        const result = await previewHeights(sessionId, JSON.parse(payload) as Polygon[])
        if (request !== requestRef.current) return
        setPreview(result)
        setError(null)
      } catch (err) {
        if (request !== requestRef.current) return
        setPreview(null)
        setError(err instanceof Error ? err.message : 'failed to preview the height correction')
      }
    }, PREVIEW_DELAY_MS)
    return () => {
      clearTimeout(timer)
      requestRef.current += 1
    }
  }, [sessionId, payload, enabled, photoKey, revision])

  const setDistance = useCallback((distanceMm: number | null) => {
    // one at a time, so the last distance typed is the one that stays
    distanceSaveRef.current = distanceSaveRef.current.then(async () => {
      try {
        await setCameraDistance(sessionId, distanceMm)
        setError(null)
        setRevision((r) => r + 1)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to save the camera distance')
      }
    })
  }, [sessionId])

  /** resolves once a distance typed just before saving has been stored */
  const distanceSaved = useCallback(() => distanceSaveRef.current, [])

  return { preview, error, setDistance, distanceSaved }
}
