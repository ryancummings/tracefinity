'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { Box, Download, Folder, Loader2 } from 'lucide-react'
import { getTool, updateTool, autoRotateTool, getToolSvgUrl, getImageUrl, listProjects } from '@/lib/api'
import { useDebouncedSave } from '@/hooks/useDebouncedSave'
import { useProjectSource } from '@/hooks/useProjectSource'
import { TOOL_THICKNESS_MAX } from '@/lib/stacking'
import { projectNameMap } from '@/lib/projectSelectors'
import { ToolEditor } from '@/components/ToolEditor'
import { ToolShapeDialog } from '@/components/ToolShapeDialog'
import { Alert } from '@/components/Alert'
import { Breadcrumb } from '@/components/Breadcrumb'
import { OptionalNumber } from '@/components/OptionalNumber'
import { EditorNavigation } from '@/components/EditorNavigation'
import type { Tool, Point, FingerHole, AffineMatrix, BinProjectSummary } from '@/types'

const UNMOVED: AffineMatrix = [1, 0, 0, 1, 0, 0]

const outlineTransformOf = (tool: Tool) => tool.image_context?.transform ?? tool.source_image_transform ?? UNMOVED

export default function ToolPage() {
  const params = useParams()
  const toolId = params.id as string
  const projectSource = useProjectSource('Tools')

  const [tool, setTool] = useState<Tool | null>(null)
  const [projects, setProjects] = useState<BinProjectSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [autoRotating, setAutoRotating] = useState(false)
  const [sourceImageHidden, setSourceImageHidden] = useState(false)
  const [sourceImageOpacity, setSourceImageOpacity] = useState(0.45)

  const [shapeOpen, setShapeOpen] = useState(false)

  const imageContext = tool?.image_context
  const sourceImageContext = useMemo(
    () => imageContext
      ? { ...imageContext, image_url: getImageUrl(imageContext.image_url) }
      : null,
    [imageContext]
  )

  const handleImageTransformChange = useCallback((transform: AffineMatrix) => {
    setTool(prev => prev && {
      ...prev,
      source_image_transform: transform,
      image_context: prev.image_context && { ...prev.image_context, transform },
    })
  }, [])

  // a hidden photo stays hidden when an edit moves it with the outline
  const showSourceImage = Boolean(sourceImageContext) && !sourceImageHidden

  useEffect(() => {
    async function load() {
      try {
        const [t, p] = await Promise.all([getTool(toolId), listProjects().catch(() => [])])
        setTool(t)
        setProjects(p)
        setName(t.name)
      } catch {
        setError('Tool not found')
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [toolId])

  const { pending, saving, saved, error: saveError, saveCount, flush } = useDebouncedSave(
    async () => {
      if (!tool) return
      await updateTool(toolId, {
        name,
        points: tool.points,
        finger_holes: tool.finger_holes,
        interior_rings: tool.interior_rings,
        smoothed: tool.smoothed,
        smooth_level: tool.smooth_level,
        height_mm: tool.height_mm,
        // sent without a photo too: the pocket floor's shape follows it
        source_image_transform: outlineTransformOf(tool),
      })
    },
    [tool, name, toolId],
    150,
    { skipInitial: true, enabled: tool !== null }
  )

  const handlePointsChange = useCallback((points: Point[]) => {
    setTool(prev => prev ? { ...prev, points } : null)
  }, [])

  const handleFingerHolesChange = useCallback((finger_holes: FingerHole[]) => {
    setTool(prev => prev ? { ...prev, finger_holes } : null)
  }, [])

  const handleSmoothedChange = useCallback((smoothed: boolean) => {
    setTool(prev => prev ? { ...prev, smoothed } : null)
  }, [])

  const handleSmoothLevelChange = useCallback((smooth_level: number) => {
    setTool(prev => prev ? { ...prev, smooth_level } : null)
  }, [])

  const handleInteriorRingsChange = useCallback((interior_rings: Point[][]) => {
    setTool(prev => prev ? { ...prev, interior_rings } : null)
  }, [])

  const handleThicknessChange = useCallback((height_mm: number | null) => {
    setTool(prev => prev ? { ...prev, height_mm } : null)
  }, [])

  // fetches the optimal angle only; ToolEditor applies it so the outline,
  // photo transform and undo history change as one operation
  const handleAutoRotate = useCallback(async (): Promise<number | null> => {
    if (!tool || autoRotating) return null
    setAutoRotating(true)
    try {
      const { angle } = await autoRotateTool(toolId)
      return angle
    } catch (err) {
      console.error('auto-rotate failed:', err)
      setError(err instanceof Error ? err.message : 'Auto-rotate failed')
      return null
    } finally {
      setAutoRotating(false)
    }
  }, [tool, toolId, autoRotating])

  const projectNameById = useMemo(() => projectNameMap(projects), [projects])
  const toolProjects = useMemo(() => {
    if (!tool) return []
    const projectById = new Map(projects.map(project => [project.id, project]))
    return tool.project_ids.map(projectId => {
      const project = projectById.get(projectId)
      return {
        id: projectId,
        name: project?.name || projectNameById.get(projectId) || 'Project',
        toolCount: project?.tool_count,
        binCount: project?.bin_count,
      }
    })
  }, [tool, projects, projectNameById])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 gap-2 text-text-muted">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading tool...</span>
      </div>
    )
  }

  if (error || !tool) {
    return (
      <div className="max-w-md mx-auto py-12">
        <Alert variant="error">{error || 'Tool not found'}</Alert>
      </div>
    )
  }

  return (
    <div className="flex h-[calc(100dvh-var(--app-header-height))] flex-col">
      <div className="flex min-h-12 flex-shrink-0 flex-wrap items-center gap-x-3 border-b border-border bg-surface px-2 py-1 lg:px-3">
        <EditorNavigation href={projectSource.rootHref} label={projectSource.projectId ? 'Back to project' : 'Back to dashboard'} pending={pending} saving={saving} saved={saved} error={saveError}>
          <Breadcrumb segments={[
            { label: projectSource.rootLabel, href: projectSource.rootHref },
            { label: name || 'Untitled', editable: true, onEdit: (v) => setName(v) },
          ]} />
        </EditorNavigation>
        <nav aria-label="Projects" className="flex min-w-0 items-center gap-1.5 text-xs text-text-muted max-lg:order-last max-lg:w-full max-lg:pb-1 max-lg:pl-3 lg:max-w-[40%]">
          <Folder className="h-4 w-4 flex-shrink-0" />
          {toolProjects.length > 0 ? (
            <span className="truncate">
              {toolProjects.map((project, i) => (
                <span key={project.id}>
                  {i > 0 && ', '}
                  <Link
                    href={`/projects/${project.id}`}
                    className="font-medium text-text-secondary hover:text-accent hover:underline"
                    title={project.toolCount !== undefined && project.binCount !== undefined
                      ? `${project.toolCount} tool${project.toolCount !== 1 ? 's' : ''}, ${project.binCount} bin${project.binCount !== 1 ? 's' : ''}`
                      : undefined}
                  >
                    {project.name}
                  </Link>
                </span>
              ))}
            </span>
          ) : 'No projects assigned'}
        </nav>
        <div className="flex flex-shrink-0 items-center gap-2 text-xs max-lg:order-last max-lg:w-full max-lg:justify-between max-lg:pb-1 max-lg:pl-3" title="From the table to the tool's highest point, lying as in the photo. Used to check whether bins can stack.">
          <span>Thickness (mm)<span className="ml-1.5 text-text-secondary lg:hidden">table to highest point</span></span>
          <OptionalNumber label="Tool thickness in mm, from the table to its highest point" value={tool.height_mm} placeholder="?" min={0.1} max={TOOL_THICKNESS_MAX} onCommit={handleThicknessChange} />
        </div>
        <button onClick={() => setShapeOpen(true)} className="btn-secondary h-9 flex-shrink-0 px-3 text-xs">
          <Box className="h-4 w-4" />
          {tool.shape ? 'Floor: shaped' : 'Floor: flat'}
        </button>
        <a href={`${getToolSvgUrl(toolId)}?v=${saveCount}`} download className="btn-secondary h-9 flex-shrink-0 px-3 text-xs">
          <Download className="h-4 w-4" />
          Export SVG
        </a>
      </div>

      {saveError && !pending && !saving && (
        <div role="alert" className="flex-shrink-0 border-b border-border bg-surface px-3 py-2">
          <Alert variant="error">Changes are not being saved. Recent edits to this tool will be lost if you leave the page.</Alert>
        </div>
      )}

      <div className="min-h-0 flex-1">
      <ToolEditor
        key={toolId}
        points={tool.points}
        fingerHoles={tool.finger_holes}
        thickness={tool.height_mm}
        interiorRings={tool.interior_rings}
        smoothed={tool.smoothed}
        smoothLevel={tool.smooth_level}
        sourceImageContext={sourceImageContext}
        outlineTransform={outlineTransformOf(tool)}
        showSourceImage={showSourceImage}
        onShowSourceImageChange={(show) => setSourceImageHidden(!show)}
        sourceImageOpacity={sourceImageOpacity}
        onSourceImageOpacityChange={setSourceImageOpacity}
        onImageTransformChange={handleImageTransformChange}
        onPointsChange={handlePointsChange}
        onFingerHolesChange={handleFingerHolesChange}
        onSmoothedChange={handleSmoothedChange}
        onSmoothLevelChange={handleSmoothLevelChange}
        onInteriorRingsChange={handleInteriorRingsChange}
        onAutoRotate={handleAutoRotate}
        autoRotating={autoRotating}
      />
      </div>

      {shapeOpen && (
        <ToolShapeDialog
          tool={tool}
          onBeforeFit={flush}
          onChange={({ shape, height_mm }) => setTool(prev => prev ? { ...prev, shape, height_mm } : null)}
          onClose={() => setShapeOpen(false)}
        />
      )}
    </div>
  )
}
