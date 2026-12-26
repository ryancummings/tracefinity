'use client'

import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { BinEditor } from '@/components/BinEditor'
import { BinLayers } from '@/components/BinLayers'
import { BinConfigurator, calcMaxCutoutDepth } from '@/components/BinConfigurator'
import { BinPreview3D } from '@/components/BinPreview3D'
import { ToolBrowser } from '@/components/ToolBrowser'
import { getBin, updateBin, generateBinStl, getBinStlUrl, getBinZipUrl, getBinThreemfUrl, getBinInsertUrl, getBinFitTestUrl, getImageUrl, getProject, listTools, updateProject, updateTool } from '@/lib/api'
import { buildBinConfig, createPartialBinsValues, FACTORY_BIN_CONFIG, getDefaultBinConfig, stackBinSettings } from '@/lib/binDefaults'
import { saveSettings } from '@/lib/settings'
import { binContents, outerHeight } from '@/lib/stacking'
import { defaultsLikeBin } from '@/lib/binSettings'
import { binExportLabels } from '@/lib/binExports'
import { downloadExport } from '@/lib/download'
import type { BinConfig, BinData, BinProject, FingerSlot, PlacedTool, TextLabel } from '@/types'
import { Box, Download, LayoutGrid, Loader2, Package, Plus, Redo2, ChevronDown, SlidersHorizontal, TriangleAlert, Undo2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Breadcrumb } from '@/components/Breadcrumb'
import { EditorNavigation } from '@/components/EditorNavigation'
import { Alert } from '@/components/Alert'
import { useDebouncedSave } from '@/hooks/useDebouncedSave'
import { useSettledHistory } from '@/hooks/useSettledHistory'
import { useProjectSource } from '@/hooks/useProjectSource'
import { useSettings } from '@/hooks/useSettings'
import {
  binFitMargin,
  getGridSizeError,
  gridCellCount,
  GRID_UNIT,
  MAX_GRID_CELLS,
  MAX_GRID_UNITS,
  requiredGridUnits,
} from '@/lib/constants'
import { cutoutWallWarnings, toolsOutsidePrintableArea } from '@/lib/binSizing'
import { binSpace, gripWarnings } from '@/lib/grips'
import type { Smoothing } from '@/lib/smoothing'
import { moveSlot, moveTool, resolveSlot, slotBoxes, slotWarnings } from '@/lib/fingerSlots'
import { type Box as BoundingBox, boxOutline, findToolSpot, toolSpace, union } from '@/lib/toolPlacement'
import { takeNewBin } from '@/lib/newBin'
import { lacksGrip, waysToMakeRoom, withStartingGrip } from '@/lib/startingGrip'

type Pane = 'layout' | 'preview' | 'settings' | 'tools'

const PANES: { id: Pane; label: string; Icon: LucideIcon }[] = [
  { id: 'layout', label: 'Layout', Icon: LayoutGrid },
  { id: 'tools', label: 'Add tools', Icon: Plus },
  { id: 'settings', label: 'Settings', Icon: SlidersHorizontal },
  { id: 'preview', label: '3D view', Icon: Box },
]

function InfoBanner({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-2xs rounded px-2 py-1 bg-warning-soft border border-warning-line text-warning">
      {children}
    </div>
  )
}

const gripRoomClass = 'min-h-7 cursor-pointer font-medium text-accent hover:underline coarse:min-h-11'

export default function BinPage() {
  const router = useRouter()
  const params = useParams()
  const binId = params.id as string
  const projectSource = useProjectSource('Bins', '/?view=bins')

  const [binData, setBinData] = useState<BinData | null>(null)
  const [placedTools, setPlacedTools] = useState<PlacedTool[]>([])
  const [textLabels, setTextLabels] = useState<TextLabel[]>([])
  const [fingerSlots, setFingerSlots] = useState<FingerSlot[]>([])
  const [config, setConfig] = useState<BinConfig>(() => getDefaultBinConfig())
  const [name, setName] = useState('')
  const [stlUrl, setStlUrl] = useState<string | null>(null)
  const [stlUrls, setStlUrls] = useState<string[]>([])
  const [threemfUrl, setThreemfUrl] = useState<string | null>(null)
  const [zipUrl, setZipUrl] = useState<string | null>(null)
  const [insertStlUrl, setInsertStlUrl] = useState<string | null>(null)
  const [splitCount, setSplitCount] = useState(1)
  const [stlVersion, setStlVersion] = useState(0)
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const generateTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const lastGenerateRef = useRef<string>('')
  const [generatedKey, setGeneratedKey] = useState('')
  const generatingRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const doGenerateRef = useRef<() => void>(() => {})
  const [smoothedToolIds, setSmoothedToolIds] = useState<Set<string>>(new Set())
  const [shapedToolIds, setShapedToolIds] = useState<Set<string>>(new Set())
  const [smoothLevels, setSmoothLevels] = useState<Map<string, number>>(new Map())
  // thickness by tool id, for tools that have one
  const [toolThickness, setToolThickness] = useState<Map<string, number>>(new Map())

  const [autoSize, setAutoSize] = useState(true)
  // name of a tool added to a fixed-size bin with no free space left
  const [noRoomFor, setNoRoomFor] = useState<string | null>(null)
  // tools that went in and have had no grip or cutout since; older bins are not nagged
  const [newToolIds, setNewToolIds] = useState<Set<string>>(new Set())
  const placedToolsRef = useRef(placedTools)
  useLayoutEffect(() => { placedToolsRef.current = placedTools }, [placedTools])
  const [isDragging, setIsDragging] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [pane, setPane] = useState<Pane>('layout')
  const oversizedToolIds = useMemo(() => toolsOutsidePrintableArea(placedTools, config), [placedTools, config])
  const wallWarnings = useMemo(() => cutoutWallWarnings(placedTools, config), [placedTools, config])
  const blockedGrips = useMemo(() => gripWarnings(placedTools, config), [placedTools, config])
  const cutoutWarnings = useMemo(() => new Map(placedTools.map(({ id }) =>
    [id, new Map([...(wallWarnings.get(id) ?? []), ...(blockedGrips.get(id) ?? [])])])), [placedTools, wallWarnings, blockedGrips])
  const count = (warnings: typeof wallWarnings) => [...warnings.values()].reduce((sum, reasons) => sum + reasons.size, 0)
  const blockedSlotCount = useMemo(() => slotWarnings(fingerSlots, placedTools, autoSize ? null : binSpace(config)).size, [fingerSlots, placedTools, autoSize, config])
  const wallCutoutCount = count(wallWarnings), blockedGripCount = count(blockedGrips)
  const { binDefaults, autoGrips, cutoutDefaults } = useSettings()
  const [project, setProject] = useState<BinProject | null>(null)
  // until a bin's project is here, its defaults are not known
  const layersKnown = binData !== null && (!binData.project_id || project !== null)
  const projectHasDefaults = Object.keys(project?.default_bin_config ?? {}).length > 0
  const base = useMemo(() => stackBinSettings(binDefaults, project?.default_bin_config), [binDefaults, project])
  const [settingsNote, setSettingsNote] = useState<string | null>(null)
  const settingsNoteTimerRef = useRef<NodeJS.Timeout | null>(null)
  const exportRef = useRef<HTMLDivElement>(null)
  const fitMargin = binFitMargin(config)
  const contents = useMemo(() => binContents(placedTools, textLabels, config, toolThickness, shapedToolIds), [placedTools, textLabels, config, toolThickness, shapedToolIds])

  const unitsFor = useCallback((box: BoundingBox) => ({
    x: requiredGridUnits(box.maxX - box.minX, fitMargin, config.half_grid_base),
    y: requiredGridUnits(box.maxY - box.minY, fitMargin, config.half_grid_base),
  }), [fitMargin, config.half_grid_base])
  const cellsFor = useCallback((box: BoundingBox) => {
    const units = unitsFor(box)
    return gridCellCount(units.x, units.y)
  }, [unitsFor])

  const requiredGridSize = useMemo(() => {
    if (!autoSize || placedTools.length === 0) return null

    const { minX, minY, maxX, maxY } = [...placedTools.map(toolSpace), ...slotBoxes(fingerSlots, placedTools)].reduce(union)
    const without = unitsFor(placedTools.map(tool => toolSpace({ ...tool, finger_holes: [] })).reduce(union))
    const needed = unitsFor({ minX, minY, maxX, maxY })

    return {
      ...needed,
      // a bigger bin costs plastic and drawer space, so say when grips caused it
      grownByGrips: needed.x > without.x || needed.y > without.y ? without : null,
      minX,
      minY,
      maxX,
      maxY,
    }
  }, [autoSize, placedTools, fingerSlots, unitsFor])

  const requiredGridError = requiredGridSize
    ? getGridSizeError(requiredGridSize.x, requiredGridSize.y)
    : null
  const gridLimitError = requiredGridSize && requiredGridError
    ? `Layout requires ${requiredGridSize.x}×${requiredGridSize.y} grid units (${gridCellCount(requiredGridSize.x, requiredGridSize.y)} cells). The maximum is ${MAX_GRID_UNITS} units per axis and ${MAX_GRID_CELLS} cells total. Reduce or rearrange the tools; preview and export are paused, but edits continue to save.`
    : null

  useEffect(() => {
    if (!exportOpen) return
    function handleClick(e: MouseEvent) {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [exportOpen])

  useEffect(() => {
    async function load() {
      try {
        const [data, tools] = await Promise.all([getBin(binId), listTools()])
        setBinData(data)
        // an empty bin has nothing to lay out yet
        if (data.placed_tools.length === 0) setPane('tools')
        if (data.project_id) getProject(data.project_id).then(setProject, () => {})
        // the server has already synced placed tools with their library versions
        setPlacedTools(data.placed_tools)
        if (takeNewBin(binId)) setNewToolIds(new Set(data.placed_tools.map(t => t.id)))
        setTextLabels(data.text_labels)
        setFingerSlots(data.finger_slots ?? [])
        setName(data.name || '')
        setConfig(buildBinConfig(data.bin_config));
        setAutoSize(data.auto_size)
        setSmoothedToolIds(new Set(tools.filter(t => t.smoothed).map(t => t.id)))
        setSmoothLevels(new Map(tools.map(t => [t.id, t.smooth_level])))
        setShapedToolIds(new Set(tools.filter(t => t.shape_source).map(t => t.id)))
        setToolThickness(new Map(tools.flatMap(t => (t.height_mm === null ? [] : [[t.id, t.height_mm]]))))
      } catch {
        setError('Bin not found')
      } finally {
        setLoading(false)
        setTimeout(() => doGenerateRef.current(), 100)
      }
    }
    load()
  }, [binId])

  const editable = useMemo(() => ({ config, placedTools, textLabels, fingerSlots, autoSize }), [config, placedTools, textLabels, fingerSlots, autoSize])
  const restoreStep = useCallback((step: typeof editable) => {
    setConfig(step.config)
    setPlacedTools(step.placedTools)
    setTextLabels(step.textLabels)
    setFingerSlots(step.fingerSlots)
    setAutoSize(step.autoSize)
    setNoRoomFor(null)
  }, [])
  const { undo, redo, canUndo, canRedo } = useSettledHistory(editable, restoreStep, { enabled: binData !== null && !isDragging })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return
      if (e.target instanceof HTMLElement && e.target.closest('input:not([type=range]), textarea, select, [role=dialog]')) return
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])

  const { pending, saving, saved, error: saveError, flush: flushSave } = useDebouncedSave(
    async () => {
      if (!binData) return
      await updateBin(binId, {
        name: name || undefined,
        auto_size: autoSize,
        bin_config: config,
        placed_tools: placedTools,
        text_labels: textLabels,
        finger_slots: fingerSlots,
      })
    },
    [binData, binId, name, autoSize, config, placedTools, textLabels, fingerSlots],
    150,
    { skipInitial: true, enabled: binData !== null }
  )

  const generationKey = useMemo(() => JSON.stringify({
    placedTools, config, textLabels, fingerSlots, smoothed: [...smoothedToolIds], levels: [...smoothLevels],
  }), [placedTools, config, textLabels, fingerSlots, smoothedToolIds, smoothLevels])

  const doGenerate = useCallback(async () => {
    if (placedTools.length === 0 || gridLimitError) return

    const key = generationKey
    if (key === lastGenerateRef.current) return

    if (abortRef.current) {
      abortRef.current.abort()
    }

    lastGenerateRef.current = key
    generatingRef.current = true
    setGenerating(true)
    setError(null)
    setWarning(null)
    setStlUrl(null)
    setStlUrls([])
    setThreemfUrl(null)
    setZipUrl(null)
    setInsertStlUrl(null)

    const controller = new AbortController()
    abortRef.current = controller

    try {
      await flushSave({ force: true })
      if (controller.signal.aborted) return
      const result = await generateBinStl(binId, controller.signal)
      if (controller.signal.aborted) return
      setStlUrl(getImageUrl(result.stl_url))
      setStlUrls((result.stl_urls || []).map(u => getImageUrl(u)))
      setThreemfUrl(result.threemf_url ? getImageUrl(result.threemf_url) : null)
      setZipUrl(result.zip_url ? getImageUrl(result.zip_url) : null)
      setInsertStlUrl(result.insert_stl_url ? getImageUrl(result.insert_stl_url) : null)
      setSplitCount(result.split_count || 1)
      setStlVersion(v => v + 1)
      setWarning(result.warning || null)
      setGeneratedKey(key)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (abortRef.current === controller) lastGenerateRef.current = ''
      setError(err instanceof Error ? err.message : 'generation failed')
    } finally {
      if (abortRef.current === controller) {
        generatingRef.current = false
        setGenerating(false)
        abortRef.current = null
      }
    }
  }, [binId, placedTools.length, generationKey, gridLimitError, flushSave])

  // updated in the commit, so the load's 100ms timer never calls a stale copy
  useLayoutEffect(() => {
    doGenerateRef.current = doGenerate
  }, [doGenerate])

  const [prevGridLimitError, setPrevGridLimitError] = useState(gridLimitError)
  if (gridLimitError !== prevGridLimitError) {
    setPrevGridLimitError(gridLimitError)
    if (gridLimitError) {
      setGenerating(false)
      setError(null)
      setWarning(null)
      setStlUrl(null)
      setStlUrls([])
      setThreemfUrl(null)
      setZipUrl(null)
      setInsertStlUrl(null)
    }
  }

  // in the commit that clears the outputs, so a late response cannot bring them back
  useLayoutEffect(() => {
    if (!gridLimitError) return
    abortRef.current?.abort()
    abortRef.current = null
    generatingRef.current = false
    lastGenerateRef.current = ''
  }, [gridLimitError])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      if (settingsNoteTimerRef.current) clearTimeout(settingsNoteTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!binData) return
    if (generateTimeoutRef.current) clearTimeout(generateTimeoutRef.current)
    generateTimeoutRef.current = setTimeout(() => {
      doGenerate()
    }, 1000)
    return () => {
      if (generateTimeoutRef.current) clearTimeout(generateTimeoutRef.current)
    }
  }, [binData, placedTools, config, textLabels, fingerSlots, smoothedToolIds, smoothLevels, doGenerate])

  const handlePlacedToolsChange = useCallback((updated: PlacedTool[]) => {
    setPlacedTools(updated)
    setNoRoomFor(null)
  }, [])

  // auto-size: fit grid to bounding box of all placed tools and keep it centred
  if (!isDragging && requiredGridSize && !requiredGridError) {
    const { x: needX, y: needY, minX, minY, maxX, maxY } = requiredGridSize

    const gridChanged = config.grid_x !== needX || config.grid_y !== needY
    if (gridChanged) {
        setConfig({
            ...config,
            grid_x: needX,
            grid_y: needY,
            partial_bins_values: createPartialBinsValues(needX, needY),
        });
    }

    // recentre tools if grid changed or tools are off-centre
    const binW = (gridChanged ? needX : config.grid_x) * GRID_UNIT
    const binH = (gridChanged ? needY : config.grid_y) * GRID_UNIT
    const toolCx = (minX + maxX) / 2
    const toolCy = (minY + maxY) / 2
    const dx = binW / 2 - toolCx
    const dy = binH / 2 - toolCy
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      setPlacedTools(placedTools.map(tool => moveTool(tool, dx, dy)))
      if (fingerSlots.length > 0) setFingerSlots(fingerSlots.map(slot => moveSlot(slot, dx, dy)))
    }
  }

  // newest choice per tool; an entry means a save for that tool is running
  const smoothingSaves = useRef(new Map<string, Smoothing>())

  const handleSmoothingChange = useCallback(async (toolId: string, choice: Smoothing) => {
    const saves = smoothingSaves.current
    const running = saves.has(toolId)
    saves.set(toolId, choice)
    // one save at a time, so an older choice can't land after a newer one
    if (running) return

    let saving: Smoothing | undefined
    while (saving !== saves.get(toolId)) {
      const { smoothed, level } = saving = saves.get(toolId)!
      try {
        // saved first: the bin is generated from the tool on the server
        await updateTool(toolId, { smoothed, smooth_level: level })
        setSmoothedToolIds(prev => {
          const next = new Set(prev)
          if (smoothed) next.add(toolId)
          else next.delete(toolId)
          return next
        })
        setSmoothLevels(prev => new Map(prev).set(toolId, level))
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to save the smoothing')
      }
    }
    saves.delete(toolId)
  }, [])

  const handleThicknessChange = useCallback(async (toolId: string, mm: number | null) => {
    try {
      await updateTool(toolId, { height_mm: mm })
      setToolThickness(prev => {
        const next = new Map(prev)
        if (mm === null) next.delete(toolId)
        else next.set(toolId, mm)
        return next
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to save the thickness')
    }
  }, [])

  // auto-size then grows and recentres the bin around the result
  const handleAddTool = useCallback((added: PlacedTool) => {
    const current = placedToolsRef.current
    // a new tool keeps clear of the slots as well
    const taken = [...current, ...slotBoxes(fingerSlots, current).map(boxOutline)]
    const tool = autoGrips === false ? added
      : withStartingGrip(added, taken, config, autoSize, toolThickness.get(added.tool_id) ?? null, shapedToolIds.has(added.tool_id))
    const spot = findToolSpot(tool, taken, config, autoSize)
    const { dx, dy } = spot ?? findToolSpot(tool, [], config, autoSize)!
    const next = [...current, {
      ...tool,
      points: tool.points.map(p => ({ x: p.x + dx, y: p.y + dy })),
      finger_holes: tool.finger_holes.map(fh => ({ ...fh, x: fh.x + dx, y: fh.y + dy })),
      interior_rings: (tool.interior_rings ?? []).map(ring =>
        ring.map(p => ({ x: p.x + dx, y: p.y + dy }))
      ),
    }]
    // a second tool can arrive before this one renders
    placedToolsRef.current = next
    setPlacedTools(next)
    // a tool with no free space gets its own message, and no grip note on top
    if (spot) setNewToolIds(ids => new Set(ids).add(tool.id))
    setNoRoomFor(spot ? null : tool.name || 'the tool')
  }, [autoSize, config, autoGrips, toolThickness, shapedToolIds, fingerSlots])

  const inSlot = useMemo(() => new Set(fingerSlots.flatMap(s => resolveSlot(s, placedTools)?.crossings.map(c => c.toolId) ?? [])), [fingerSlots, placedTools])
  // a tool that had one and lost it was not short of room: someone took it off
  const hadGrip = placedTools.filter(t => newToolIds.has(t.id) && t.finger_holes.some(h => !h.disabled)).map(t => t.id)
  if (hadGrip.length > 0) setNewToolIds(new Set([...newToolIds].filter(id => !hadGrip.includes(id))))

  const gripless = useMemo(() => autoGrips === false ? [] : placedTools.filter(t =>
    newToolIds.has(t.id) && !inSlot.has(t.id) && lacksGrip(t, config, toolThickness.get(t.tool_id) ?? null, shapedToolIds.has(t.tool_id))),
  [autoGrips, placedTools, newToolIds, inSlot, config, toolThickness, shapedToolIds])
  // new grips take their size from cutoutDefaults, which another tab can change
  const gripRoom = useMemo(() => isDragging || gripless.length === 0 ? null : waysToMakeRoom(
    new Set(gripless.map(t => t.id)), placedTools, config, autoSize,
    t => ({ thickness: toolThickness.get(t.tool_id) ?? null, hasShape: shapedToolIds.has(t.tool_id) }), slotBoxes(fingerSlots, placedTools),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read through getCutoutDefaults
  ), [isDragging, gripless, placedTools, fingerSlots, config, autoSize, toolThickness, shapedToolIds, cutoutDefaults])

  // the retention sweep purges exports, so a stale tab's file may be gone;
  // downloadExport regenerates from saved state and retries before failing
  const handleExport = useCallback(async (url: string) => {
    try {
      await downloadExport(url, async () => {
        // clear the dedupe key or an unchanged layout skips regeneration
        lastGenerateRef.current = ''
        await doGenerate()
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'export download failed')
    }
  }, [doGenerate])

  function handleDownload() {
    handleExport(getBinStlUrl(binId))
  }

  function handleDownloadZip() {
    handleExport(getBinZipUrl(binId))
  }

  function handleDownloadThreemf() {
    handleExport(getBinThreemfUrl(binId))
  }

  function handleDownloadInsert() {
    handleExport(getBinInsertUrl(binId))
  }

  function handleDownloadFitTest() {
    handleExport(getBinFitTestUrl(binId))
  }

  function showSettingsNote(message: string) {
    if (settingsNoteTimerRef.current) clearTimeout(settingsNoteTimerRef.current)
    setSettingsNote(message)
    settingsNoteTimerRef.current = setTimeout(() => setSettingsNote(null), 4000)
  }

  async function handleSaveDefaults() {
    if (!project) {
      saveSettings({ binDefaults: defaultsLikeBin(config, FACTORY_BIN_CONFIG, binDefaults, autoSize) })
      showSettingsNote('Saved. New bins start with these settings.')
      return
    }
    const overrides = defaultsLikeBin(config, stackBinSettings(binDefaults), project.default_bin_config, autoSize)
    try {
      setProject(await updateProject(project.id, {
        default_bin_config: Object.keys(overrides).length > 0 ? overrides : null,
      }))
      showSettingsNote(`Saved. New bins in ${project.name} start with these settings.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to save project defaults')
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 gap-2 text-text-muted">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading bin...</span>
      </div>
    )
  }

  if (error && !binData) {
    return (
      <div className="max-w-md mx-auto py-12">
        <Alert variant="error">{error}</Alert>
      </div>
    )
  }

  const stlUrlWithVersion = stlUrl && !gridLimitError ? `${stlUrl}?v=${stlVersion}` : null
  const splitUrlsWithVersion = stlUrls.length > 0 && !gridLimitError ? stlUrls.map(u => `${u}?v=${stlVersion}`) : null
  const insertUrlWithVersion = insertStlUrl && !gridLimitError ? `${insertStlUrl}?v=${stlVersion}` : null
  const binW = config.grid_x * GRID_UNIT
  const binH = config.grid_y * GRID_UNIT
  const binHeightMm = outerHeight(config)
  const hasExports = !gridLimitError && !saving && !generating
    && generationKey === generatedKey
    && (stlUrl || zipUrl || threemfUrl || insertStlUrl)
  const exportLabels = binExportLabels({ splitCount, hasInsert: insertStlUrl !== null })

  const exportOptions = [
    { url: stlUrl, label: exportLabels.stl, onSelect: handleDownload },
    { url: zipUrl, label: exportLabels.zip, onSelect: handleDownloadZip },
    { url: threemfUrl, label: '3MF', onSelect: handleDownloadThreemf },
    { url: insertStlUrl, label: 'Insert STL', onSelect: handleDownloadInsert },
  ].filter(option => option.url)
  // one pane at a time below lg. every pane stays mounted and laid out, so the
  // canvas and the 3D view keep their size and state behind the visible one
  const paneClass = (id: Pane) => `max-lg:absolute max-lg:inset-0 ${pane === id ? '' : 'max-lg:invisible'}`

  return (
    <div className="flex h-[calc(100dvh-var(--app-header-height))] flex-col">
      <div className="flex min-h-12 flex-shrink-0 items-center gap-2 border-b border-border bg-surface px-2 py-1 lg:px-3">
        <EditorNavigation href={projectSource.rootHref} label={projectSource.projectId ? 'Back to project' : 'Back to dashboard'} pending={pending} saving={saving} saved={saved} error={saveError}>
          <Breadcrumb segments={[
            { label: projectSource.rootLabel, href: projectSource.rootHref },
            { label: name || 'Untitled', editable: true, onEdit: (v) => setName(v) },
          ]} />
        </EditorNavigation>
        <div className="flex flex-shrink-0">
          <button onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo" className="btn-icon disabled:opacity-40">
            <Undo2 className="h-4 w-4" />
          </button>
          <button onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo" className="btn-icon disabled:opacity-40">
            <Redo2 className="h-4 w-4" />
          </button>
        </div>
        <div className="relative flex-shrink-0" ref={exportRef}>
          {hasExports ? (
            <button onClick={() => setExportOpen(p => !p)} aria-expanded={exportOpen} className="btn-primary h-9 px-3.5 text-xs">
              <Download className="h-4 w-4" />
              Export
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          ) : generating && (
            <span role="status" className="flex items-center gap-1.5 px-2 text-xs text-text-secondary">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              Generating
            </span>
          )}
          {hasExports && exportOpen && (
            <div className="absolute right-0 top-full z-40 mt-1.5 min-w-44 rounded-lg border border-border-subtle bg-surface py-1 shadow-pop">
              {exportOptions.map(({ label, onSelect }) => (
                <button
                  key={label}
                  onClick={() => { onSelect(); setExportOpen(false) }}
                  className="flex min-h-10 w-full cursor-pointer items-center gap-2 whitespace-nowrap px-3 text-left text-sm transition-colors hover:bg-hover"
                >
                  <Package className="h-4 w-4 text-text-muted" />
                  {label}
                </button>
              ))}
              <button
                onClick={() => { handleDownloadFitTest(); setExportOpen(false) }}
                aria-describedby="fit-test-hint"
                className="mt-1 flex min-h-10 w-full cursor-pointer items-center gap-2 whitespace-nowrap border-t border-border px-3 text-left text-sm transition-colors hover:bg-hover"
              >
                <Package className="h-4 w-4 text-text-muted" />
                Fit test STL
              </button>
              <p id="fit-test-hint" className="w-56 px-3 pb-2 text-2xs text-text-secondary">
                A 2 mm frame around each pocket. Print it to check the fit before the whole bin.
              </p>
            </div>
          )}
        </div>
      </div>

      {(saveError || gridLimitError || noRoomFor || error) && (
        <div role="alert" className="flex-shrink-0 space-y-2 border-b border-border bg-surface px-3 py-2">
          {saveError && <Alert variant="error">Changes are not being saved. Recent edits to this bin will be lost if you leave the page.</Alert>}
          {gridLimitError && <Alert variant="warning">{gridLimitError}</Alert>}
          {noRoomFor && <Alert variant="warning">No free space for {noRoomFor}, so it overlaps other tools</Alert>}
          {error && <Alert variant="error">{error}</Alert>}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <aside aria-label="Bin settings" className={`${paneClass('settings')} flex flex-shrink-0 flex-col overflow-y-auto border-border bg-surface px-4 py-3 scrollbar-thin lg:w-80 lg:border-r`}>
          {layersKnown && (
            <BinLayers
              config={config}
              base={base}
              autoSize={autoSize}
              project={project}
              fromProject={projectHasDefaults}
              onChange={setConfig}
              onSaveDefaults={handleSaveDefaults}
            />
          )}
          <p role="status" className={settingsNote ? 'mb-2 rounded bg-success-soft px-2.5 py-1.5 text-xs text-success' : 'sr-only'}>{settingsNote}</p>
          <BinConfigurator
            config={config}
            onChange={setConfig}
            autoSize={autoSize}
            onAutoSizeChange={setAutoSize}
            contents={contents}
            base={layersKnown ? base : undefined}
            baseLabel={projectHasDefaults ? 'Project default' : 'Your default'}
          />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col max-lg:contents">
          <div className={`${paneClass('tools')} flex-shrink-0 border-border bg-surface px-3 py-2 max-lg:overflow-y-auto lg:border-b`}>
            <ToolBrowser
              onAddTool={handleAddTool}
              binWidthMm={binW}
              binHeightMm={binH}
              projectId={projectSource.projectId}
              currentToolIds={placedTools.map(tool => tool.tool_id)}
            />
          </div>

          <div className="flex min-h-0 flex-1 max-lg:contents">
            <div className={`${paneClass('layout')} min-w-0 flex-1 overflow-hidden bg-inset lg:relative`} data-testid="bin-editor">
              <div className="absolute inset-0">
                <BinEditor
                  placedTools={placedTools}
                  oversizedToolIds={oversizedToolIds}
                  cutoutWarnings={cutoutWarnings}
                  gripSpace={autoSize ? undefined : binSpace(config)}
                  cutoutClearance={config.cutout_clearance}
                  cellsFor={autoSize ? cellsFor : undefined}
                  onPlacedToolsChange={handlePlacedToolsChange}
                  textLabels={textLabels}
                  onTextLabelsChange={setTextLabels}
                  fingerSlots={fingerSlots}
                  onFingerSlotsChange={setFingerSlots}
                  gridX={config.grid_x}
                  gridY={config.grid_y}
                  partialBins={config.partial_bins}
                  partialBinsValues={config.partial_bins_values}
                  wallThickness={config.wall_thickness}
                  defaultCutoutDepth={config.cutout_depth}
                  maxCutoutDepth={calcMaxCutoutDepth(config.height_units)}
                  insertAllowance={config.insert_enabled ? config.insert_height : 0}
                  halfGridBase={config.half_grid_base}
                  onEditTool={(toolId) => router.push(projectSource.scopedHref(`/tools/${toolId}`))}
                  smoothedToolIds={smoothedToolIds}
                  shapedToolIds={shapedToolIds}
                  smoothLevels={smoothLevels}
                  onSmoothingChange={handleSmoothingChange}
                  toolThickness={toolThickness}
                  onThicknessChange={handleThicknessChange}
                  onDraggingChange={setIsDragging}
                />
              </div>

              <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-20 flex flex-col items-start gap-1.5">
                {oversizedToolIds.size > 0 && (
                  <p role="status" className="flex items-center gap-1.5 rounded border border-warning-line bg-warning-soft px-2.5 py-1 text-xs text-warning">
                    <TriangleAlert className="h-3.5 w-3.5 flex-shrink-0" />
                    {oversizedToolIds.size} tool{oversizedToolIds.size !== 1 ? 's' : ''} may be clipped (amber outline)
                  </p>
                )}
                {wallCutoutCount > 0 && (
                  <p role="status" className="flex items-center gap-1.5 rounded border border-warning-line bg-warning-soft px-2.5 py-1 text-xs text-warning">
                    <TriangleAlert className="h-3.5 w-3.5 flex-shrink-0" />
                    {wallCutoutCount} cutout{wallCutoutCount !== 1 ? 's cut' : ' cuts'} into the bin wall (amber outline)
                  </p>
                )}
                {blockedGripCount > 0 && (
                  <p role="status" className="flex items-center gap-1.5 rounded border border-warning-line bg-warning-soft px-2.5 py-1 text-xs text-warning">
                    <TriangleAlert className="h-3.5 w-3.5 flex-shrink-0" />
                    No room for a finger at {blockedGripCount} grip{blockedGripCount !== 1 ? 's' : ''} (amber outline)
                  </p>
                )}
                {blockedSlotCount > 0 && (
                  <p role="status" className="flex items-center gap-1.5 rounded border border-warning-line bg-warning-soft px-2.5 py-1 text-xs text-warning">
                    <TriangleAlert className="h-3.5 w-3.5 flex-shrink-0" />
                    No room for a finger in {blockedSlotCount} slot{blockedSlotCount !== 1 ? 's' : ''} (amber outline)
                  </p>
                )}
                {gripRoom && (
                  <div role="status" className="pointer-events-auto max-w-sm rounded border border-border bg-surface px-2.5 py-1.5 text-xs text-text-secondary">
                    {gripRoom.here ? 'There is room now for a finger grip on ' : 'No finger grip fits on '}
                    {gripless.length === 1 ? gripless[0].name || 'this tool' : `${gripless.length} tools`}{gripRoom.here ? '.' : ' at this bin size.'}
                    <span className="flex flex-wrap gap-x-4">
                      {gripRoom.here && <button className={gripRoomClass} onClick={() => setPlacedTools(gripRoom.here!.tools)}>Add it</button>}
                      {gripRoom.taller && <button className={gripRoomClass} onClick={() => {
                        setPlacedTools(gripRoom.taller!.tools)
                        setConfig(c => ({ ...c, height_units: c.height_units + 1 }))
                      }}>Make it {config.height_units + 1} units high</button>}
                      {gripRoom.wider?.size && <button className={gripRoomClass} onClick={() => setPlacedTools(gripRoom.wider!.tools)}>
                        Make it {gripRoom.wider.size.x} × {gripRoom.wider.size.y}
                      </button>}
                      <button className={gripRoomClass} onClick={() => setNewToolIds(new Set())}>Leave it</button>
                    </span>
                  </div>
                )}
                {requiredGridSize?.grownByGrips && (
                  <p role="status" className="rounded border border-border bg-surface px-2.5 py-1 text-xs tabular-nums text-text-secondary">
                    {fingerSlots.length > 0 ? 'Finger room makes' : 'Grips make'} this bin bigger: {requiredGridSize.grownByGrips.x} × {requiredGridSize.grownByGrips.y} without them
                  </p>
                )}
                <p className="rounded border border-border bg-surface px-2.5 py-1 text-xs tabular-nums text-text-secondary">
                  {config.grid_x} × {config.grid_y} units, {binW} × {binH} × {binHeightMm.toFixed(1)} mm
                </p>
              </div>
            </div>

            <div className={`${paneClass('preview')} min-w-0 flex-1 border-border bg-inset lg:relative lg:border-l`}>
              {(warning || splitCount > 1) && (
                <div className="absolute bottom-3 left-3 z-10 max-w-[60%] space-y-1.5">
                  {warning && <InfoBanner>{warning}</InfoBanner>}
                  {splitCount > 1 && <InfoBanner>Split into {splitCount} pieces</InfoBanner>}
                </div>
              )}
              {generating && (
                <div className="absolute inset-x-0 bottom-0 z-10 h-1 overflow-hidden bg-elevated">
                  <div className="h-full w-1/3 animate-[slide_1.2s_ease-in-out_infinite] rounded-full bg-accent" />
                </div>
              )}
              {stlUrlWithVersion ? (
                <BinPreview3D stlUrl={stlUrlWithVersion} splitUrls={splitUrlsWithVersion || undefined} insertUrl={insertUrlWithVersion || undefined} />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-sm text-text-secondary">
                  {generating ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin text-accent" />
                      <span>Generating...</span>
                    </>
                  ) : gridLimitError ? (
                    <span className="max-w-xs">Layout is too large to generate. Your edits are still saved.</span>
                  ) : placedTools.length === 0 ? (
                    <span>Add a tool to see the bin in 3D</span>
                  ) : (
                    <span>Preview will appear here</span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <nav aria-label="Bin editor" className="grid flex-shrink-0 grid-cols-4 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
        {PANES.map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setPane(id)}
            aria-pressed={pane === id}
            className={`flex min-h-14 cursor-pointer flex-col items-center justify-center gap-0.5 border-t-[3px] text-2xs font-semibold transition-colors ${
              pane === id ? 'border-accent text-text-primary' : 'border-transparent text-text-muted'
            }`}
          >
            <Icon className="h-5 w-5" />
            {id === 'layout' && placedTools.length > 0 ? `${label} (${placedTools.length})` : label}
          </button>
        ))}
      </nav>
    </div>
  )
}
