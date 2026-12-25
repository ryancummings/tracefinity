'use client'

import type { ReactNode } from 'react'
import { ToolPocket } from '@/components/ToolPocket'
import { getImageUrl } from '@/lib/api'
import { toolSizeLabel } from '@/lib/geometry'
import type { ToolSummary } from '@/types'

type ThumbnailSize = 'sm' | 'md'

const thumbnailClasses: Record<ThumbnailSize, string> = {
  sm: 'h-9 w-9 rounded',
  md: 'h-16 w-16 rounded-md',
}

export function ToolSummaryItem({ tool, size = 'md', className = '', children }: {
  tool: ToolSummary
  size?: ThumbnailSize
  className?: string
  children?: ReactNode
}) {
  const plainThumbnail = !tool.image_context && tool.thumbnail_url

  return (
    <span className={`flex min-w-0 items-center gap-3 ${className}`}>
      <span className={`foam relative flex-shrink-0 overflow-hidden ${thumbnailClasses[size]}`}>
        {plainThumbnail ? (
          <img src={getImageUrl(plainThumbnail)} alt="" className="absolute inset-0 h-full w-full object-contain p-1" />
        ) : (
          <ToolPocket points={tool.points} interiorRings={tool.interior_rings} image={tool.image_context} className="absolute inset-0 h-full w-full p-1" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-text-primary ${size === 'sm' ? 'text-xs' : 'text-sm font-semibold'}`} title={tool.name}>
          {tool.name}
        </span>
        <span className="block text-2xs tabular-nums text-text-secondary">{toolSizeLabel(tool.points)}</span>
        {children}
      </span>
    </span>
  )
}

export function ToolSummaryButton({ tool, onClick }: {
  tool: ToolSummary
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className="flex w-full cursor-pointer items-center rounded p-1 text-left transition-colors hover:bg-hover"
    >
      <ToolSummaryItem tool={tool} size="sm" />
    </button>
  )
}
