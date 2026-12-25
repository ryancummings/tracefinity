'use client'

import { useState, useEffect, useMemo } from 'react'
import { Loader2 } from 'lucide-react'
import { getProject, listTools } from '@/lib/api'
import type { BinProject, ToolSummary, PlacedTool } from '@/types'
import { getTool } from '@/lib/api'
import { ToolPocket } from '@/components/ToolPocket'
import { SearchField } from '@/components/SearchField'
import { toolSizeLabel } from '@/lib/geometry'

interface Props {
  onAddTool: (tool: PlacedTool) => void
  binWidthMm: number
  binHeightMm: number
  projectId?: string | null
  currentToolIds?: string[]
}

function newPlacedToolId(): string {
  return `pt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
}

export function ToolBrowser({ onAddTool, binWidthMm, binHeightMm, projectId, currentToolIds = [] }: Props) {
  const [tools, setTools] = useState<ToolSummary[]>([])
  const [project, setProject] = useState<BinProject | null>(null)
  const [loading, setLoading] = useState(true)
  const [adding, setAdding] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [showPlaced, setShowPlaced] = useState(false)

  const projectToolIds = useMemo(() => new Set(project?.tool_ids || []), [project])
  const placedToolIds = useMemo(() => {
    return new Set([...(project?.placed_tool_ids || []), ...currentToolIds])
  }, [project, currentToolIds])

  const visibleTools = useMemo(() => {
    let list = projectId ? tools.filter(tool => projectToolIds.has(tool.id)) : tools
    if (projectId && !showPlaced) list = list.filter(tool => !placedToolIds.has(tool.id))
    return list
  }, [tools, projectId, projectToolIds, placedToolIds, showPlaced])

  const filtered = useMemo(() => {
    if (!search.trim()) return visibleTools
    const q = search.toLowerCase()
    return visibleTools.filter(t => t.name.toLowerCase().includes(q))
  }, [visibleTools, search])

  const [prevProjectId, setPrevProjectId] = useState(projectId)
  if (projectId !== prevProjectId) {
    setPrevProjectId(projectId)
    setLoading(true)
  }

  useEffect(() => {
    Promise.all([
      listTools(),
      projectId ? getProject(projectId).catch(() => null) : Promise.resolve(null),
    ])
      .then(([toolList, projectData]) => {
        setTools(toolList)
        setProject(projectData)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [projectId])

  async function handleAdd(toolSummary: ToolSummary) {
    setAdding(toolSummary.id)
    try {
      const tool = await getTool(toolSummary.id)
      const pts = tool.points

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      for (const p of pts) {
        minX = Math.min(minX, p.x)
        minY = Math.min(minY, p.y)
        maxX = Math.max(maxX, p.x)
        maxY = Math.max(maxY, p.y)
      }
      const toolCx = (minX + maxX) / 2
      const toolCy = (minY + maxY) / 2
      const binCx = binWidthMm / 2
      const binCy = binHeightMm / 2
      const dx = binCx - toolCx
      const dy = binCy - toolCy

      const placed: PlacedTool = {
        id: newPlacedToolId(),
        tool_id: tool.id,
        name: tool.name,
        points: pts.map(p => ({ x: p.x + dx, y: p.y + dy })),
        finger_holes: tool.finger_holes.map(fh => ({ ...fh, x: fh.x + dx, y: fh.y + dy })),
        interior_rings: (tool.interior_rings ?? []).map(ring =>
          ring.map(p => ({ x: p.x + dx, y: p.y + dy }))
        ),
        rotation: 0,
      }
      onAddTool(placed)
    } catch {
      // ignore
    } finally {
      setAdding(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-text-muted text-xs py-4 justify-center">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        Loading tools...
      </div>
    )
  }

  if (tools.length === 0) {
    return (
      <p className="text-xs text-text-muted py-4 text-center">
        No tools in library yet. Upload and trace tools first.
      </p>
    )
  }

  const thumbnail = (tool: ToolSummary) => (
    <span className="foam relative block h-14 p-1.5 max-lg:h-24">
      {adding === tool.id ? (
        <Loader2 className="absolute inset-0 m-auto h-4 w-4 animate-spin" />
      ) : (
        <ToolPocket points={tool.points} interiorRings={tool.interior_rings} image={tool.image_context} className="absolute inset-0 h-full w-full p-1.5" />
      )}
      {placedToolIds.has(tool.id) && (
        <span className="absolute left-1 top-1 rounded-sm bg-photo-chip px-1 text-2xs font-medium text-photo-chip-text">Placed</span>
      )}
    </span>
  )

  return (
    <div className="space-y-2">
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">Add a tool</h2>
        <span className="text-xs tabular-nums text-text-muted">{visibleTools.length}</span>
        {projectId && (
          <button
            onClick={() => setShowPlaced(prev => !prev)}
            className="btn-secondary h-8 px-2.5 text-2xs"
            title="Show project tools already placed in bins."
          >
            {showPlaced ? 'Hide placed' : 'Show placed'}
          </button>
        )}
        {tools.length > 4 && (
          <SearchField label="Search tools" value={search} onChange={setSearch} className="ml-auto w-48 max-lg:w-full" />
        )}
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-thin max-lg:grid max-lg:grid-cols-2 max-lg:pb-4 sm:max-lg:grid-cols-4">
        {filtered.map(tool => (
          <button
            key={tool.id}
            onClick={() => handleAdd(tool)}
            disabled={adding === tool.id}
            title={`Add ${tool.name}`}
            className="card w-32 flex-shrink-0 cursor-pointer overflow-hidden text-left max-lg:w-auto"
          >
            {thumbnail(tool)}
            <span className="block truncate px-2 pt-1 text-2xs font-medium">{tool.name}</span>
            <span className="block px-2 pb-1 text-2xs tabular-nums text-text-muted">{toolSizeLabel(tool.points)}</span>
          </button>
        ))}
        {filtered.length === 0 && (search || projectId) && (
          <span className="flex-shrink-0 py-2 text-xs text-text-muted">{search ? 'No matches' : 'No unplaced project tools'}</span>
        )}
      </div>
    </div>
  )
}
