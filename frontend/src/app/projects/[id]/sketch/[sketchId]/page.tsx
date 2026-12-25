'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { getBin, getProject, listBins, updateBin, updateProjectSketch } from '@/lib/api'
import type { BinProject, BinSummary, ProjectBinPlacement, ProjectSketch } from '@/types'
import { Alert } from '@/components/Alert'
import { Breadcrumb } from '@/components/Breadcrumb'
import { EditorNavigation } from '@/components/EditorNavigation'
import { NumericInput } from '@/components/NumericInput'
import { BIN_DRAG_MIME, DrawerSketchCanvas } from '@/components/DrawerSketchCanvas'
import { DrawerSketch3D } from '@/components/DrawerSketch3D'
import { OptionalNumber } from '@/components/OptionalNumber'
import { StackPanel } from '@/components/StackPanel'
import { useBinStlUrls } from '@/hooks/useBinStlUrls'
import { useDebouncedSave } from '@/hooks/useDebouncedSave'
import { isDeleteKey } from '@/hooks/useDeleteShortcut'
import { GRID_UNIT } from '@/lib/constants'
import {
  DEFAULT_DRAWER_GRID_X,
  DEFAULT_DRAWER_GRID_Y,
  DRAWER_GRID_MAX,
  DRAWER_GRID_MIN,
  DEFAULT_BIN_COLOR,
  PLACEMENT_COLORS,
  autoArrange,
  binById,
  binFootprint,
  clampToDrawer,
  drawerStats,
  findFreeSpot,
  findLayoutConflicts,
  nextRotation,
} from '@/lib/drawerLayout'
import {
  DEFAULT_DRAWER_HEIGHT,
  DRAWER_HEIGHT_MAX,
  DRAWER_HEIGHT_MIN,
  binsForTop,
  buildStacks,
  copyStack,
  floorRects,
  linkStack,
  measureStack,
  removePlacements,
  replaceStacks,
  stackOf,
  turnStack,
} from '@/lib/stacking'
import { binLabel } from '@/lib/projectSelectors'
import { cn } from '@/lib/utils'
import { AlertTriangle, Box, Copy, Grid2x2, LayoutGrid, Loader2, Palette, Plus, RotateCw, Sparkles, Trash2, X } from 'lucide-react'

type ViewMode = '2d' | '3d'

function ColorSwatches({ value, onChange }: { value: string | null; onChange: (color: string | null) => void }) {
  return (
    <div className="flex items-center gap-1 flex-wrap">
      <button
        type="button"
        onClick={() => onChange(null)}
        className={cn(
          'w-4 h-4 rounded-full border transition-transform hover:scale-110 cursor-pointer',
          value === null ? 'border-text-primary' : 'border-border-subtle',
        )}
        style={{ backgroundColor: DEFAULT_BIN_COLOR }}
        title="Default colour"
      />
      {PLACEMENT_COLORS.map(color => (
        <button
          key={color}
          type="button"
          onClick={() => onChange(color)}
          className={cn(
            'w-4 h-4 rounded-full border transition-transform hover:scale-110 cursor-pointer',
            value === color ? 'border-text-primary' : 'border-border-subtle',
          )}
          style={{ backgroundColor: color }}
          title={color}
        />
      ))}
    </div>
  )
}

function newPlacementId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `placement-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export default function ProjectSketchPage() {
  const params = useParams()
  const router = useRouter()
  const projectId = params.id as string
  const sketchId = params.sketchId as string

  const [project, setProject] = useState<BinProject | null>(null)
  const [sketch, setSketch] = useState<ProjectSketch | null>(null)
  const [bins, setBins] = useState<BinSummary[]>([])
  const [placements, setPlacements] = useState<ProjectBinPlacement[]>([])
  const [drawerX, setDrawerX] = useState<number | null>(null)
  const [drawerY, setDrawerY] = useState<number | null>(null)
  const [heightLimit, setHeightLimit] = useState<number | null>(null)
  const [baseHeight, setBaseHeight] = useState(0)
  const [raisingBinId, setRaisingBinId] = useState<string | null>(null)
  const [selectedPlacementId, setSelectedPlacementId] = useState<string | null>(null)
  const [colorPickerBinId, setColorPickerBinId] = useState<string | null>(null)
  // what the last auto-arrange could not fit; "kept" ids stay in the plan, "skipped"
  // bins were never added because the plan was empty
  const [arrangeMisfits, setArrangeMisfits] = useState<{ kind: 'kept' | 'skipped'; ids: string[] } | null>(null)
  const [view, setView] = useState<ViewMode>('2d')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      try {
        const [projectData, allBins] = await Promise.all([getProject(projectId), listBins()])
        const sketchData = projectData.sketches.find(entry => entry.id === sketchId)
        setProject(projectData)
        setBins(allBins.filter(bin => bin.project_id === projectData.id || projectData.bin_ids.includes(bin.id)))
        if (!sketchData) {
          setError('drawer plan not found')
          return
        }
        setSketch(sketchData)
        setPlacements(sketchData.bin_layout)
        setDrawerX(sketchData.target_grid_x)
        setDrawerY(sketchData.target_grid_y)
        setHeightLimit(sketchData.target_height_mm)
        setBaseHeight(sketchData.base_height_mm)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to load project')
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [projectId, sketchId])

  const hasDrawer = drawerX !== null && drawerY !== null
  const gridX = drawerX ?? DEFAULT_DRAWER_GRID_X
  const gridY = drawerY ?? DEFAULT_DRAWER_GRID_Y

  const binMap = useMemo(() => binById(bins), [bins])
  const placementCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const placement of placements) {
      counts.set(placement.bin_id, (counts.get(placement.bin_id) || 0) + 1)
    }
    return counts
  }, [placements])
  const stacks = useMemo(() => buildStacks(placements), [placements])
  // only the lowest bin of a stack takes up drawer floor
  const floor = useMemo(() => stacks.map(stack => stack.placements[0]), [stacks])
  // only asked for, and shown, together with a height limit
  const underBins = heightLimit === null ? 0 : baseHeight
  const measures = useMemo(
    () => new Map(stacks.map(stack => [stack.id, measureStack(stack, binMap, heightLimit, underBins)])),
    [stacks, binMap, heightLimit, underBins],
  )
  const { overlapping, outOfBounds } = useMemo(
    () => findLayoutConflicts(floor, binMap, gridX, gridY),
    [floor, binMap, gridX, gridY],
  )
  const heightProblems = useMemo(() => stacks.filter(stack => measures.get(stack.id)!.problems.length > 0), [stacks, measures])
  const warned = useMemo(() => new Set([...outOfBounds, ...heightProblems.map(stack => stack.id)]), [outOfBounds, heightProblems])
  const stats = useMemo(() => drawerStats(floor, bins, gridX, gridY), [floor, bins, gridX, gridY])
  const selectedStack = stackOf(stacks, selectedPlacementId)
  const selectedPlacement = selectedStack?.placements[0] ?? null

  // a "kept" notice only stays while some of those placements still exist and still conflict
  const arrangeNotice = useMemo(() => {
    if (!arrangeMisfits) return null
    if (arrangeMisfits.kind === 'skipped') {
      const count = arrangeMisfits.ids.length
      return `${count} bin${count !== 1 ? 's' : ''} did not fit into the drawer and ${count !== 1 ? 'were' : 'was'} not placed.`
    }
    const present = new Set(placements.map(placement => placement.id))
    const count = arrangeMisfits.ids.filter(id => present.has(id) && (overlapping.has(id) || outOfBounds.has(id))).length
    if (count === 0) return null
    return `${count} placement${count !== 1 ? 's' : ''} did not fit and kept ${count !== 1 ? 'their' : 'its'} position, marked with a dashed outline.`
  }, [arrangeMisfits, placements, overlapping, outOfBounds])

  // a rejection must reach the hook: catching it here would report the plan as saved
  const { pending, saving, saved, error: saveError, flush } = useDebouncedSave(
    async () => {
      if (!project || !sketch) return
      await updateProjectSketch(project.id, sketch.id, {
        target_grid_x: drawerX,
        target_grid_y: drawerY,
        target_height_mm: heightLimit,
        base_height_mm: baseHeight,
        bin_layout: placements,
      })
    },
    [project, sketch, drawerX, drawerY, heightLimit, baseHeight, placements],
    400,
    { skipInitial: true, enabled: project !== null && sketch !== null },
  )

  const flushRef = useRef(flush)
  useEffect(() => { flushRef.current = flush }, [flush])
  useEffect(() => () => { void flushRef.current().catch(() => {}) }, [])

  async function handleRename(name: string) {
    if (!project || !sketch) return
    setSketch({ ...sketch, name })
    try {
      const updated = await updateProjectSketch(project.id, sketch.id, { name })
      setSketch(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to rename drawer plan')
    }
  }

  // real bin models for the 3D view; generation is hash-cached server side, so
  // this is a no-op once a bin has been generated with its current config
  const { stlUrls, pendingCount: pendingStlCount, refresh: refreshStl } = useBinStlUrls(
    placements.map(placement => placement.bin_id),
    view === '3d',
  )

  // a new copy of a bin inherits the highlight its siblings already use
  const colorForBin = useCallback((binId: string) => (
    placements.find(placement => placement.bin_id === binId)?.color ?? null
  ), [placements])

  /** Change one whole stack, leaving the rest of the plan alone. */
  const updateStack = useCallback((id: string, change: (stack: ProjectBinPlacement[]) => ProjectBinPlacement[]) => {
    setPlacements(prev => {
      const stack = stackOf(buildStacks(prev), id)
      return stack ? replaceStacks(prev, [change(stack.placements)]) : prev
    })
  }, [])

  const handleMove = useCallback((id: string, x: number, y: number) => {
    updateStack(id, stack => stack.map(placement => ({ ...placement, x, y })))
  }, [updateStack])

  const handleDropBin = useCallback((binId: string, x: number, y: number) => {
    const placementId = newPlacementId()
    setSelectedPlacementId(placementId)
    setPlacements(prev => [...prev, { id: placementId, bin_id: binId, x, y, rotation: 0, color: null, on: null }])
  }, [])

  const handlePlaceInFreeSpot = useCallback((binId: string) => {
    const bin = binMap.get(binId)
    if (!bin) return
    const placementId = newPlacementId()
    setSelectedPlacementId(placementId)
    // the free spot is derived inside the updater so rapid clicks never stack bins
    setPlacements(prev => {
      const spot = findFreeSpot(bin, floorRects(buildStacks(prev), binMap), gridX, gridY)
      return [...prev, {
        id: placementId,
        bin_id: binId,
        x: spot?.x ?? 0,
        y: spot?.y ?? 0,
        rotation: spot?.rotation ?? 0,
        color: colorForBin(binId),
        on: null,
      }]
    })
  }, [binMap, gridX, gridY, colorForBin])

  const handleDuplicate = useCallback((id: string) => {
    const stack = stackOf(stacks, id)
    if (!stack) return
    const copy = copyStack(stack, stacks, binMap, gridX, gridY, newPlacementId)
    setPlacements(prev => [...prev, ...copy])
    setSelectedPlacementId(copy[0].id)
  }, [stacks, binMap, gridX, gridY])

  const handleSetColor = useCallback((id: string, color: string | null) => {
    updateStack(id, stack => stack.map(placement => ({ ...placement, color })))
  }, [updateStack])

  const handleAddOnTop = useCallback((stackId: string, binId: string, rotation: number) => {
    setPlacements(prev => {
      const stack = stackOf(buildStacks(prev), stackId)
      if (!stack) return prev
      const top = stack.placements[stack.placements.length - 1]
      return [...prev, { ...top, id: newPlacementId(), bin_id: binId, rotation, color: colorForBin(binId), on: top.id }]
    })
  }, [colorForBin])

  const handleSwap = useCallback((placementId: string, direction: 'up' | 'down') => {
    // the selection follows the stack, whichever bin ends up on the floor
    setSelectedPlacementId(placementId)
    updateStack(placementId, stack => {
      const from = stack.findIndex(placement => placement.id === placementId)
      const to = direction === 'up' ? from + 1 : from - 1
      if (to < 0 || to >= stack.length) return stack
      const next = [...stack]
      ;[next[from], next[to]] = [next[to], next[from]]
      return linkStack(next)
    })
  }, [updateStack])

  const handleRaiseLip = useCallback(async (binId: string, units: number) => {
    setRaisingBinId(binId)
    setError(null)
    try {
      const { bin_config } = await getBin(binId)
      await updateBin(binId, { bin_config: { ...bin_config, stacking_lip: true, rim_units: units } })
      setBins(prev => prev.map(bin => (bin.id === binId ? { ...bin, stacking_lip: true, rim_units: units } : bin)))
      refreshStl(binId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to change the bin')
    } finally {
      setRaisingBinId(null)
    }
  }, [refreshStl])

  const handleSetBinColor = useCallback((binId: string, color: string | null) => {
    setPlacements(prev => prev.map(placement => (
      placement.bin_id === binId ? { ...placement, color } : placement
    )))
  }, [])

  /** Take one bin out of its stack. */
  const handleRemove = useCallback((placementId: string) => {
    const rest = stackOf(stacks, placementId)?.placements.filter(placement => placement.id !== placementId) ?? []
    setPlacements(prev => removePlacements(prev, new Set([placementId])))
    setSelectedPlacementId(rest[0]?.id ?? null)
  }, [stacks])

  const handleRemoveStack = useCallback((id: string) => {
    const gone = new Set(stackOf(stacks, id)?.placements.map(placement => placement.id))
    setPlacements(prev => prev.filter(placement => !gone.has(placement.id)))
    setSelectedPlacementId(null)
  }, [stacks])

  const handleRemoveBin = useCallback((binId: string) => {
    setPlacements(prev => removePlacements(prev, new Set(prev.filter(p => p.bin_id === binId).map(p => p.id))))
    setSelectedPlacementId(null)
  }, [])

  const handleRotate = useCallback((id: string) => {
    updateStack(id, stack => {
      const [base] = stack
      const rotation = nextRotation(base.rotation)
      const turned = turnStack(stack, rotation)
      const bin = binMap.get(base.bin_id)
      if (!bin) return turned
      const { w, h } = binFootprint(bin, rotation)
      const spot = clampToDrawer({ x: base.x, y: base.y, w, h }, gridX, gridY)
      return turned.map(placement => ({ ...placement, ...spot }))
    })
  }, [updateStack, binMap, gridX, gridY])

  const handleAutoArrange = useCallback(() => {
    const seeding = placements.length === 0
    const input = seeding
      ? bins.map(bin => ({ id: newPlacementId(), bin_id: bin.id, x: 0, y: 0, rotation: 0, color: null, on: null }))
      : floor
    const result = autoArrange(input, binMap, gridX, gridY)
    const unfitted = new Set(result.unfittedIds)
    const count = unfitted.size

    // seeds were never part of the plan, so the ones that do not fit are simply not
    // added; an existing plan keeps every placement and only shows what did not fit
    setPlacements(seeding
      ? result.placements.filter(placement => !unfitted.has(placement.id))
      : result.placements.flatMap(({ id, x, y, rotation }) => (
        turnStack(stackOf(stacks, id)!.placements, rotation).map(placement => ({ ...placement, x, y }))
      )))
    setArrangeMisfits(count === 0 ? null : { kind: seeding ? 'skipped' : 'kept', ids: result.unfittedIds })
    setSelectedPlacementId(null)
  }, [placements, floor, stacks, bins, binMap, gridX, gridY])

  const handleEnableDrawer = useCallback(() => {
    setDrawerX(DEFAULT_DRAWER_GRID_X)
    setDrawerY(DEFAULT_DRAWER_GRID_Y)
  }, [])

  const handleDisableDrawer = useCallback(() => {
    setDrawerX(null)
    setDrawerY(null)
    setPlacements([])
    setSelectedPlacementId(null)
    setArrangeMisfits(null)
  }, [])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!selectedPlacementId) return
      const target = e.target instanceof Element ? e.target : document.activeElement
      if (e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable], [role="textbox"], button, a, [role="button"]')) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (e.key === 'Delete' && !isDeleteKey(e)) return
        e.preventDefault()
        handleRemoveStack(selectedPlacementId)
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault()
        handleRotate(selectedPlacementId)
      }
      if (e.key === 'd' || e.key === 'D') {
        e.preventDefault()
        handleDuplicate(selectedPlacementId)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedPlacementId, handleRemoveStack, handleRotate, handleDuplicate])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 gap-2 text-text-muted">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading drawer plan...</span>
      </div>
    )
  }

  if (!project || !sketch) {
    return (
      <div className="max-w-md mx-auto py-12 space-y-3">
        <Alert variant="error">{error || 'drawer plan not found'}</Alert>
        <button
          type="button"
          onClick={() => router.push(`/projects/${projectId}`)}
          className="btn-secondary w-full px-2 py-1.5 text-2xs"
        >
          Back to project
        </button>
      </div>
    )
  }

  const conflictCount = overlapping.size + outOfBounds.size + heightProblems.length
  const selectedBin = selectedPlacement ? binMap.get(selectedPlacement.bin_id) : null

  return (
    <div className="flex h-[calc(100dvh-var(--app-header-height))] flex-col">
      <div className="flex min-h-12 flex-shrink-0 items-center gap-2 border-b border-border bg-surface px-2 py-1 lg:px-3">
        <EditorNavigation href={`/projects/${project.id}`} label="Back to project" pending={pending} saving={saving} saved={saved} error={saveError}>
          <Breadcrumb segments={[
            { label: project.name, href: `/projects/${project.id}` },
            { label: sketch.name, editable: true, onEdit: handleRename },
          ]} />
        </EditorNavigation>
      </div>

      {(saveError || error) && (
        <div role="alert" className="flex-shrink-0 space-y-2 border-b border-border bg-surface px-3 py-2">
          {saveError && <Alert variant="error">Changes are not being saved. Recent edits to this plan will be lost if you leave the page.</Alert>}
          {error && <Alert variant="error">{error}</Alert>}
        </div>
      )}

      {/* the plan comes first on a phone, with its controls scrolling underneath */}
      <div className="flex min-h-0 flex-1 max-lg:flex-col-reverse">
      <aside aria-label="Drawer settings" className="flex-shrink-0 divide-y divide-border overflow-y-auto border-border bg-surface px-4 scrollbar-thin max-lg:h-[42%] max-lg:border-t lg:w-72 lg:border-r">
          {hasDrawer && selectedStack && selectedBin && (
            <StackPanel
              key={selectedStack.id}
              projectId={project.id}
              stack={selectedStack}
              measure={measures.get(selectedStack.id)!}
              limitMm={heightLimit}
              baseMm={underBins}
              candidates={binsForTop(selectedStack, bins, heightLimit, underBins)}
              raisingBinId={raisingBinId}
              onAdd={(binId, rotation) => handleAddOnTop(selectedStack.id, binId, rotation)}
              onRemove={handleRemove}
              onSwap={handleSwap}
              onRaiseLip={handleRaiseLip}
            />
          )}

          <section className="py-4">
            <h3 className="text-sm font-semibold text-text-primary mb-2">Drawer size</h3>
            {hasDrawer ? (
              <div className="space-y-2">
                <label className="flex items-center justify-between gap-2 text-xs">
                  Width
                  <NumericInput
                    value={gridX}
                    min={DRAWER_GRID_MIN}
                    max={DRAWER_GRID_MAX}
                    step={0.5}
                    onChange={setDrawerX}
                    className="field h-8 w-16 px-2 text-right text-xs"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-xs">
                  Depth
                  <NumericInput
                    value={gridY}
                    min={DRAWER_GRID_MIN}
                    max={DRAWER_GRID_MAX}
                    step={0.5}
                    onChange={setDrawerY}
                    className="field h-8 w-16 px-2 text-right text-xs"
                  />
                </label>
                <p className="text-2xs text-text-muted">
                  {gridX} x {gridY} units · {(gridX * GRID_UNIT).toFixed(0)} x {(gridY * GRID_UNIT).toFixed(0)} mm
                </p>
                <div className="flex items-center justify-between gap-2 text-xs">
                  Height limit (mm)
                  <OptionalNumber label="Height limit in mm" value={heightLimit} placeholder="None" min={DRAWER_HEIGHT_MIN} max={DRAWER_HEIGHT_MAX} onCommit={setHeightLimit} />
                </div>
                {heightLimit !== null && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    Under the bins (mm)
                    <OptionalNumber label="Height under the bins in mm" value={baseHeight || null} placeholder="0" min={0} max={100} onCommit={value => setBaseHeight(value ?? 0)} />
                  </div>
                )}
                <p className="text-2xs text-text-secondary">
                  {heightLimit === null
                    ? `Measure from the drawer floor to the lowest thing above it, such as ${DEFAULT_DRAWER_HEIGHT}. Stacks are then checked against it.`
                    : 'Under the bins is the part of a baseplate below their feet. It is 0 for a plain baseplate, which the feet drop into.'}
                </p>
                <button
                  type="button"
                  onClick={handleDisableDrawer}
                  className="btn-secondary h-9 w-full px-3 text-xs"
                >
                  Clear drawer size
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-2xs text-text-secondary">
                  Optional. Set a drawer size to plan where the project bins go.
                </p>
                <button
                  type="button"
                  onClick={handleEnableDrawer}
                  className="btn-primary h-9 w-full px-3 text-xs"
                >
                  Set drawer size
                </button>
              </div>
            )}
          </section>

          {hasDrawer && (
            <section className="py-4">
              <h3 className="text-sm font-semibold text-text-primary mb-2">Space usage</h3>
              <div className="space-y-1 text-xs tabular-nums text-text-secondary">
                <div className="flex justify-between"><span>Used</span><span>{stats.usedUnits} / {stats.drawerUnits} units</span></div>
                <div className="flex justify-between"><span>Free</span><span>{stats.freeUnits} units</span></div>
                <div className="flex justify-between"><span>Placements</span><span>{placements.length}</span></div>
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full bg-elevated overflow-hidden">
                <div className="h-full bg-accent" style={{ width: `${Math.min(100, stats.coverage * 100)}%` }} />
              </div>
              {conflictCount > 0 && (
                <p className="mt-2 text-2xs text-warning flex items-center gap-1">
                  <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                  {[
                    overlapping.size > 0 ? `${overlapping.size} overlapping` : null,
                    outOfBounds.size > 0 ? `${outOfBounds.size} outside drawer` : null,
                    heightProblems.length > 0 ? `${heightProblems.length} with a height problem` : null,
                  ].filter(Boolean).join(' · ')}
                </p>
              )}
              {heightProblems.length > 0 && (
                <ul className="mt-1">
                  {heightProblems.map(stack => {
                    const [{ bin }] = measures.get(stack.id)!.levels
                    return (
                      <li key={stack.id}>
                        <button type="button" onClick={() => setSelectedPlacementId(stack.id)} className="min-h-8 cursor-pointer text-left text-xs font-medium text-accent hover:underline coarse:min-h-11">
                          {stack.placements.length > 1 ? `Stack on ${binLabel(bin)}` : binLabel(bin)}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
              {arrangeNotice && (
                <div role="status" className="mt-2 flex items-start gap-1 text-2xs text-warning">
                  <span className="flex-1">{arrangeNotice}</span>
                  <button
                    type="button"
                    onClick={() => setArrangeMisfits(null)}
                    className="flex-shrink-0 hover:text-text-primary cursor-pointer"
                    title="Dismiss"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
              <div className="mt-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={handleAutoArrange}
                  disabled={bins.length === 0}
                  className="btn-secondary h-9 flex-1 px-3 text-xs"
                  title="Repack the current placements, largest bin first"
                >
                  <Sparkles className="h-4 w-4" />
                  Auto arrange
                </button>
                <button
                  type="button"
                  onClick={() => { setPlacements([]); setSelectedPlacementId(null); setArrangeMisfits(null) }}
                  data-delete-shortcut
                  disabled={placements.length === 0}
                  className="btn-secondary h-9 px-3 text-xs"
                  title="Remove all bins from the drawer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </section>
          )}

          <section className="py-4">
            <h3 className="text-sm font-semibold text-text-primary mb-2">
              Project bins ({bins.length})
            </h3>
            {bins.length === 0 ? (
              <p className="text-2xs text-text-muted">
                No bins in this project yet. Create bins on the project page first.
              </p>
            ) : (
              <div className="space-y-1.5">
                {bins.map(bin => {
                  const count = placementCounts.get(bin.id) || 0
                  const binColor = colorForBin(bin.id)
                  const colorsOpen = colorPickerBinId === bin.id
                  return (
                    <div
                      key={bin.id}
                      draggable={hasDrawer}
                      onDragStart={e => {
                        e.dataTransfer.setData(BIN_DRAG_MIME, bin.id)
                        e.dataTransfer.effectAllowed = 'copy'
                      }}
                      className={cn(
                        'rounded border border-border px-2.5 py-2',
                        hasDrawer ? 'cursor-grab active:cursor-grabbing' : 'cursor-default',
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium">{binLabel(bin)}</span>
                          <span className="block text-2xs text-text-muted truncate">
                            {bin.grid_x}x{bin.grid_y} · {bin.height_units}u · {bin.tool_count} tool{bin.tool_count !== 1 ? 's' : ''}
                            {bin.half_grid_base ? ' · ½ grid' : ''}
                          </span>
                        </span>
                        {count > 0 && (
                          <span
                            className="text-2xs text-accent bg-accent-muted rounded-full px-1.5 py-px flex-shrink-0"
                            title={`${count} placed in the drawer`}
                          >
                            {count}x
                          </span>
                        )}
                        {hasDrawer && (
                          <span className="flex items-center gap-0.5 flex-shrink-0">
                            <button
                              type="button"
                              onClick={() => setColorPickerBinId(prev => (prev === bin.id ? null : bin.id))}
                              className={cn(
                                'btn-icon touch-target',
                                colorsOpen ? 'text-accent' : 'text-text-secondary',
                              )}
                              title="Highlight colour"
                            >
                              <Palette className="h-4 w-4" style={binColor ? { color: binColor } : undefined} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePlaceInFreeSpot(bin.id)}
                              className="btn-icon touch-target"
                              title="Place another copy in the first free spot"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                            {count > 0 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveBin(bin.id)}
                                data-delete-shortcut
                                className="btn-icon touch-target"
                                title="Remove all copies from the drawer"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                      {colorsOpen && (
                        <div className="mt-1.5 pt-1.5 border-t border-border-subtle">
                          <ColorSwatches
                            value={binColor}
                            onChange={color => handleSetBinColor(bin.id, color)}
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </section>
      </aside>

      {/* main: 2D / 3D drawer view */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex-shrink-0 bg-surface border-b border-border px-3 py-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            {([['2d', '2D top down', LayoutGrid], ['3d', '3D', Box]] as const).map(([mode, label, Icon]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setView(mode)}
                className={cn(
                  'flex h-9 cursor-pointer items-center gap-1.5 rounded px-3 text-xs font-medium transition-colors',
                  view === mode ? 'bg-accent-muted text-accent' : 'text-text-secondary hover:bg-hover',
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
            {view === '3d' && pendingStlCount > 0 && (
              <span className="ml-1 text-2xs text-text-muted inline-flex items-center gap-1">
                <Loader2 className="h-4 w-4 animate-spin" />
                Generating {pendingStlCount} model{pendingStlCount !== 1 ? 's' : ''}
              </span>
            )}
          </div>
          <p className="truncate text-xs text-text-muted max-lg:hidden">
            {hasDrawer
              ? 'Drag bins in · drag to move · select to stack · R rotates · D duplicates · Delete removes'
              : 'Set a drawer size to start planning'}
          </p>
        </div>

        <div className="flex-1 min-h-0 relative bg-inset">
          {!hasDrawer ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-text-muted">
              <Grid2x2 className="w-8 h-8" />
              <p className="text-xs">No drawer size set for this project.</p>
              <button type="button" onClick={handleEnableDrawer} className="btn-primary h-10 px-4 text-sm">
                Set drawer size
              </button>
            </div>
          ) : view === '2d' ? (
            <DrawerSketchCanvas
              bins={binMap}
              stacks={stacks}
              measures={measures}
              drawerX={gridX}
              drawerY={gridY}
              selectedPlacementId={selectedStack?.id ?? null}
              overlapping={overlapping}
              warned={warned}
              onSelect={setSelectedPlacementId}
              onMove={handleMove}
              onDropBin={handleDropBin}
            />
          ) : (
            <DrawerSketch3D
              bins={binMap}
              stacks={stacks}
              measures={measures}
              limitMm={heightLimit}
              drawerX={gridX}
              drawerY={gridY}
              selectedPlacementId={selectedStack?.id ?? null}
              overlapping={overlapping}
              warned={warned}
              stlUrls={stlUrls}
              onSelect={setSelectedPlacementId}
            />
          )}

          {/* floating controls for the selected placement */}
          {hasDrawer && selectedPlacement && selectedBin && (
            <div className="absolute bottom-3 left-3 right-3 z-20 toolbar w-fit max-w-[calc(100%-1.5rem)] px-3 py-1.5 flex flex-wrap items-center gap-x-2">
              <span className="max-w-[200px] truncate text-xs font-medium">
                {selectedStack!.placements.length > 1 ? `Stack of ${selectedStack!.placements.length}` : binLabel(selectedBin)}
              </span>
              <span className="text-2xs text-text-muted">
                {selectedPlacement.x} / {selectedPlacement.y} · {selectedPlacement.rotation}°
              </span>
              <button
                type="button"
                onClick={() => handleRotate(selectedPlacement.id)}
                className="btn-icon"
                title="Rotate 90 degrees (R)"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleDuplicate(selectedPlacement.id)}
                className="btn-icon"
                title="Duplicate (D)"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleRemoveStack(selectedPlacement.id)}
                data-delete-shortcut
                className="btn-icon hover:!text-danger"
                title={selectedStack!.placements.length > 1 ? 'Remove the whole stack from the drawer (Delete)' : 'Remove from drawer (Delete)'}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              {/* on a phone the list's palette button sets the colour, so the plan stays in view */}
              <span className="h-4 w-px bg-border-subtle max-lg:hidden" />
              <span className="max-lg:hidden">
                <ColorSwatches
                  value={selectedPlacement.color}
                  onChange={color => handleSetColor(selectedPlacement.id, color)}
                />
              </span>
            </div>
          )}
        </div>
      </div>
      </div>
    </div>
  )
}
