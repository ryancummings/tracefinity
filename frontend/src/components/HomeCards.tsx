'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { Check, Grid3X3, Loader2, Package, Pencil, Trash2, X } from 'lucide-react'
import { BinFoam, ToolPocket } from '@/components/ToolPocket'
import { getImageUrl } from '@/lib/api'
import { toolSizeLabel } from '@/lib/geometry'
import { binLabel, projectStatusLabels } from '@/lib/projectSelectors'
import type { AffineMatrix, BinProjectSummary, BinSummary, PhotoStation, ToolSummary } from '@/types'

const ACTION = 'btn-icon touch-target relative z-10 !text-text-muted hover:!text-accent'
const DELETE = 'btn-icon touch-target relative z-10 !text-text-muted hover:!text-danger hover:!bg-danger-soft'
// the name's link covers its whole card, and the card's own buttons sit above it
const COVER_LINK = 'after:absolute after:inset-0 after:rounded-lg'

export function formatDate(iso: string | null) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

function count(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

function thumbnailRotationStyle(transform: AffineMatrix | null): React.CSSProperties | undefined {
  if (!transform) return undefined
  const [a, b, c, d] = transform
  const s = Math.sqrt(a * a + b * b)
  if (s < 1e-9) return undefined
  return {
    transform: `matrix(${a / s}, ${b / s}, ${c / s}, ${d / s}, 0, 0)`,
    transformOrigin: 'center',
  }
}

export function ToolCard({ tool, projectId, projectLabel, projectTitle, inBin, creatingBin, picked, onPick, onCreateBin, onDelete }: {
  tool: ToolSummary
  // null while cards open their tool
  picked: boolean | null
  onPick: () => void
  projectId?: string
  projectLabel: string | null
  projectTitle?: string
  inBin: boolean
  creatingBin: boolean
  onCreateBin: () => void
  onDelete: () => void
}) {
  // only tools saved before photos were kept lack the context to clip by
  const plainThumbnail = !tool.image_context && tool.thumbnail_url

  return (
    <li className={`card relative flex cursor-pointer flex-col overflow-hidden ${picked ? 'outline outline-[3px] outline-accent' : ''}`}>
      {picked !== null && (
        <button
          type="button"
          role="checkbox"
          aria-checked={picked}
          aria-label={`Select ${tool.name}`}
          onClick={onPick}
          className="absolute inset-0 z-20 cursor-pointer rounded-lg"
        >
          <span className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded border-2 ${picked ? 'border-accent bg-accent text-on-accent' : 'border-text-muted bg-surface'}`}>
            {picked && <Check className="h-4 w-4" strokeWidth={3} />}
          </span>
        </button>
      )}
      <div className="foam relative aspect-square">
        {plainThumbnail ? (
          <img
            src={getImageUrl(plainThumbnail)}
            alt=""
            className="absolute inset-0 h-full w-full object-contain p-3"
            style={thumbnailRotationStyle(tool.image_transform)}
          />
        ) : (
          <ToolPocket points={tool.points} interiorRings={tool.interior_rings} image={tool.image_context} className="absolute inset-0 h-full w-full p-3" />
        )}
      </div>
      <div className="flex flex-1 flex-col px-3 pt-2.5">
        <Link href={`/tools/${tool.id}`} className={`truncate text-sm font-semibold ${COVER_LINK}`} title={tool.name}>
          {tool.name}
        </Link>
        <p className="text-xs tabular-nums text-text-secondary">{toolSizeLabel(tool.points)}</p>
        <p className="mt-1 truncate text-2xs text-text-muted">
          {projectLabel && projectId ? (
            <Link href={`/projects/${projectId}`} className="relative z-10 hover:text-accent hover:underline" title={projectTitle}>
              {projectLabel}
            </Link>
          ) : 'Unassigned'}
        </p>
      </div>
      <div className="flex items-center justify-between pb-1 pl-3 pr-1">
        <span className={`truncate text-2xs ${projectLabel && !inBin ? 'font-medium text-warning' : 'text-text-muted'}`}>
          {projectLabel ? (inBin ? 'Placed' : 'Needs bin') : formatDate(tool.created_at)}
        </span>
        <span className="flex">
          <button onClick={onCreateBin} disabled={creatingBin} className={ACTION} title="Create bin" aria-label={`Create a bin for ${tool.name}`}>
            {creatingBin ? <Loader2 className="h-4 w-4 animate-spin" /> : <Package className="h-4 w-4" />}
          </button>
          <button onClick={onDelete} data-delete-shortcut title="Delete tool" aria-label={`Delete ${tool.name}`} className={DELETE}>
            <Trash2 className="h-4 w-4" />
          </button>
        </span>
      </div>
    </li>
  )
}

export function BinCard({ bin, projectName, onDelete }: {
  bin: BinSummary
  projectName?: string
  onDelete: () => void
}) {
  return (
    <li className="card relative flex cursor-pointer flex-col overflow-hidden">
      <div className="relative aspect-[4/3] bg-elevated">
        <BinFoam gridX={bin.grid_x} gridY={bin.grid_y} tools={bin.preview_tools} className="absolute inset-0 h-full w-full p-4" />
      </div>
      <div className="flex items-end gap-1 py-2.5 pl-3 pr-1">
        <div className="min-w-0 flex-1">
          <Link href={`/bins/${bin.id}`} className={`block truncate text-sm font-semibold ${COVER_LINK}`} title={binLabel(bin)}>
            {binLabel(bin)}
          </Link>
          <p className="text-xs tabular-nums text-text-secondary">
            {bin.grid_x} × {bin.grid_y} units, {bin.tool_count > 0 ? count(bin.tool_count, 'tool') : 'empty'}
          </p>
          <p className="mt-1 truncate text-2xs text-text-muted">
            {bin.project_id && projectName ? (
              <Link href={`/projects/${bin.project_id}`} className="relative z-10 hover:text-accent hover:underline" title={projectName}>
                {projectName}
              </Link>
            ) : formatDate(bin.created_at)}
          </p>
        </div>
        <button onClick={onDelete} data-delete-shortcut title="Delete bin" aria-label={`Delete ${bin.name || 'bin'}`} className={DELETE}>
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </li>
  )
}

export function ProjectCard({ project, onDelete }: { project: BinProjectSummary; onDelete: () => void }) {
  const placed = project.tool_count > 0 ? (project.placed_count / project.tool_count) * 100 : 0

  return (
    <li className="card relative flex cursor-pointer flex-col p-4 pb-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Link href={`/projects/${project.id}`} className={`block truncate text-md font-semibold ${COVER_LINK}`} title={project.name}>
            {project.name}
          </Link>
          <p className="text-xs text-text-secondary">
            {count(project.tool_count, 'tool')}, {count(project.bin_count, 'bin')}
            {project.status !== 'active' && `, ${projectStatusLabels[project.status].toLowerCase()}`}
          </p>
        </div>
        <button onClick={onDelete} data-delete-shortcut title="Delete project" aria-label={`Delete ${project.name}`} className={`${DELETE} -mr-2 -mt-1.5`}>
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-inset">
        <div className="h-full rounded-full bg-accent" style={{ width: `${placed}%` }} />
      </div>
      <p className="mt-1.5 flex justify-between gap-2 text-2xs text-text-muted">
        <span>{project.placed_count} placed</span>
        {project.unplaced_count > 0 && <span className="font-medium text-warning">{project.unplaced_count} need bin</span>}
      </p>
    </li>
  )
}

const PAPER_LABELS: Record<PhotoStation['paper_size'], string> = {
  a4: 'A4',
  a3: 'A3',
  letter: 'Letter',
  tabloid: 'Tabloid',
}

function StationPaperPreview({ station }: { station: PhotoStation }) {
  const imageWidth = Math.max(1, station.image_width)
  const imageHeight = Math.max(1, station.image_height)
  const imagePath = station.image_path
  const imageUrl = imagePath ? getImageUrl(`/storage/${imagePath}`) : null
  const handleRadius = Math.max(imageWidth, imageHeight) * 0.012

  return (
    <svg
      viewBox={`0 0 ${imageWidth} ${imageHeight}`}
      className="w-full h-full"
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <pattern id={`station-grid-${station.id}`} width={imageWidth / 12} height={imageHeight / 12} patternUnits="userSpaceOnUse">
          <path d={`M ${imageWidth / 12} 0 L 0 0 0 ${imageHeight / 12}`} fill="none" stroke="var(--color-foam-edge)" strokeWidth={Math.max(imageWidth, imageHeight) * 0.001} opacity="0.35" />
        </pattern>
      </defs>
      <rect x={0} y={0} width={imageWidth} height={imageHeight} fill="var(--color-foam)" />
      {imageUrl ? (
        <image
          href={imageUrl}
          x={0}
          y={0}
          width={imageWidth}
          height={imageHeight}
          preserveAspectRatio="none"
        />
      ) : (
        <rect x={0} y={0} width={imageWidth} height={imageHeight} fill={`url(#station-grid-${station.id})`} />
      )}
      <rect x={0} y={0} width={imageWidth} height={imageHeight} fill="rgba(0,0,0,0.1)" />
      {station.corners.length === 4 && (
        <polygon
          points={station.corners.map(p => `${p.x},${p.y}`).join(' ')}
          fill="rgba(255,255,255,0.08)"
          stroke="var(--canvas-line)"
          strokeWidth={Math.max(imageWidth, imageHeight) * 0.004}
        />
      )}
      {station.corners.map((corner, index) => (
        <g key={index}>
          <circle
            cx={corner.x}
            cy={corner.y}
            r={handleRadius * 0.7}
            fill="var(--canvas-line)"
            stroke="var(--canvas-line)"
            strokeWidth={Math.max(imageWidth, imageHeight) * 0.003}
            className="pointer-events-none"
          />
        </g>
      ))}
    </svg>
  )
}

export function StationCard({ station, renameValue, savingName, onRenameStart, onRenameChange, onRenameSave, onRenameCancel, onDelete }: {
  station: PhotoStation
  // null while the name is not being edited
  renameValue: string | null
  savingName: boolean
  onRenameStart: () => void
  onRenameChange: (name: string) => void
  onRenameSave: () => void
  onRenameCancel: () => void
  onDelete: () => void
}) {
  return (
    <li className="card overflow-hidden">
      <div className="foam aspect-[4/3]">
        <StationPaperPreview station={station} />
      </div>
      <div className="space-y-1 py-2.5 pl-3 pr-1">
        {renameValue !== null ? (
          <div className="flex items-center gap-1">
            <input
              aria-label="Station name"
              value={renameValue}
              onChange={(e) => onRenameChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onRenameSave()
                if (e.key === 'Escape') onRenameCancel()
              }}
              className="field h-9 min-w-0 flex-1 px-2 text-sm"
              autoFocus
            />
            <StationButton label="Save station name" title="Save name" onClick={onRenameSave} disabled={savingName || !renameValue.trim()}>
              {savingName ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            </StationButton>
            <StationButton label="Cancel station rename" title="Cancel rename" onClick={onRenameCancel}>
              <X className="h-4 w-4" />
            </StationButton>
          </div>
        ) : (
          <div className="flex items-center">
            <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={station.name}>{station.name}</p>
            <StationButton label={`Rename ${station.name}`} title="Rename station" onClick={onRenameStart}>
              <Pencil className="h-4 w-4" />
            </StationButton>
            <Link href={`/stations/${station.id}/corners`} className={ACTION} title="Edit corners" aria-label={`Edit corners for ${station.name}`}>
              <Grid3X3 className="h-4 w-4" />
            </Link>
            <button onClick={onDelete} data-delete-shortcut className={DELETE} title="Delete station" aria-label={`Delete ${station.name}`}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        )}
        <p className="text-xs tabular-nums text-text-secondary">
          {PAPER_LABELS[station.paper_size]} paper, {station.image_width} × {station.image_height} px
        </p>
        <p className="text-2xs text-text-muted">
          {station.last_used_at ? `Used ${formatDate(station.last_used_at)}` : `Saved ${formatDate(station.created_at)}`}
          {station.updated_at && `, updated ${formatDate(station.updated_at)}`}
        </p>
        {!station.image_path && <p className="text-2xs text-warning">Photo unavailable. Edit uses a grid preview.</p>}
      </div>
    </li>
  )
}

function StationButton({ label, title, onClick, disabled, children }: {
  label: string
  title: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`${ACTION} disabled:opacity-50`} title={title} aria-label={label}>
      {children}
    </button>
  )
}

export function CardSkeletons() {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6" aria-label="Loading your library">
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i} className="panel overflow-hidden rounded-lg">
          <div className="skeleton aspect-square" />
          <div className="space-y-2 p-3">
            <div className="skeleton h-3.5 w-3/4 rounded-sm" />
            <div className="skeleton h-3 w-1/2 rounded-sm" />
          </div>
        </li>
      ))}
    </ul>
  )
}
