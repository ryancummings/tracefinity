'use client'

import { useId } from 'react'
import { getImageUrl } from '@/lib/api'
import { GRID_UNIT } from '@/lib/constants'
import { polygonBounds } from '@/lib/geometry'
import { polygonPathData } from '@/lib/svg'
import type { BinPreviewTool, Point, ToolImageContext } from '@/types'

const EVEN_ODD = 'evenodd'

/** A tool lying in its own cutout: its photo clipped to the outline, or an empty pocket without one. */
export function ToolPocket({ points, interiorRings, image, className = 'w-full h-full' }: {
  points: Point[]
  interiorRings?: Point[][]
  image?: ToolImageContext | null
  className?: string
}) {
  const clipId = `pocket-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const bounds = polygonBounds(points)
  if (!bounds) return null

  const size = Math.max(bounds.width, bounds.height)
  const ring = size * 0.022
  const pad = size * 0.05
  const path = polygonPathData(points, interiorRings)

  return (
    <svg
      viewBox={`${bounds.minX - pad} ${bounds.minY - pad} ${bounds.width + pad * 2} ${bounds.height + pad * 2}`}
      className={className}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      <path
        d={path}
        fill="var(--color-pocket)"
        fillRule={EVEN_ODD}
        stroke="var(--color-pocket)"
        strokeWidth={ring * 2}
        strokeLinejoin="round"
      />
      {image && (
        <>
          <clipPath id={clipId}>
            <path d={path} clipRule={EVEN_ODD} />
          </clipPath>
          <g clipPath={`url(#${clipId})`}>
            <image
              href={getImageUrl(image.image_url)}
              width={image.image_width}
              height={image.image_height}
              transform={`matrix(${image.transform.join(' ')})`}
              preserveAspectRatio="none"
            />
          </g>
        </>
      )}
    </svg>
  )
}

/** A bin from above: a slab of foam with its grid lines and a pocket for every tool. */
export function BinFoam({ gridX, gridY, tools, className = 'w-full h-full' }: {
  gridX: number
  gridY: number
  tools: BinPreviewTool[]
  className?: string
}) {
  const width = gridX * GRID_UNIT
  const height = gridY * GRID_UNIT

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={className} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <rect width={width} height={height} rx={4} fill="var(--color-foam)" />
      {Array.from({ length: Math.max(0, Math.ceil(gridX) - 1) }, (_, i) => (
        <line key={`v${i}`} x1={(i + 1) * GRID_UNIT} x2={(i + 1) * GRID_UNIT} y1={0} y2={height} stroke="var(--color-foam-grid)" />
      ))}
      {Array.from({ length: Math.max(0, Math.ceil(gridY) - 1) }, (_, i) => (
        <line key={`h${i}`} x1={0} x2={width} y1={(i + 1) * GRID_UNIT} y2={(i + 1) * GRID_UNIT} stroke="var(--color-foam-grid)" />
      ))}
      {tools.map((tool, i) => (
        <path key={i} d={polygonPathData(tool.points, tool.interior_rings)} fill="var(--color-pocket)" fillRule={EVEN_ODD} />
      ))}
    </svg>
  )
}
