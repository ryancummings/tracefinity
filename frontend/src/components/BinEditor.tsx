'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import type { CutoutShape, DepthSplit, FingerHole, FingerSlot, PlacedTool, TextLabel } from '@/types'
import { depthDivider, positionAt } from '@/lib/depthSplit'
import { hasShapedFloor } from '@/lib/stacking'
import { snapToGrid as snapToGridUtil } from '@/lib/svg'
import { GRID_UNIT, DISPLAY_SCALE, SNAP_GRID } from '@/lib/constants'
import { BinEditorToolbar } from '@/components/BinEditorToolbar'
import { BinEditorCanvas } from '@/components/BinEditorCanvas'
import { useTouchDrag } from '@/hooks/useTouchDrag'
import { useDeleteShortcut } from '@/hooks/useDeleteShortcut'
import { DEFAULT_TEXT_SIZE, getCutoutDefaults, getSettings, saveSettings } from '@/lib/settings'
import { ScrollRow } from '@/components/ScrollRow'
import { useSettings } from '@/hooks/useSettings'
import { BinCutoutInspector } from '@/components/BinCutoutInspector'
import { BinToolInspector } from '@/components/BinToolInspector'
import { cutoutShapeLabel, resizeRoundCutout } from '@/lib/cutouts'
import { type Space, changeShape, gripBlocked, gripBlockedText, isGrip, nearestEdge, nearestToolEdge, resolveGrip } from '@/lib/grips'
import { nextSuggestion, suggestGrips } from '@/lib/gripSuggestions'
import { newBinCutoutId, newSlotId } from '@/lib/startingGrip'
import { type Box, toolSpace, union } from '@/lib/toolPlacement'
import { BinSlotInspector } from '@/components/BinSlotInspector'
import { lineUp, moveSlot, moveTool, planSlot, resolveSlot, slotBlocked, slotBoxes, spaceOut, spaceOutWithin, withoutBinGrips } from '@/lib/fingerSlots'
import type { Smoothing } from '@/lib/smoothing'

interface Props {
  placedTools: PlacedTool[]
  oversizedToolIds?: Set<string>
  // tool id, then cutout id, to the reason that cutout needs attention
  cutoutWarnings?: Map<string, Map<string, string>>
  onPlacedToolsChange: (tools: PlacedTool[]) => void
  textLabels: TextLabel[]
  onTextLabelsChange: (labels: TextLabel[]) => void
  fingerSlots?: FingerSlot[]
  onFingerSlotsChange?: (slots: FingerSlot[]) => void
  gridX: number
  gridY: number
  partialBins: boolean
  partialBinsValues: boolean[]
  wallThickness: number
  // what the walls leave for a finger; not set when the bin grows to fit
  gripSpace?: Space
  // for a bin that sizes itself: the grid cells it needs to hold a box
  cellsFor?: (box: Box) => number
  defaultCutoutDepth: number
  maxCutoutDepth: number
  insertAllowance?: number
  halfGridBase?: boolean
  onEditTool?: (toolId: string) => void
  smoothedToolIds?: Set<string>
  // tools with a 3D model or side profile for their pocket floor
  shapedToolIds?: Set<string>
  smoothLevels?: Map<string, number>
  onSmoothingChange?: (toolId: string, smoothing: Smoothing) => void
  toolThickness?: Map<string, number>
  onThicknessChange?: (toolId: string, mm: number | null) => void
  onDraggingChange?: (dragging: boolean) => void
}

type Tool = 'select' | 'text' | 'choose-cutout-tool' | 'cutout'

type Selection =
  | { type: 'tool'; toolId: string }
  | { type: 'hole'; toolId: string; holeId: string }
  | { type: 'label'; labelId: string }
  | { type: 'slot'; slotId: string }
  | null

type DragState =
  | { type: 'slot'; slotId: string; startX: number; startY: number; origAt: number }
  | { type: 'tool'; toolId: string; startX: number; startY: number; origPoints: { x: number; y: number }[]; origHoles: { id: string; x: number; y: number }[]; origInteriorRings: { x: number; y: number }[][] }
  | { type: 'rotate'; toolId: string; centerX: number; centerY: number; startAngle: number; origRotation: number; origPoints: { x: number; y: number }[]; origHoles: { id: string; x: number; y: number; rotation: number }[]; origInteriorRings: { x: number; y: number }[][] }
  | { type: 'label'; labelId: string; startX: number; startY: number; origX: number; origY: number }
  | { type: 'rotate-label'; labelId: string; centerX: number; centerY: number; startAngle: number; origRotation: number }
  | { type: 'hole'; toolId: string; holeId: string; startX: number; startY: number; origX: number; origY: number }
  | { type: 'resize-hole'; toolId: string; holeId: string; centerX: number; centerY: number }
  | { type: 'divider'; toolId: string }
  | null

const NO_SLOTS: FingerSlot[] = []

export function BinEditor({
  placedTools,
  oversizedToolIds,
  cutoutWarnings,
  onPlacedToolsChange,
  textLabels,
  onTextLabelsChange,
  fingerSlots = NO_SLOTS,
  onFingerSlotsChange,
  gridX,
  gridY,
  partialBins,
  partialBinsValues,
  wallThickness,
  gripSpace,
  cellsFor,
  defaultCutoutDepth,
  maxCutoutDepth,
  insertAllowance = 0,
  halfGridBase,
  onEditTool,
  smoothedToolIds,
  shapedToolIds,
  smoothLevels,
  onSmoothingChange,
  toolThickness,
  onThicknessChange,
  onDraggingChange,
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null)
  useTouchDrag(svgRef)
  const [selection, setSelection] = useState<Selection>(null)
  const [activeTool, setActiveTool] = useState<Tool>('select')
  const { cutoutShape: savedShape, snapEnabled = false, snapGrid = SNAP_GRID } = useSettings()
  // a scoop saved before grips existed becomes the grip it stood in for
  const cutoutShape: CutoutShape = !savedShape || savedShape === 'scoop' ? 'pinch' : savedShape
  const setSnapEnabled = (enabled: boolean) => saveSettings({ snapEnabled: enabled })
  const setSnapGrid = (grid: number) => saveSettings({ snapGrid: grid })
  const [cutoutToolId, setCutoutToolId] = useState<string | null>(null)
  const [cutoutHover, setCutoutHover] = useState<{ x: number; y: number } | null>(null)
  const [dragging, setDragging] = useState<DragState>(null)
  const [pendingLabel, setPendingLabel] = useState<{ x: number; y: number } | null>(null)
  const [pendingText, setPendingText] = useState('')
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')
  const pendingInputRef = useRef<HTMLInputElement>(null)
  const editInputRef = useRef<HTMLInputElement>(null)
  const rafRef = useRef<number | null>(null)
  const [noRow, setNoRow] = useState(false)

  const toolsRef = useRef(placedTools)
  const onChangeRef = useRef(onPlacedToolsChange)
  const textLabelsRef = useRef(textLabels)
  const onTextLabelsChangeRef = useRef(onTextLabelsChange)
  useEffect(() => { toolsRef.current = placedTools }, [placedTools])
  useEffect(() => { onChangeRef.current = onPlacedToolsChange }, [onPlacedToolsChange])
  useEffect(() => { textLabelsRef.current = textLabels }, [textLabels])
  useEffect(() => { onTextLabelsChangeRef.current = onTextLabelsChange }, [onTextLabelsChange])
  const slotsRef = useRef(fingerSlots)
  const onSlotsChangeRef = useRef(onFingerSlotsChange)
  useEffect(() => { slotsRef.current = fingerSlots }, [fingerSlots])
  useEffect(() => { onSlotsChangeRef.current = onFingerSlotsChange }, [onFingerSlotsChange])

  useEffect(() => { onDraggingChange?.(dragging !== null) }, [dragging, onDraggingChange])

  const binWidthMm = gridX * GRID_UNIT
  const binHeightMm = gridY * GRID_UNIT
  const displayWidth = binWidthMm * DISPLAY_SCALE
  const displayHeight = binHeightMm * DISPLAY_SCALE

  const viewBoxShort = Math.min(displayWidth, displayHeight) + 30
  const handleR = Math.max(14, Math.min(28, viewBoxShort * 0.04))
  const handleOffset = handleR * 2.5
  const handleStroke = Math.max(1.5, handleR * 0.1)

  const getAllBounds = useCallback(() => {
    if (placedTools.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 }
    return [...placedTools.map(toolSpace), ...slotBoxes(fingerSlots, placedTools)].reduce(union)
  }, [placedTools, fingerSlots])

  const handleRecenter = useCallback(() => {
    const bounds = getAllBounds()
    const targetCenterX = binWidthMm / 2
    const targetCenterY = binHeightMm / 2
    const currentCenterX = (bounds.minX + bounds.maxX) / 2
    const currentCenterY = (bounds.minY + bounds.maxY) / 2
    const dx = targetCenterX - currentCenterX
    const dy = targetCenterY - currentCenterY

    onPlacedToolsChange(placedTools.map(tool => moveTool(tool, dx, dy)))
    if (fingerSlots.length > 0) onFingerSlotsChange?.(fingerSlots.map(slot => moveSlot(slot, dx, dy)))
  }, [getAllBounds, binWidthMm, binHeightMm, placedTools, onPlacedToolsChange, fingerSlots, onFingerSlotsChange])

  const screenToMm = useCallback((clientX: number, clientY: number) => {
    if (!svgRef.current) return { x: 0, y: 0 }
    const rect = svgRef.current.getBoundingClientRect()
    const viewBoxWidth = displayWidth + 70
    const viewBoxHeight = displayHeight + 30
    const scaleX = viewBoxWidth / rect.width
    const scaleY = viewBoxHeight / rect.height
    const scale = Math.max(scaleX, scaleY)
    const offsetX = (rect.width * scale - viewBoxWidth) / 2
    const offsetY = (rect.height * scale - viewBoxHeight) / 2
    const svgX = (clientX - rect.left) * scale - offsetX - 10
    const svgY = (clientY - rect.top) * scale - offsetY - 10
    return { x: svgX / DISPLAY_SCALE, y: svgY / DISPLAY_SCALE }
  }, [displayWidth, displayHeight])

  const snapToGrid = useCallback((v: number) => {
    if (!snapEnabled) return v
    return snapToGridUtil(v, snapGrid)
  }, [snapEnabled, snapGrid])

  const handleToolMouseDown = (toolId: string) => (e: React.MouseEvent) => {
    if (activeTool === 'choose-cutout-tool') return
    if (activeTool !== 'select') return
    e.stopPropagation()
    const tool = placedTools.find(t => t.id === toolId)
    if (!tool) return

    setSelection({ type: 'tool', toolId })
    const pos = screenToMm(e.clientX, e.clientY)
    setDragging({
      type: 'tool',
      toolId,
      startX: pos.x,
      startY: pos.y,
      origPoints: tool.points.map(p => ({ x: p.x, y: p.y })),
      origHoles: tool.finger_holes.map(fh => ({ id: fh.id, x: fh.x, y: fh.y, rotation: fh.rotation ?? 0 })),
      origInteriorRings: (tool.interior_rings ?? []).map(ring => ring.map(p => ({ x: p.x, y: p.y }))),
    })
  }

  const handleChooseCutoutTool = (toolId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setSelection({ type: 'tool', toolId })
    setCutoutToolId(toolId)
    setActiveTool('cutout')
  }

  const stopClick = (e: React.MouseEvent) => e.stopPropagation()
  const stopClickUnlessText = (e: React.MouseEvent) => { if (activeTool === 'select' || activeTool === 'choose-cutout-tool') e.stopPropagation() }

  const startCutout = (shape: CutoutShape = cutoutShape) => {
    if (placedTools.length === 0) return
    // a grip goes on whichever tool's edge is nearest, so there is nothing to choose
    const selectedId = selection?.type === 'tool' || selection?.type === 'hole' ? selection.toolId : null
    const ownerId = isGrip(shape) ? null : selectedId ?? (placedTools.length === 1 ? placedTools[0].id : null)
    setCutoutToolId(ownerId)
    setCutoutHover(null)
    setActiveTool(ownerId || isGrip(shape) ? 'cutout' : 'choose-cutout-tool')
  }

  const changeCutoutShape = (shape: CutoutShape) => {
    saveSettings({ cutoutShape: shape })
    if (activeTool === 'cutout' || activeTool === 'choose-cutout-tool') startCutout(shape)
  }

  const gripAt = (pos: { x: number; y: number }, id: string) => {
    const target = nearestToolEdge(placedTools, pos.x, pos.y)
    const tool = placedTools.find(t => t.id === target?.toolId)
    if (!target || !tool) return null
    const hole: FingerHole = { id, ...target.edge, rotation: 0, ...getCutoutDefaults(cutoutShape), shape: cutoutShape, bin_override: true }
    return { hole, tool }
  }

  const nameOf = (toolId: string) => placedTools.find(t => t.id === toolId)?.name || 'this tool'

  const addSlot = () => {
    changeActiveTool('select')
    setNoRow(!addSlotTo(placedTools))
  }

  const addSlotTo = (tools: PlacedTool[]): boolean => {
    // a slot whose tools were all taken away or moved off it is not cut, so it makes way
    const kept = fingerSlots.filter(s => resolveSlot(s, tools))
    const slot = planSlot(tools, kept, newSlotId(), getCutoutDefaults('pinch'))
    if (!slot) return false
    applySlot([...kept, slot], slot, withoutBinGrips(tools, slot))
    setSelection({ type: 'slot', slotId: slot.id })
    return true
  }

  // the tools side by side, when that would not disturb another slot or overfill the bin
  const linedUp = (() => {
    if (!noRow || fingerSlots.some(s => resolveSlot(s, placedTools))) return null
    const tools = lineUp(placedTools)
    const slot = planSlot(tools, [], 'preview', getCutoutDefaults('pinch'))
    return slot && (!gripSpace || spaceOutWithin(slot, [slot], withoutBinGrips(tools, slot), gripSpace)) ? tools : null
  })()

  // fingers need more room than tools usually leave each other, so a slot also spaces them out
  const applySlot = (slots: FingerSlot[], slot: FingerSlot, tools: PlacedTool[]) => {
    const spaced = gripSpace ? spaceOutWithin(slot, slots, tools, gripSpace) : { tools: spaceOut(slot, tools), slots }
    onPlacedToolsChange(spaced?.tools ?? tools)
    onFingerSlotsChange?.(spaced?.slots ?? slots)
  }

  const handleSlotMouseDown = (slotId: string, e: React.MouseEvent) => {
    const slot = fingerSlots.find(s => s.id === slotId)
    if (!slot || activeTool !== 'select') return
    e.stopPropagation()
    setSelection({ type: 'slot', slotId })
    const pos = screenToMm(e.clientX, e.clientY)
    setDragging({ type: 'slot', slotId, startX: pos.x, startY: pos.y, origAt: slot.at })
  }

  const handleDeleteSlot = () => {
    if (selection?.type !== 'slot') return
    onFingerSlotsChange?.(fingerSlots.filter(s => s.id !== selection.slotId))
    setSelection(null)
  }

  const changeActiveTool = (next: Tool) => {
    setNoRow(false)
    setActiveTool(next)
    if (next !== 'cutout') { setCutoutToolId(null); setCutoutHover(null) }
  }

  const handleRotateMouseDown = (toolId: string) => (e: React.MouseEvent) => {
    e.stopPropagation()
    const tool = placedTools.find(t => t.id === toolId)
    if (!tool) return

    const pos = screenToMm(e.clientX, e.clientY)
    const centerX = tool.points.reduce((sum, p) => sum + p.x, 0) / tool.points.length
    const centerY = tool.points.reduce((sum, p) => sum + p.y, 0) / tool.points.length
    const startAngle = Math.atan2(pos.y - centerY, pos.x - centerX)

    setDragging({
      type: 'rotate', toolId,
      centerX, centerY, startAngle,
      origRotation: tool.rotation || 0,
      origPoints: tool.points.map(p => ({ x: p.x, y: p.y })),
      origHoles: tool.finger_holes.map(fh => ({ id: fh.id, x: fh.x, y: fh.y, rotation: fh.rotation ?? 0 })),
      origInteriorRings: (tool.interior_rings ?? []).map(ring => ring.map(p => ({ x: p.x, y: p.y }))),
    })
  }

  const handleLabelMouseDown = (labelId: string) => (e: React.MouseEvent) => {
    e.stopPropagation()
    const label = textLabels.find(l => l.id === labelId)
    if (!label) return

    setSelection({ type: 'label', labelId })
    const pos = screenToMm(e.clientX, e.clientY)
    setDragging({
      type: 'label', labelId,
      startX: pos.x, startY: pos.y,
      origX: label.x, origY: label.y,
    })
  }

  const handleLabelRotateMouseDown = (labelId: string) => (e: React.MouseEvent) => {
    e.stopPropagation()
    const label = textLabels.find(l => l.id === labelId)
    if (!label) return

    const pos = screenToMm(e.clientX, e.clientY)
    const startAngle = Math.atan2(pos.y - label.y, pos.x - label.x)
    setDragging({
      type: 'rotate-label', labelId,
      centerX: label.x, centerY: label.y,
      startAngle, origRotation: label.rotation,
    })
  }

  const handleLabelDoubleClick = (labelId: string) => (e: React.MouseEvent) => {
    e.stopPropagation()
    const label = textLabels.find(l => l.id === labelId)
    if (!label) return
    setEditingLabelId(labelId)
    setEditingText(label.text)
    setSelection({ type: 'label', labelId })
  }

  const commitEditingLabel = useCallback(() => {
    if (!editingLabelId) return
    const trimmed = editingText.trim()
    if (trimmed) {
      onTextLabelsChange(textLabels.map(l =>
        l.id === editingLabelId ? { ...l, text: trimmed } : l
      ))
    } else {
      onTextLabelsChange(textLabels.filter(l => l.id !== editingLabelId))
      setSelection(null)
    }
    setEditingLabelId(null)
    setEditingText('')
  }, [editingLabelId, editingText, textLabels, onTextLabelsChange])

  useEffect(() => {
    if (editingLabelId && editInputRef.current) {
      editInputRef.current.focus()
      editInputRef.current.select()
    }
  }, [editingLabelId])

  const pointInRing = useCallback((px: number, py: number, ring: { x: number; y: number }[]) => {
    let inside = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i].x, yi = ring[i].y
      const xj = ring[j].x, yj = ring[j].y
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) {
        inside = !inside
      }
    }
    return inside
  }, [])

  const isInsideCutout = useCallback((px: number, py: number) => {
    for (const tool of toolsRef.current) {
      if (!pointInRing(px, py, tool.points)) continue
      let inIsland = false
      for (const ring of (tool.interior_rings ?? [])) {
        if (pointInRing(px, py, ring)) { inIsland = true; break }
      }
      if (!inIsland) return true
    }
    return false
  }, [pointInRing])

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!dragging) return
    const clientX = e.clientX
    const clientY = e.clientY

    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      const pos = screenToMm(clientX, clientY)
      const currentTools = toolsRef.current
      const onChange = onChangeRef.current
      const currentLabels = textLabelsRef.current
      const onLabelsChange = onTextLabelsChangeRef.current

      if (dragging.type === 'tool') {
        const origCenterX = dragging.origPoints.reduce((sum, p) => sum + p.x, 0) / dragging.origPoints.length
        const origCenterY = dragging.origPoints.reduce((sum, p) => sum + p.y, 0) / dragging.origPoints.length
        const rawDx = pos.x - dragging.startX
        const rawDy = pos.y - dragging.startY
        const newCenterX = snapToGrid(origCenterX + rawDx)
        const newCenterY = snapToGrid(origCenterY + rawDy)
        const dx = newCenterX - origCenterX
        const dy = newCenterY - origCenterY
        const updated = currentTools.map(tool => {
          if (tool.id !== dragging.toolId) return tool
          return {
            ...tool,
            points: dragging.origPoints.map(p => ({ x: p.x + dx, y: p.y + dy })),
            finger_holes: tool.finger_holes.map(fh => {
              const orig = dragging.origHoles.find(h => h.id === fh.id)
              if (!orig) return fh
              return { ...fh, x: orig.x + dx, y: orig.y + dy }
            }),
            interior_rings: dragging.origInteriorRings.map(ring =>
              ring.map(p => ({ x: p.x + dx, y: p.y + dy }))
            ),
          }
        })
        onChange(updated)
      } else if (dragging.type === 'rotate') {
        const currentAngle = Math.atan2(pos.y - dragging.centerY, pos.x - dragging.centerX)
        const deltaAngle = currentAngle - dragging.startAngle
        const cos = Math.cos(deltaAngle)
        const sin = Math.sin(deltaAngle)
        const cx = dragging.centerX
        const cy = dragging.centerY

        const deltaDeg = deltaAngle * (180 / Math.PI)
        const updated = currentTools.map(tool => {
          if (tool.id !== dragging.toolId) return tool
          return {
            ...tool,
            rotation: (dragging.origRotation + deltaDeg) % 360,
            points: dragging.origPoints.map(p => {
              const pdx = p.x - cx
              const pdy = p.y - cy
              return { x: cx + pdx * cos - pdy * sin, y: cy + pdx * sin + pdy * cos }
            }),
            finger_holes: tool.finger_holes.map(fh => {
              const orig = dragging.origHoles.find(h => h.id === fh.id)
              if (!orig) return fh
              const fdx = orig.x - cx
              const fdy = orig.y - cy
              return { ...fh, x: cx + fdx * cos - fdy * sin, y: cy + fdx * sin + fdy * cos, rotation: (orig.rotation + deltaDeg) % 360 }
            }),
            interior_rings: dragging.origInteriorRings.map(ring =>
              ring.map(p => {
                const pdx = p.x - cx
                const pdy = p.y - cy
                return { x: cx + pdx * cos - pdy * sin, y: cy + pdx * sin + pdy * cos }
              })
            ),
          }
        })
        onChange(updated)
      } else if (dragging.type === 'hole') {
        const x = snapToGrid(dragging.origX + pos.x - dragging.startX)
        const y = snapToGrid(dragging.origY + pos.y - dragging.startY)
        onChange(currentTools.map(t => t.id === dragging.toolId ? {
          ...t, finger_holes: t.finger_holes.map(fh => {
            if (fh.id !== dragging.holeId) return fh
            // a grip slides along the edge under the pointer, whatever the snap grid
            const at = isGrip(fh.shape) ? nearestEdge(t.points, pos.x, pos.y).edge : { x, y }
            return { ...fh, ...at, bin_override: true }
          }),
        } : t))
      } else if (dragging.type === 'resize-hole') {
        const radius = resizeRoundCutout(dragging.centerX, dragging.centerY, pos.x, pos.y)
        onChange(currentTools.map(t => t.id === dragging.toolId ? {
          ...t, finger_holes: t.finger_holes.map(fh => fh.id === dragging.holeId ? { ...fh, radius, bin_override: true } : fh),
        } : t))
      } else if (dragging.type === 'slot') {
        const moved = slotsRef.current.map(s => s.id === dragging.slotId
          ? { ...s, at: snapToGrid(dragging.origAt + (s.axis === 'x' ? pos.y - dragging.startY : pos.x - dragging.startX)) } : s)
        // it stops where it would leave the last of its tools
        if (moved.every(s => s.id !== dragging.slotId || resolveSlot(s, currentTools))) onSlotsChangeRef.current?.(moved)
      } else if (dragging.type === 'divider') {
        onChange(currentTools.map(t => t.id === dragging.toolId && t.depth_split ? {
          ...t, depth_split: { ...t.depth_split, position: positionAt(depthDivider(t.depth_split, t), pos.x, pos.y) },
        } : t))
      } else if (dragging.type === 'label') {
        const dx = pos.x - dragging.startX
        const dy = pos.y - dragging.startY
        const newX = snapToGrid(dragging.origX + dx)
        const newY = snapToGrid(dragging.origY + dy)
        // prevent straddling: label must stay in the same zone it started in
        const wasInCutout = isInsideCutout(dragging.origX, dragging.origY)
        const nowInCutout = isInsideCutout(newX, newY)
        if (wasInCutout !== nowInCutout) return
        const updated = currentLabels.map(l => {
          if (l.id !== dragging.labelId) return l
          return { ...l, x: newX, y: newY }
        })
        onLabelsChange(updated)
      } else if (dragging.type === 'rotate-label') {
        const currentAngle = Math.atan2(pos.y - dragging.centerY, pos.x - dragging.centerX)
        const deltaAngle = (currentAngle - dragging.startAngle) * (180 / Math.PI)
        const updated = currentLabels.map(l => {
          if (l.id !== dragging.labelId) return l
          return { ...l, rotation: (dragging.origRotation + deltaAngle) % 360 }
        })
        onLabelsChange(updated)
      }
    })
  }, [dragging, screenToMm, snapToGrid, isInsideCutout])

  const handleMouseUp = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    setDragging(null)
  }, [])

  useEffect(() => {
    if (dragging) {
      window.addEventListener('mousemove', handleMouseMove)
      window.addEventListener('mouseup', handleMouseUp)
      return () => {
        window.removeEventListener('mousemove', handleMouseMove)
        window.removeEventListener('mouseup', handleMouseUp)
      }
    }
  }, [dragging, handleMouseMove, handleMouseUp])

  const handleDeleteTool = () => {
    if (selection?.type !== 'tool') return
    onPlacedToolsChange(placedTools.filter(t => t.id !== selection.toolId))
    setSelection(null)
  }

  const handleDeleteLabel = () => {
    if (selection?.type !== 'label') return
    onTextLabelsChange(textLabels.filter(l => l.id !== selection.labelId))
    setSelection(null)
  }

  const commitPendingLabel = useCallback(() => {
    if (!pendingLabel || !pendingText.trim()) {
      setPendingLabel(null)
      setPendingText('')
      return
    }
    const newLabel: TextLabel = {
      id: `tl-${Date.now()}`,
      text: pendingText.trim(),
      x: pendingLabel.x,
      y: pendingLabel.y,
      font_size: getSettings().textSize ?? DEFAULT_TEXT_SIZE,
      rotation: 0,
      emboss: true,
      depth: 0.5,
    }
    onTextLabelsChange([...textLabels, newLabel])
    setSelection({ type: 'label', labelId: newLabel.id })
    setPendingLabel(null)
    setPendingText('')
  }, [pendingLabel, pendingText, textLabels, onTextLabelsChange])

  const handleBackgroundClick = (e: React.MouseEvent) => {
    setNoRow(false)
    if (activeTool === 'cutout') {
      const pos = screenToMm(e.clientX, e.clientY)
      if (pos.x < 0 || pos.x > binWidthMm || pos.y < 0 || pos.y > binHeightMm) return
      const id = newBinCutoutId()
      const grip = isGrip(cutoutShape) ? gripAt(pos, id) : null
      const tool = grip?.tool ?? placedTools.find(t => t.id === cutoutToolId)
      if (!tool) return
      const hole: FingerHole = grip?.hole ?? {
        id,
        x: snapToGrid(pos.x), y: snapToGrid(pos.y), rotation: 0,
        ...getCutoutDefaults(cutoutShape), shape: cutoutShape, bin_override: true,
      }
      onPlacedToolsChange(placedTools.map(t => t.id === tool.id ? { ...t, finger_holes: [...t.finger_holes, hole] } : t))
      setSelection({ type: 'hole', toolId: tool.id, holeId: hole.id })
      changeActiveTool('select')
      return
    }
    if (activeTool === 'choose-cutout-tool') return
    if (activeTool === 'text') {
      if (pendingLabel) {
        commitPendingLabel()
        return
      }
      const pos = screenToMm(e.clientX, e.clientY)
      if (pos.x >= 0 && pos.x <= binWidthMm && pos.y >= 0 && pos.y <= binHeightMm) {
        setPendingLabel({ x: snapToGrid(pos.x), y: snapToGrid(pos.y) })
        setPendingText('')
      }
      return
    }

    setSelection(null)
  }

  useEffect(() => {
    if (pendingLabel && pendingInputRef.current) {
      pendingInputRef.current.focus()
    }
  }, [pendingLabel])

  const selectedLabel = selection?.type === 'label'
    ? textLabels.find(l => l.id === selection.labelId)
    : null

  const selectedTool = selection?.type === 'tool'
    ? placedTools.find(t => t.id === selection.toolId)
    : null

  const selectedHole = selection?.type === 'hole'
    ? placedTools
        .find(t => t.id === selection.toolId)
        ?.finger_holes.find(fh => fh.id === selection.holeId)
    : null
  const selectedHoleTool = selection?.type === 'hole' ? placedTools.find(t => t.id === selection.toolId) : null
  const selectedSlot = selection?.type === 'slot' ? fingerSlots.find(s => s.id === selection.slotId) : null
  const selectedSlotArea = selectedSlot ? resolveSlot(selectedSlot, placedTools) : null
  const cutoutTool = cutoutToolId ? placedTools.find(t => t.id === cutoutToolId) : null

  const gripPreview = (() => {
    if (activeTool !== 'cutout' || !isGrip(cutoutShape) || !cutoutHover) return null
    const target = gripAt(cutoutHover, 'cutout-preview')
    const grip = target && resolveGrip(target.hole, target.tool.points)
    if (!grip) return null
    const reason = gripBlocked(grip, gripSpace ?? null, placedTools.map(t => t.points))
    return { ...target, outline: target.tool.points, blocked: reason && gripBlockedText(reason) }
  })()

  const updateSelectedLabel = (updates: Partial<TextLabel>) => {
    if (selection?.type !== 'label') return
    onTextLabelsChange(textLabels.map(l => {
      if (l.id !== selection.labelId) return l
      return { ...l, ...updates }
    }))
  }

  const setCutoutDepthOverride = (toolId: string, depth: number | null) => {
    onPlacedToolsChange(placedTools.map(t =>
      t.id === toolId ? { ...t, depth_override: depth } : t
    ))
  }

  const setDepthSplit = (toolId: string, split: DepthSplit | null) => {
    onPlacedToolsChange(placedTools.map(t => t.id === toolId ? { ...t, depth_split: split } : t))
  }

  const setShapedFloor = (toolId: string, shaped_floor: boolean) => {
    onPlacedToolsChange(placedTools.map(t => t.id === toolId ? { ...t, shaped_floor } : t))
  }

  const setHoleDepthOverride = (toolId: string, holeId: string, depth: number | null) => {
    onPlacedToolsChange(placedTools.map(t => {
      if (t.id !== toolId) return t
      return {
        ...t,
        finger_holes: t.finger_holes.map(fh =>
          fh.id === holeId ? { ...fh, depth_override: depth } : fh
        ),
      }
    }))
  }

  const updateSelectedHole = (updates: Partial<FingerHole>) => {
    if (selection?.type !== 'hole') return
    onPlacedToolsChange(placedTools.map(t => t.id === selection.toolId ? {
      ...t, finger_holes: t.finger_holes.map(fh => fh.id === selection.holeId ? { ...fh, ...updates, bin_override: true } : fh),
    } : t))
  }

  // a shaped floor takes the place of the contrast insert
  const insertUnder = (tool: PlacedTool) => hasShapedFloor(tool, shapedToolIds?.has(tool.tool_id) ?? false) ? 0 : insertAllowance

  // the deepest part of a tool's pocket
  const pocketDepthFor = (tool: PlacedTool) => Math.max(...[tool.depth_override ?? defaultCutoutDepth, ...(tool.depth_split ? [tool.depth_split.depth] : [])]
    .map(depth => Math.min(maxCutoutDepth, Math.max(5, depth + insertUnder(tool)))))

  const blockedSlots = new Map(fingerSlots.flatMap(slot => {
    const area = resolveSlot(slot, placedTools)
    const reason = area && slotBlocked(slot, area, gripSpace ?? null, nameOf)
    return reason ? [[slot.id, reason] as const] : []
  }))

  // the best grip spots for a tool, leaving out the grip that is being moved
  const suggestionsFor = (tool: PlacedTool, moving?: FingerHole) => {
    const existing = tool.finger_holes.filter(h => h.id !== moving?.id)
    const others = placedTools.map(t => (t.id === tool.id ? { ...t, finger_holes: existing } : t))
    const pocketDepth = (depth: number) => Math.min(maxCutoutDepth, Math.max(5, depth))
    const depths = [tool.depth_override ?? defaultCutoutDepth, ...(tool.depth_split ? [tool.depth_split.depth] : [])]
    const insert = insertUnder(tool)
    return suggestGrips({
      points: tool.points,
      existing,
      outlines: placedTools.map(t => t.points),
      sizes: moving ? { pinch: moving, lift: moving } : { pinch: getCutoutDefaults('pinch'), lift: getCutoutDefaults('lift') },
      thickness: toolThickness?.get(tool.tool_id) ?? null,
      bin: {
        pocketDepth: Math.max(...depths.map(pocketDepth)),
        restDepth: Math.max(...depths.map(depth => pocketDepth(depth + insert))) - insert,
        maxDepth: maxCutoutDepth,
        space: gripSpace,
        contents: others.map(toolSpace).reduce(union),
        cellsFor,
      },
    })
  }

  const addSuggestedGrip = (tool: PlacedTool): boolean => {
    const best = suggestionsFor(tool)[0]
    if (!best) return false
    const hole: FingerHole = { id: newBinCutoutId(), rotation: 0, ...getCutoutDefaults(best.shape), ...best, bin_override: true }
    onPlacedToolsChange(placedTools.map(t => t.id === tool.id ? { ...t, finger_holes: [...t.finger_holes, hole] } : t))
    setSelection({ type: 'hole', toolId: tool.id, holeId: hole.id })
    return true
  }

  const tryAnotherSpot = (tool: PlacedTool, hole: FingerHole): boolean => {
    const next = nextSuggestion(suggestionsFor(tool, hole), hole, tool.points)
    if (!next) return false
    updateSelectedHole({ ...(next.shape === hole.shape ? {} : changeShape(hole, next.shape)), x: next.x, y: next.y })
    return true
  }

  const removeSelectedHole = () => {
    if (selection?.type !== 'hole') return
    onPlacedToolsChange(placedTools.map(t => t.id === selection.toolId ? {
      ...t, finger_holes: t.finger_holes.filter(fh => fh.id !== selection.holeId || !fh.bin_override || !fh.id.startsWith('bin-fh-')).map(fh =>
        fh.id === selection.holeId ? { ...fh, disabled: true, bin_override: true } : fh),
    } : t))
    setSelection(null)
  }

  useDeleteShortcut(
    () => {
      if (selection?.type === 'tool') handleDeleteTool()
      if (selection?.type === 'label') handleDeleteLabel()
      if (selection?.type === 'hole') removeSelectedHole()
      if (selection?.type === 'slot') handleDeleteSlot()
    },
    selection?.type === 'tool' || selection?.type === 'slot' || selection?.type === 'label' || selection?.type === 'hole',
  )

  const handleHoleClick = (toolId: string, holeId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setSelection({ type: 'hole', toolId, holeId })
    if (activeTool !== 'select') return
    const hole = placedTools.find(t => t.id === toolId)?.finger_holes.find(fh => fh.id === holeId)
    if (!hole) return
    const pos = screenToMm(e.clientX, e.clientY)
    setDragging({ type: 'hole', toolId, holeId, startX: pos.x, startY: pos.y, origX: hole.x, origY: hole.y })
  }

  const handleHoleResizeMouseDown = (toolId: string, holeId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const hole = placedTools.find(t => t.id === toolId)?.finger_holes.find(fh => fh.id === holeId)
    if (!hole) return
    setDragging({ type: 'resize-hole', toolId, holeId, centerX: hole.x, centerY: hole.y })
  }

  const handleDividerMouseDown = (toolId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    setDragging({ type: 'divider', toolId })
  }

  const handleEditingLabelKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') commitEditingLabel()
    if (e.key === 'Escape') { setEditingLabelId(null); setEditingText('') }
  }

  const handlePendingLabelKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') commitPendingLabel()
    if (e.key === 'Escape') { setPendingLabel(null); setPendingText('') }
  }

  return (
    <div className="h-full w-full relative">
      {/* floating toolbar */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex justify-center">
        <div className="toolbar pointer-events-auto max-w-full px-1.5 py-1">
        <ScrollRow className="flex items-center gap-0.5">
        <BinEditorToolbar
          activeTool={activeTool}
          setActiveTool={changeActiveTool}
          onStartCutout={() => startCutout()}
          snapEnabled={snapEnabled}
          setSnapEnabled={setSnapEnabled}
          snapGrid={snapGrid}
          setSnapGrid={setSnapGrid}
          handleRecenter={handleRecenter}
          onAddSlot={onFingerSlotsChange && placedTools.length > 1 ? addSlot : undefined}
          selectedLabel={selectedLabel ?? null}
          onRemoveLabel={handleDeleteLabel}
          onUpdateLabel={updateSelectedLabel}
          cutoutShape={cutoutShape}
          onCutoutShapeChange={changeCutoutShape}
        />
        </ScrollRow>
        </div>
      </div>
      {(activeTool === 'choose-cutout-tool' || activeTool === 'cutout') && (
        <div role="status" className="absolute top-16 inset-x-3 mx-auto w-fit z-20 panel rounded-lg px-3 py-2 text-xs text-text-primary shadow-pop">
          {isGrip(cutoutShape) ? gripPreview ? <>{cutoutShape === 'pinch' ? 'Pinch' : 'Lift'} <strong>{gripPreview.tool.name}</strong> here. {gripPreview.blocked ?? 'A finger fits.'}</> : 'Tap a tool where you want to grab it. Press Select to cancel.'
            : cutoutTool ? <>Placing {cutoutShapeLabel(cutoutShape)} for <strong>{cutoutTool.name}</strong>. Tap anywhere in the bin, including beside its outline. Press Select to cancel.</> : 'Tap the tool that should own the cutout.'}
        </div>
      )}
      {noRow && (
        <div role="status" className="absolute top-16 inset-x-3 mx-auto w-fit z-20 panel rounded-lg px-3 py-2 text-xs text-text-primary shadow-pop">
          A finger slot serves two or more tools lying side by side. {linedUp ? '' : 'Line some up, then try again.'}
          {linedUp && (
            <button onClick={() => { setNoRow(false); addSlotTo(linedUp) }} className="ml-1 min-h-7 font-medium text-accent hover:underline coarse:min-h-11">
              Line the tools up
            </button>
          )}
        </div>
      )}
      {selectedSlot && selectedSlotArea && activeTool === 'select' && (
        <BinSlotInspector
          slot={selectedSlot} area={selectedSlotArea} tools={placedTools} nameOf={nameOf}
          pocketDepthOf={id => pocketDepthFor(placedTools.find(t => t.id === id)!)} maxDepth={maxCutoutDepth}
          blocked={slotBlocked(selectedSlot, selectedSlotArea, gripSpace ?? null, nameOf)}
          onSpaceOut={!gripSpace || spaceOutWithin(selectedSlot, fingerSlots, placedTools, gripSpace) ? () => applySlot(fingerSlots, selectedSlot, placedTools) : undefined}
          onUpdate={updates => onFingerSlotsChange?.(fingerSlots.map(s => s.id === selectedSlot.id ? { ...s, ...updates } : s))}
          onRemove={handleDeleteSlot}
        />
      )}
      {selectedHole && selectedHoleTool && activeTool === 'select' && (
        <BinCutoutInspector
          hole={selectedHole} tool={selectedHoleTool} placedTools={placedTools} binDepth={defaultCutoutDepth} maxDepth={maxCutoutDepth}
          thickness={toolThickness?.get(selectedHoleTool.tool_id) ?? null}
          wallWarning={cutoutWarnings?.get(selectedHoleTool.id)?.get(selectedHole.id)}
          onUpdate={updateSelectedHole} onDepthChange={d => setHoleDepthOverride(selectedHoleTool.id, selectedHole.id, d)}
          onTryAnother={() => tryAnotherSpot(selectedHoleTool, selectedHole)} onRemove={removeSelectedHole}
        />
      )}
      {selectedTool && activeTool === 'select' && (
        <BinToolInspector
          key={selectedTool.id} tool={selectedTool} binDepth={defaultCutoutDepth} maxDepth={maxCutoutDepth}
          smoothed={smoothedToolIds?.has(selectedTool.tool_id) ?? false} smoothLevel={smoothLevels?.get(selectedTool.tool_id) ?? 0.5}
          onShapedFloorChange={shapedToolIds?.has(selectedTool.tool_id) ? shaped => setShapedFloor(selectedTool.id, shaped) : undefined}
          onSuggestGrip={() => addSuggestedGrip(selectedTool)}
          onSmoothingChange={onSmoothingChange}
          thickness={toolThickness?.get(selectedTool.tool_id) ?? null} onThicknessChange={onThicknessChange} insertHeight={insertUnder(selectedTool)}
          onDepthChange={d => setCutoutDepthOverride(selectedTool.id, d)} onDepthSplitChange={split => setDepthSplit(selectedTool.id, split)} onEdit={onEditTool} onRemove={handleDeleteTool}
        />
      )}
      <BinEditorCanvas
        svgRef={svgRef}
        displayWidth={displayWidth}
        displayHeight={displayHeight}
        gridX={gridX}
        gridY={gridY}
        partialBins={partialBins}
        partialBinsValues={partialBinsValues}
        wallThickness={wallThickness}
        placedTools={placedTools}
        oversizedToolIds={oversizedToolIds}
        cutoutWarnings={cutoutWarnings}
        selection={selection}
        onHoleClick={handleHoleClick}
        fingerSlots={fingerSlots}
        blockedSlots={blockedSlots}
        onSlotMouseDown={handleSlotMouseDown}
        textLabels={textLabels}
        editingLabelId={editingLabelId}
        editingText={editingText}
        pendingLabel={pendingLabel}
        pendingLabelText={pendingText}
        smoothedToolIds={smoothedToolIds}
        smoothLevels={smoothLevels}
        activeTool={activeTool}
        cutoutToolId={cutoutToolId}
        cutoutHover={cutoutHover}
        cutoutShape={cutoutShape}
        gripPreview={gripPreview}
        onCutoutHover={e => setCutoutHover(e ? screenToMm(e.clientX, e.clientY) : null)}
        onHoleResizeMouseDown={handleHoleResizeMouseDown}
        binWidthMm={binWidthMm}
        binHeightMm={binHeightMm}
        defaultCutoutDepth={defaultCutoutDepth}
        maxCutoutDepth={maxCutoutDepth}
        insertAllowance={insertAllowance}
        halfGridBase={halfGridBase}
        handleR={handleR}
        handleStroke={handleStroke}
        handleOffset={handleOffset}
        pendingInputRef={pendingInputRef}
        editInputRef={editInputRef}
        handleToolMouseDown={handleToolMouseDown}
        onChooseCutoutTool={handleChooseCutoutTool}
        handleRotateMouseDown={handleRotateMouseDown}
        onDividerMouseDown={handleDividerMouseDown}
        handleLabelMouseDown={handleLabelMouseDown}
        handleLabelRotateMouseDown={handleLabelRotateMouseDown}
        handleLabelDoubleClick={handleLabelDoubleClick}
        handleBackgroundClick={handleBackgroundClick}
        stopClick={stopClick}
        stopClickUnlessText={stopClickUnlessText}
        onEditingTextChange={setEditingText}
        onEditingLabelKeyDown={handleEditingLabelKeyDown}
        onEditingLabelBlur={commitEditingLabel}
        onPendingTextChange={setPendingText}
        onPendingLabelKeyDown={handlePendingLabelKeyDown}
        onPendingLabelBlur={commitPendingLabel}
      />
    </div>
  )
}
