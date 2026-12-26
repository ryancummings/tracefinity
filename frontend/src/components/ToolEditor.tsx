'use client'

import { useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo } from 'react'
import { Plus, ImageIcon, Eye, EyeOff } from 'lucide-react'
import type { CutoutShape, Point, FingerHole, ToolImageContext, AffineMatrix } from '@/types'
import { accuracyForEpsilon, cutPathData, simplifyEpsilon, snapToGrid as snapToGridUtil } from '@/lib/svg'
import { rotateAround, flipAround, scaleAround } from '@/lib/affine'
import { rotateGeometry, scaleGeometry, centroidOf, sizeOf } from '@/lib/geometry'
import {
  symmetrize, reflectPoint, reflectHole, constrainToAxis, partnerIndex,
  insertMirroredVertex, deleteMirroredVertex, findHolePartner, isHoleOnAxis, pinchSpansAxis,
  type SymmetryAxis, type KeepSide,
} from '@/lib/symmetry'
import { ScrollRow } from '@/components/ScrollRow'
import { useSettings } from '@/hooks/useSettings'
import { saveSettings } from '@/lib/settings'
import { DISPLAY_SCALE, SNAP_GRID, ZOOM_FACTOR, OUTLINE_SIZE_MIN, OUTLINE_SIZE_MAX } from '@/lib/constants'
import { POCKET_SHAPES, isRectangularCutout, resizeRectCutout, resizeRoundCutout } from '@/lib/cutouts'
import { nextSuggestion, suggestGrips } from '@/lib/gripSuggestions'
import { SuggestGripButton } from '@/components/SuggestGripButton'
import { GRIP_KINDS, changeShape, gripBlocked, gripBlockedText, isGrip, nearestEdge, resolveGrip } from '@/lib/grips'
import { toolFootprint } from '@/lib/toolPlacement'
import { BinInspectorPanel } from '@/components/BinInspectorPanel'
import { CutoutShapeOptions } from '@/components/CutoutShapeOptions'
import { DepthField, GripFields, PocketSizeFields } from '@/components/GripFields'
import { useHistory } from '@/hooks/useHistory'
import { useOutlineEraser } from '@/hooks/useOutlineEraser'
import { useDeleteShortcut } from '@/hooks/useDeleteShortcut'
import { CUTOUT_ICONS, ToolEditorToolbar, isPlacedShape } from '@/components/ToolEditorToolbar'
import { ToolEditorCanvas } from '@/components/ToolEditorCanvas'
import type { EditMode, Selection } from '@/components/ToolEditorToolbar'
import { getCutoutDefaults } from '@/lib/settings'
import { useTouchDrag } from '@/hooks/useTouchDrag'
import { sliderFill } from '@/lib/utils'
import { outlineShift, smoothingLabel, type Smoothing } from '@/lib/smoothing'
import { TIDY_MM, fitOutline, outlineFitter } from '@/lib/outlineFit'
import { SmoothingField } from '@/components/SmoothingField'
import { OutlinePointsField } from '@/components/OutlinePointsField'

interface Props {
  points: Point[]
  fingerHoles: FingerHole[]
  interiorRings?: Point[][]
  smoothed: boolean
  smoothLevel: number
  sourceImageContext?: ToolImageContext | null
  // moves with the outline, for whatever lies under it. the photo's unless given
  outlineTransform?: AffineMatrix | null
  showSourceImage?: boolean
  onShowSourceImageChange?: (show: boolean) => void
  sourceImageOpacity?: number
  onSourceImageOpacityChange?: (opacity: number) => void
  onImageTransformChange?: (transform: AffineMatrix) => void
  onPointsChange: (points: Point[]) => void
  onFingerHolesChange: (holes: FingerHole[]) => void
  onSmoothingChange: (smoothing: Smoothing) => void
  onInteriorRingsChange?: (rings: Point[][]) => void
  onAutoRotate?: () => Promise<number | null>
  autoRotating?: boolean
  // the tool's thickness in mm, when known
  thickness?: number | null
}

const PADDING_MM = 20

type DragState =
  | { type: 'vertex'; pointIdx: number }
  | { type: 'hole'; holeId: string; startX: number; startY: number; origX: number; origY: number; mirrorId?: string; onAxis?: boolean }
  | { type: 'resize'; holeId: string; startX: number; startY: number; origRadius: number; origWidth?: number; origHeight?: number; centerX: number; centerY: number; anchorX?: number; anchorY?: number; rotation?: number; mirrorId?: string }
  | { type: 'rotate-hole'; holeId: string; centerX: number; centerY: number; startAngle: number; origRotation: number; mirrorId?: string }
  | { type: 'rotate-polygon'; centerX: number; centerY: number; startAngle: number; origPoints: Point[]; origHoles: FingerHole[]; origRings: Point[][] }
  | { type: 'pan'; startClientX: number; startClientY: number; origPanX: number; origPanY: number; svgScale: number }
  | { type: 'axis' }
  | null

interface HistoryEntry {
  points: Point[]
  fingerHoles: FingerHole[]
  interiorRings: Point[][]
  imageTransform: AffineMatrix | null
  detailBase: Point[]
  detailLevel: number
}

export function ToolEditor({ points, fingerHoles, interiorRings, smoothed, smoothLevel, sourceImageContext, outlineTransform = sourceImageContext?.transform ?? null, showSourceImage = false, onShowSourceImageChange, sourceImageOpacity = 0.45, onSourceImageOpacityChange, onImageTransformChange, onPointsChange, onFingerHolesChange, onSmoothingChange, onInteriorRingsChange, onAutoRotate, autoRotating, thickness = null }: Props) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [selection, setSelection] = useState<Selection>(null)
  const [editMode, setEditMode] = useState<EditMode>('select')
  useTouchDrag(svgRef, editMode !== 'erase')
  const [smoothingOpen, setSmoothingOpen] = useState(false)
  const [dragging, setDragging] = useState<DragState>(null)
  // off by default: outline vertices carry the traced size, a 5mm lattice
  // would quantise corrections by up to ~3.5mm
  const { snapEnabled = false, snapGrid = SNAP_GRID } = useSettings()
  const setSnapEnabled = (enabled: boolean) => saveSettings({ snapEnabled: enabled })
  const setSnapGrid = (grid: number) => saveSettings({ snapGrid: grid })
  const [mirrorMode, setMirrorMode] = useState(false)
  const [symmetryAxis, setSymmetryAxis] = useState<SymmetryAxis | null>(null)
  const [keepSide, setKeepSide] = useState<KeepSide>('low')
  const [mirrorNote, setMirrorNote] = useState<string | null>(null)
  const [simplifyLevel, setSimplifyLevel] = useState(1)
  const simplifyLevelRef = useRef(1)
  // session-scoped "most accurate available" reference the slider re-derives from
  const baseRef = useRef<Point[] | null>(points.length > 0 ? points : null)
  const [fullPoints, setFullPoints] = useState(points)
  const pointsRef = useRef(points)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [cutoutOpen, setCutoutOpen] = useState(false)
  const [gripHover, setGripHover] = useState<Point | null>(null)
  const spaceHeld = useRef(false)
  const didPanRef = useRef(false)
  const mirrorModeRef = useRef(mirrorMode)
  const axisRef = useRef(symmetryAxis)
  const keepSideRef = useRef(keepSide)
  useEffect(() => { mirrorModeRef.current = mirrorMode }, [mirrorMode])
  useEffect(() => { axisRef.current = symmetryAxis }, [symmetryAxis])
  useEffect(() => { keepSideRef.current = keepSide }, [keepSide])

  const imageTransformRef = useRef<AffineMatrix | null>(outlineTransform)
  const onImageTransformRef = useRef(onImageTransformChange)

  // undo/redo
  const historyOnChange = useCallback((entry: HistoryEntry) => {
    baseRef.current = entry.detailBase
    setFullPoints(entry.detailBase)
    simplifyLevelRef.current = entry.detailLevel
    setSimplifyLevel(entry.detailLevel)
    onPointsChange(entry.points)
    onFingerHolesChange(entry.fingerHoles)
    onInteriorRingsChange?.(entry.interiorRings)
    // restore the photo transform captured with this entry so the source
    // image stays aligned with the outline across undo/redo
    if (entry.imageTransform) {
      imageTransformRef.current = entry.imageTransform
      onImageTransformRef.current?.(entry.imageTransform)
    }
  }, [onPointsChange, onFingerHolesChange, onInteriorRingsChange])

  const currentRings = interiorRings ?? []

  const { set: pushEntry, undo: handleUndo, redo: handleRedo, canUndo, canRedo } = useHistory<HistoryEntry>(
    { points, fingerHoles, interiorRings: currentRings, imageTransform: outlineTransform,
      detailBase: points, detailLevel: 1 },
    historyOnChange
  )

  // every entry snapshots the photo transform alongside the geometry;
  // rotate/flip pass their post-op transform explicitly
  const pushHistory = useCallback(
    (entry: Omit<HistoryEntry, 'imageTransform' | 'detailBase' | 'detailLevel'>,
      imageTransform: AffineMatrix | null = imageTransformRef.current,
      detailBase?: Point[]) => {
      const outlineChanged = entry.points !== pointsRef.current
      const nextBase = detailBase ?? (outlineChanged ? entry.points : baseRef.current ?? entry.points)
      const nextLevel = detailBase !== undefined || !outlineChanged ? simplifyLevelRef.current : 1
      baseRef.current = nextBase
      setFullPoints(nextBase)
      simplifyLevelRef.current = nextLevel
      setSimplifyLevel(nextLevel)
      pushEntry({ ...entry, imageTransform, detailBase: nextBase, detailLevel: nextLevel })
    },
    [pushEntry]
  )

  // local drag state: renders locally during drag, flushes to parent on mouseup
  const [dragPoints, setDragPoints] = useState<Point[] | null>(null)
  const [dragHoles, setDragHoles] = useState<FingerHole[] | null>(null)
  const [dragRings, setDragRings] = useState<Point[][] | null>(null)
  const displayPoints = dragPoints ?? points
  const displayHoles = dragHoles ?? fingerHoles
  const displayRings = dragRings ?? currentRings
  const cutPath = useMemo(
    () => cutPathData(displayPoints, displayRings, smoothed, smoothLevel, DISPLAY_SCALE),
    [displayPoints, displayRings, smoothed, smoothLevel]
  )
  const shift = useMemo(() => outlineShift(fullPoints, points), [fullPoints, points])

  // refs for stale closure avoidance
  const holesRef = useRef(fingerHoles)
  const dragPointsRef = useRef(dragPoints)
  const dragHolesRef = useRef(dragHoles)
  const dragRingsRef = useRef(dragRings)
  const onPointsRef = useRef(onPointsChange)
  const onHolesRef = useRef(onFingerHolesChange)
  const onRingsRef = useRef(onInteriorRingsChange)
  useEffect(() => { pointsRef.current = points }, [points])
  useEffect(() => { holesRef.current = fingerHoles }, [fingerHoles])
  useEffect(() => { dragPointsRef.current = dragPoints }, [dragPoints])
  useEffect(() => { dragHolesRef.current = dragHoles }, [dragHoles])
  useEffect(() => { dragRingsRef.current = dragRings }, [dragRings])
  useEffect(() => { onPointsRef.current = onPointsChange }, [onPointsChange])
  useEffect(() => { onHolesRef.current = onFingerHolesChange }, [onFingerHolesChange])
  useEffect(() => { onRingsRef.current = onInteriorRingsChange }, [onInteriorRingsChange])
  useEffect(() => { imageTransformRef.current = outlineTransform }, [outlineTransform])
  useEffect(() => { onImageTransformRef.current = onImageTransformChange }, [onImageTransformChange])
  const rotateDragRef = useRef<{ delta: number; cx: number; cy: number } | null>(null)
  const currentRingsRef = useRef(currentRings)
  useEffect(() => { currentRingsRef.current = currentRings }, [currentRings])
  const zoomRef = useRef(zoom)
  const panRef = useRef(pan)
  useEffect(() => { zoomRef.current = zoom }, [zoom])
  useEffect(() => { panRef.current = pan }, [pan])

  // compute viewBox from props (not drag state) so the coordinate frame stays stable during drag
  const bounds = (() => {
    if (points.length === 0) return { minX: -50, minY: -50, maxX: 50, maxY: 50 }
    return toolFootprint({ points, finger_holes: fingerHoles })
  })()

  const vbX = (bounds.minX - PADDING_MM) * DISPLAY_SCALE
  const vbY = (bounds.minY - PADDING_MM) * DISPLAY_SCALE
  const vbW = (bounds.maxX - bounds.minX + PADDING_MM * 2) * DISPLAY_SCALE
  const vbH = (bounds.maxY - bounds.minY + PADDING_MM * 2) * DISPLAY_SCALE

  // zoomed viewBox
  const zvbW = vbW / zoom
  const zvbH = vbH / zoom
  const zvbX = vbX + (vbW - zvbW) / 2 + pan.x
  const zvbY = vbY + (vbH - zvbH) / 2 + pan.y

  // grid lines (10mm spacing, centered on origin)
  const gridStep = 10
  const visMinX = zvbX / DISPLAY_SCALE
  const visMaxX = (zvbX + zvbW) / DISPLAY_SCALE
  const visMinY = zvbY / DISPLAY_SCALE
  const visMaxY = (zvbY + zvbH) / DISPLAY_SCALE
  const gridMinX = Math.floor(visMinX / gridStep) * gridStep
  const gridMaxX = Math.ceil(visMaxX / gridStep) * gridStep
  const gridMinY = Math.floor(visMinY / gridStep) * gridStep
  const gridMaxY = Math.ceil(visMaxY / gridStep) * gridStep

  const screenToMm = useCallback((clientX: number, clientY: number): Point => {
    if (!svgRef.current) return { x: 0, y: 0 }
    const rect = svgRef.current.getBoundingClientRect()
    const scaleX = zvbW / rect.width
    const scaleY = zvbH / rect.height
    const scale = Math.max(scaleX, scaleY)
    const offsetX = (rect.width * scale - zvbW) / 2
    const offsetY = (rect.height * scale - zvbH) / 2
    const svgX = (clientX - rect.left) * scale - offsetX + zvbX
    const svgY = (clientY - rect.top) * scale - offsetY + zvbY
    return { x: svgX / DISPLAY_SCALE, y: svgY / DISPLAY_SCALE }
  }, [zvbW, zvbH, zvbX, zvbY])

  const screenToMmRef = useRef(screenToMm)
  useEffect(() => { screenToMmRef.current = screenToMm }, [screenToMm])

  const mmPerPixel = useCallback(() => {
    if (!svgRef.current) return 1 / DISPLAY_SCALE
    const rect = svgRef.current.getBoundingClientRect()
    if (!rect.width || !rect.height) return 1 / DISPLAY_SCALE
    return Math.max(zvbW / rect.width, zvbH / rect.height) / DISPLAY_SCALE
  }, [zvbW, zvbH])

  // erasing one side of a mirrored outline would not do what the canvas shows
  const eraser = useOutlineEraser({
    active: editMode === 'erase' && !mirrorMode,
    toOutline: screenToMm,
    unitsPerPixel: mmPerPixel,
    current: () => ({ points: pointsRef.current, interior_rings: currentRingsRef.current }),
    onPreview: outline => {
      setDragPoints(outline.points)
      setDragRings(outline.interior_rings)
    },
    onCommit: (outline, start) => {
      if (outline.points !== start.points) onPointsRef.current(outline.points)
      if (outline.interior_rings !== start.interior_rings) onRingsRef.current?.(outline.interior_rings)
      pushHistory({ points: outline.points, fingerHoles: holesRef.current, interiorRings: outline.interior_rings })
      setDragPoints(null)
      setDragRings(null)
    },
    blocked: () => spaceHeld.current,
  })

  // scroll-to-zoom (needs passive: false for preventDefault)
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault()
      const factor = e.deltaY < 0 ? ZOOM_FACTOR : 1 / ZOOM_FACTOR
      const oldZoom = zoomRef.current
      const newZoom = Math.min(20, Math.max(0.5, oldZoom * factor))
      if (newZoom === oldZoom) return

      const rect = svg.getBoundingClientRect()
      const curPan = panRef.current

      const curW = vbW / oldZoom
      const curH = vbH / oldZoom
      const curX = vbX + (vbW - curW) / 2 + curPan.x
      const curY = vbY + (vbH - curH) / 2 + curPan.y

      const svgScale = Math.min(rect.width / curW, rect.height / curH)
      const padLeft = (rect.width - curW * svgScale) / 2
      const padTop = (rect.height - curH * svgScale) / 2
      const cursorX = curX + (e.clientX - rect.left - padLeft) / svgScale
      const cursorY = curY + (e.clientY - rect.top - padTop) / svgScale

      const newW = vbW / newZoom
      const newH = vbH / newZoom
      const newX = vbX + (vbW - newW) / 2 + curPan.x
      const newY = vbY + (vbH - newH) / 2 + curPan.y

      const newSvgScale = Math.min(rect.width / newW, rect.height / newH)
      const newPadLeft = (rect.width - newW * newSvgScale) / 2
      const newPadTop = (rect.height - newH * newSvgScale) / 2
      const newCursorX = newX + (e.clientX - rect.left - newPadLeft) / newSvgScale
      const newCursorY = newY + (e.clientY - rect.top - newPadTop) / newSvgScale

      setPan({ x: curPan.x + (cursorX - newCursorX), y: curPan.y + (cursorY - newCursorY) })
      setZoom(newZoom)
    }
    svg.addEventListener('wheel', handleWheel, { passive: false })
    return () => svg.removeEventListener('wheel', handleWheel)
  }, [vbW, vbH, vbX, vbY])

  // space key for pan mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) {
        spaceHeld.current = true
      }
    }
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceHeld.current = false
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
    }
  }, [])

  const snapToGrid = useCallback((v: number) => {
    if (!snapEnabled) return v
    return snapToGridUtil(v, snapGrid)
  }, [snapEnabled, snapGrid])

  const snapRef = useRef(snapToGrid)
  useEffect(() => { snapRef.current = snapToGrid }, [snapToGrid])

  // ---- symmetric editing ----
  const idCounter = useRef(0)
  const newHoleId = useCallback((seed: string) => `${seed}-m${++idCounter.current}`, [])

  // mirror one half onto the other, establishing the canonical symmetric order
  const applySymmetrize = useCallback((axis: SymmetryAxis, keep: KeepSide): boolean => {
    const result = symmetrize(pointsRef.current, holesRef.current, axis, keep, newHoleId)
    if (!result) {
      setMirrorNote('Outline crosses the axis more than twice — can’t mirror cleanly here.')
      return false
    }
    setMirrorNote(null)
    pushHistory({ points: result.points, fingerHoles: result.fingerHoles, interiorRings: currentRingsRef.current })
    onPointsRef.current(result.points)
    onHolesRef.current(result.fingerHoles)
    return true
  }, [newHoleId, pushHistory])

  const applySymmetrizeRef = useRef(applySymmetrize)
  useEffect(() => { applySymmetrizeRef.current = applySymmetrize }, [applySymmetrize])

  // ---- points slider (fewer <-> all) ----
  // Always re-derives from the session base, so it's lossless within a session.
  const fitterRef = useRef<{ base: Point[]; fitter: ReturnType<typeof outlineFitter> } | null>(null)
  const deriveSimplified = useCallback((level: number): Point[] | null => {
    const base = baseRef.current
    if (!base) return null
    if (level >= 1) return [...base]
    if (fitterRef.current?.base !== base) fitterRef.current = { base, fitter: outlineFitter(base) }
    return fitOutline(fitterRef.current.fitter, simplifyEpsilon(base, level))
  }, [])

  // a tap or a Tab key on the slider ends without a change to keep
  const simplifyPending = useRef(false)
  const previewSimplify = useCallback((level: number) => {
    simplifyPending.current = true
    simplifyLevelRef.current = level
    setSimplifyLevel(level)
    const next = deriveSimplified(level)
    if (next) onPointsRef.current(next)
  }, [deriveSimplified])

  const keepSimplified = useCallback((next: Point[]) => {
    pushHistory({ points: next, fingerHoles: holesRef.current, interiorRings: currentRingsRef.current },
      imageTransformRef.current, baseRef.current ?? next)
    onPointsRef.current(next)
  }, [pushHistory])

  const commitSimplify = useCallback(() => {
    if (!simplifyPending.current) return
    simplifyPending.current = false
    const next = deriveSimplified(simplifyLevelRef.current)
    if (next) keepSimplified(next)
  }, [deriveSimplified, keepSimplified])

  const tidyUp = useCallback(() => {
    if (!baseRef.current) return
    const level = accuracyForEpsilon(baseRef.current, TIDY_MM)
    const next = deriveSimplified(level)
    if (!next) return
    const now = pointsRef.current
    if (next.length === now.length && next.every(p => now.some(q => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6))) return
    simplifyPending.current = false
    simplifyLevelRef.current = level
    setSimplifyLevel(level)
    keepSimplified(next)
  }, [deriveSimplified, keepSimplified])

  const toggleMirror = useCallback(() => {
    if (mirrorMode) {
      setMirrorMode(false)
      setMirrorNote(null)
      return
    }
    const pts = pointsRef.current
    if (pts.length < 3) return
    const c = centroidOf(pts)
    const axis: SymmetryAxis = { orientation: 'vertical', pos: c.x }
    if (applySymmetrize(axis, keepSide)) {
      setSymmetryAxis(axis)
      setMirrorMode(true)
      setEditMode(mode => (mode === 'erase' ? 'select' : mode))
    }
  }, [mirrorMode, keepSide, applySymmetrize])

  // re-mirror when the user changes orientation or which half is kept
  const setAxisOrientation = useCallback((orientation: SymmetryAxis['orientation']) => {
    const pts = pointsRef.current
    const c = centroidOf(pts)
    const axis: SymmetryAxis = { orientation, pos: orientation === 'vertical' ? c.x : c.y }
    if (applySymmetrize(axis, keepSide)) setSymmetryAxis(axis)
  }, [keepSide, applySymmetrize])

  const flipKeepSide = useCallback(() => {
    const axis = axisRef.current
    if (!axis) return
    const next: KeepSide = keepSide === 'low' ? 'high' : 'low'
    if (applySymmetrize(axis, next)) setKeepSide(next)
  }, [keepSide, applySymmetrize])

  const centroid = (() => {
    if (displayPoints.length === 0) return { x: 0, y: 0 }
    const cx = displayPoints.reduce((s, p) => s + p.x, 0) / displayPoints.length
    const cy = displayPoints.reduce((s, p) => s + p.y, 0) / displayPoints.length
    return { x: cx, y: cy }
  })()

  const rotateAll = useCallback((angleDeg: number) => {
    const pts = pointsRef.current
    if (pts.length === 0) return
    const { x: cx, y: cy } = centroidOf(pts)
    const rotated = rotateGeometry(pts, holesRef.current, currentRingsRef.current, angleDeg)
    // rotate the photo about the same centre so it stays under the outline
    const m = imageTransformRef.current
    const nextTransform = m ? rotateAround(m, angleDeg * Math.PI / 180, cx, cy) : null
    const detailBase = rotateGeometry(baseRef.current ?? pts, [], [], angleDeg, { x: cx, y: cy }).points
    pushHistory({ points: rotated.points, fingerHoles: rotated.fingerHoles, interiorRings: rotated.interiorRings }, nextTransform, detailBase)
    onPointsRef.current(rotated.points)
    onHolesRef.current(rotated.fingerHoles)
    onRingsRef.current?.(rotated.interiorRings)
    if (nextTransform) {
      imageTransformRef.current = nextTransform
      onImageTransformRef.current?.(nextTransform)
    }
  }, [pushHistory])

  // edits can land while the angle fetch is in flight; the ref must point at
  // the latest rotateAll (whose history push closes over the current index)
  // before the await resumes, hence layout effect rather than passive effect
  const rotateAllRef = useRef(rotateAll)
  useLayoutEffect(() => { rotateAllRef.current = rotateAll }, [rotateAll])

  // fetches the optimal angle from the parent, then applies it through
  // rotateAll so geometry, photo and undo history stay in lockstep
  const handleAutoRotateWrapped = useCallback(async () => {
    if (!onAutoRotate) return
    const angle = await onAutoRotate()
    if (angle != null && Math.abs(angle) >= 0.01) rotateAllRef.current(angle)
  }, [onAutoRotate])

  const flipAll = useCallback((axis: 'horizontal' | 'vertical') => {
    const pts = pointsRef.current
    const holes = holesRef.current
    const rings = currentRingsRef.current
    const n = pts.length
    if (n === 0) return
    const cx = pts.reduce((s, p) => s + p.x, 0) / n
    const cy = pts.reduce((s, p) => s + p.y, 0) / n
    const flip = (p: Point) => axis === 'horizontal'
      ? { x: 2 * cx - p.x, y: p.y }
      : { x: p.x, y: 2 * cy - p.y }
    // flipping reverses winding order
    const newPts = pts.map(flip).reverse()
    const newHoles = holes.map(fh => ({
      ...fh,
      ...(axis === 'horizontal' ? { x: 2 * cx - fh.x } : { y: 2 * cy - fh.y }),
      rotation: -((fh.rotation || 0) % 360),
    }))
    const newRings = rings.map(ring => ring.map(flip).reverse())
    // mirror the photo about the same axis so it stays under the outline
    const m = imageTransformRef.current
    const nextTransform = m ? flipAround(m, axis, cx, cy) : null
    const detailBase = (baseRef.current ?? pts).map(flip).reverse()
    pushHistory({ points: newPts, fingerHoles: newHoles, interiorRings: newRings }, nextTransform, detailBase)
    onPointsRef.current(newPts)
    onHolesRef.current(newHoles)
    onInteriorRingsChange?.(newRings)
    if (nextTransform) {
      imageTransformRef.current = nextTransform
      onImageTransformRef.current?.(nextTransform)
    }
  }, [pushHistory, onInteriorRingsChange])

  const scaleAll = useCallback((factor: number) => {
    const pts = pointsRef.current
    if (pts.length === 0 || !Number.isFinite(factor) || factor <= 0) return
    // repeated percentages must stay inside the sizes the fields accept
    const size = sizeOf(pts)
    const longest = Math.max(size.width, size.height)
    if (!(longest > 0)) return
    factor = Math.min(Math.max(factor, OUTLINE_SIZE_MIN / longest), OUTLINE_SIZE_MAX / longest)
    if (Math.abs(factor - 1) < 1e-9) return
    const centre = centroidOf(pts)
    const scaled = scaleGeometry(pts, holesRef.current, currentRingsRef.current, factor, centre)
    // scale the photo about the same centre so it stays under the outline
    const m = imageTransformRef.current
    const nextTransform = m ? scaleAround(m, factor, centre.x, centre.y) : null
    const detailBase = scaleGeometry(baseRef.current ?? pts, [], [], factor, centre).points
    pushHistory(scaled, nextTransform, detailBase)
    onPointsRef.current(scaled.points)
    onHolesRef.current(scaled.fingerHoles)
    onRingsRef.current?.(scaled.interiorRings)
    if (nextTransform) {
      imageTransformRef.current = nextTransform
      onImageTransformRef.current?.(nextTransform)
    }
  }, [pushHistory])

  const handleRotatePolygonMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation()
    const pos = screenToMm(e.clientX, e.clientY)
    const cx = centroid.x
    const cy = centroid.y
    const startAngle = Math.atan2(pos.y - cy, pos.x - cx)
    setDragging({
      type: 'rotate-polygon',
      centerX: cx,
      centerY: cy,
      startAngle,
      origPoints: JSON.parse(JSON.stringify(points)),
      origHoles: JSON.parse(JSON.stringify(fingerHoles)),
      origRings: JSON.parse(JSON.stringify(currentRings)),
    })
  }

  const createCutout = (xMm: number, yMm: number): FingerHole | null => {
    const base = { id: `fh-${Date.now()}`, x: xMm, y: yMm, rotation: 0 }
    if (!isPlacedShape(editMode)) return null
    // a grip belongs on the edge, wherever the tap was
    const at = isGrip(editMode) ? nearestEdge(points, xMm, yMm).edge : {}
    return { ...base, ...at, ...getCutoutDefaults(editMode), shape: editMode }
  }

  // add a cutout, mirroring it across the axis when symmetric editing is on
  const addCutout = (cutout: FingerHole, others: FingerHole[]) => {
    const axis = axisRef.current
    let updated: FingerHole[]
    if (mirrorModeRef.current && axis) {
      if (isHoleOnAxis(cutout, axis)) {
        updated = [...others, { ...cutout, ...constrainToAxis(cutout, axis) }]
      } else if (pinchSpansAxis(cutout, points, axis)) {
        updated = [...others, cutout]
      } else {
        updated = [...others, cutout, reflectHole(cutout, axis, newHoleId(cutout.id))]
      }
    } else {
      updated = [...others, cutout]
    }
    pushHistory({ points, fingerHoles: updated, interiorRings: currentRings })
    onFingerHolesChange(updated)
    // the new grip's settings are what is wanted next, and a second tap would add another
    if (isGrip(cutout.shape)) {
      setSelection({ type: 'hole', holeId: cutout.id })
      setEditMode('select')
    }
  }

  const commitCutout = (xMm: number, yMm: number) => {
    const cutout = createCutout(xMm, yMm)
    if (cutout) addCutout(cutout, fingerHoles)
  }

  const suggestGrip = (): boolean => {
    const best = suggestGrips({
      points, thickness, existing: fingerHoles, outlines: [points],
      sizes: { pinch: getCutoutDefaults('pinch'), lift: getCutoutDefaults('lift') },
    })[0]
    if (!best) return false
    addCutout({ id: `fh-${Date.now()}`, rotation: 0, ...getCutoutDefaults(best.shape), ...best }, fingerHoles)
    return true
  }

  const tryAnotherSpot = (hole: FingerHole): boolean => {
    const axis = axisRef.current
    const partner = mirrorModeRef.current && axis ? findHolePartner(hole, fingerHoles, axis) : undefined
    const others = fingerHoles.filter(fh => fh.id !== hole.id && fh.id !== partner?.id)
    const next = nextSuggestion(suggestGrips({
      points, thickness, existing: others, outlines: [points], sizes: { pinch: hole, lift: hole },
    }), hole, points)
    if (!next) return false
    addCutout({ ...hole, ...(next.shape === hole.shape ? {} : changeShape(hole, next.shape)), x: next.x, y: next.y }, others)
    return true
  }

  // vertex interactions
  const handleVertexMouseDown = (pointIdx: number) => (e: React.MouseEvent) => {
    e.stopPropagation()
    if (editMode === 'delete-vertex') {
      if (mirrorModeRef.current && axisRef.current) {
        const updated = deleteMirroredVertex(points, pointIdx)
        if (!updated) return
        pushHistory({ points: updated, fingerHoles, interiorRings: currentRings })
        onPointsChange(updated)
        return
      }
      if (points.length <= 3) return
      const updated = [...points]
      updated.splice(pointIdx, 1)
      pushHistory({ points: updated, fingerHoles, interiorRings: currentRings })
      onPointsChange(updated)
      return
    }
    setSelection({ type: 'vertex', pointIdx })
    setDragging({ type: 'vertex', pointIdx })
  }

  const handleEdgeClick = (edgeIdx: number) => (e: React.MouseEvent) => {
    e.stopPropagation()
    if (editMode !== 'add-vertex') return
    const pos = screenToMm(e.clientX, e.clientY)
    const axis = axisRef.current
    const updated = mirrorModeRef.current && axis
      ? insertMirroredVertex(points, edgeIdx, pos, axis)
      : (() => { const u = [...points]; u.splice(edgeIdx + 1, 0, pos); return u })()
    pushHistory({ points: updated, fingerHoles, interiorRings: currentRings })
    onPointsChange(updated)
  }

  // hole interactions
  const handleHoleMouseDown = (holeId: string) => (e: React.MouseEvent) => {
    e.stopPropagation()
    if (editMode !== 'select' && editMode !== 'fill-ring') {
      const pos = screenToMm(e.clientX, e.clientY)
      commitCutout(pos.x, pos.y)
      return
    }
    const hole = fingerHoles.find(fh => fh.id === holeId)
    if (!hole) return
    setSelection({ type: 'hole', holeId })
    const pos = screenToMm(e.clientX, e.clientY)
    const axis = axisRef.current
    const mirror = mirrorModeRef.current && axis ? findHolePartner(hole, fingerHoles, axis) : undefined
    const onAxis = !!(mirrorModeRef.current && axis && isHoleOnAxis(hole, axis))
    setDragging({ type: 'hole', holeId, startX: pos.x, startY: pos.y, origX: hole.x, origY: hole.y, mirrorId: mirror?.id, onAxis })
  }

  const handleResizeMouseDown = (holeId: string, cornerIndex?: number) => (e: React.MouseEvent) => {
    e.stopPropagation()
    const hole = fingerHoles.find(fh => fh.id === holeId)
    if (!hole) return
    const pos = screenToMm(e.clientX, e.clientY)
    // for rectangle corners, pin the opposite corner in world coords
    let anchorX: number | undefined, anchorY: number | undefined
    if (cornerIndex !== undefined && isRectangularCutout(hole.shape) && hole.width && hole.height) {
      const rot = (hole.rotation || 0) * Math.PI / 180
      const cosR = Math.cos(rot), sinR = Math.sin(rot)
      const hw = hole.width / 2, hh = hole.height / 2
      // local corner offsets: 0=TL(-hw,-hh) 1=TR(hw,-hh) 2=BR(hw,hh) 3=BL(-hw,hh)
      const opp = (cornerIndex + 2) % 4
      const lx = (opp === 0 || opp === 3) ? -hw : hw
      const ly = (opp < 2) ? -hh : hh
      anchorX = hole.x + lx * cosR - ly * sinR
      anchorY = hole.y + lx * sinR + ly * cosR
    }
    const axisR = axisRef.current
    const mirrorR = mirrorModeRef.current && axisR ? findHolePartner(hole, fingerHoles, axisR) : undefined
    setDragging({
      type: 'resize', holeId, startX: pos.x, startY: pos.y,
      origRadius: hole.radius, origWidth: hole.width, origHeight: hole.height,
      centerX: hole.x, centerY: hole.y,
      anchorX, anchorY, rotation: hole.rotation, mirrorId: mirrorR?.id,
    })
  }

  const handleHoleRotateMouseDown = (holeId: string) => (e: React.MouseEvent) => {
    e.stopPropagation()
    const hole = fingerHoles.find(fh => fh.id === holeId)
    if (!hole) return
    const pos = screenToMm(e.clientX, e.clientY)
    const startAngle = Math.atan2(pos.y - hole.y, pos.x - hole.x)
    const axisRo = axisRef.current
    const mirrorRo = mirrorModeRef.current && axisRo ? findHolePartner(hole, fingerHoles, axisRo) : undefined
    setDragging({ type: 'rotate-hole', holeId, centerX: hole.x, centerY: hole.y, startAngle, origRotation: hole.rotation || 0, mirrorId: mirrorRo?.id })
  }

  const handleBackgroundClick = (e: React.MouseEvent) => {
    if (didPanRef.current) {
      didPanRef.current = false
      return
    }
    if (isPlacedShape(editMode)) {
      const pos = screenToMm(e.clientX, e.clientY)
      commitCutout(snapToGrid(pos.x), snapToGrid(pos.y))
      return
    }
    setSelection(null)
  }

  const handleSvgMouseDown = (e: React.MouseEvent) => {
    const isPanTrigger = e.button === 1 || (e.button === 0 && spaceHeld.current)
    if (!isPanTrigger) return
    e.preventDefault()
    if (!svgRef.current) return
    const rect = svgRef.current.getBoundingClientRect()
    const svgScale = Math.min(rect.width / zvbW, rect.height / zvbH)
    setDragging({
      type: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      svgScale,
    })
  }

  const handleResetZoom = () => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!dragging) return
    const pos = screenToMmRef.current(e.clientX, e.clientY)
    const snap = snapRef.current
    const currentPoints = dragPointsRef.current ?? pointsRef.current
    const currentHoles = dragHolesRef.current ?? holesRef.current

    const axis = axisRef.current
    const mirror = mirrorModeRef.current && axis

    if (dragging.type === 'vertex') {
      const updated = [...currentPoints]
      if (mirror && axis) {
        const n = updated.length
        const j = partnerIndex(dragging.pointIdx, n)
        let np = { x: snap(pos.x), y: snap(pos.y) }
        if (j === dragging.pointIdx) np = constrainToAxis(np, axis) // seam: stays on axis
        updated[dragging.pointIdx] = np
        if (j !== dragging.pointIdx) updated[j] = reflectPoint(np, axis)
      } else {
        updated[dragging.pointIdx] = { x: snap(pos.x), y: snap(pos.y) }
      }
      setDragPoints(updated)
    } else if (dragging.type === 'hole') {
      const dx = pos.x - dragging.startX
      const dy = pos.y - dragging.startY
      let nx = snap(dragging.origX + dx)
      let ny = snap(dragging.origY + dy)
      if (isGrip(currentHoles.find(fh => fh.id === dragging.holeId)?.shape)) {
        // slides along the edge under the pointer, whatever the snap grid
        const { edge } = nearestEdge(currentPoints, pos.x, pos.y)
        nx = edge.x; ny = edge.y
      } else if (dragging.onAxis && axis) { const c = constrainToAxis({ x: nx, y: ny }, axis); nx = c.x; ny = c.y }
      const twin = mirror && axis && dragging.mirrorId ? reflectPoint({ x: nx, y: ny }, axis) : null
      const updated = currentHoles.map(fh => {
        if (fh.id === dragging.holeId) return { ...fh, x: nx, y: ny }
        if (twin && fh.id === dragging.mirrorId) return { ...fh, x: twin.x, y: twin.y }
        return fh
      })
      setDragHoles(updated)
    } else if (dragging.type === 'resize') {
      let resized: FingerHole | null = null
      let updated = currentHoles.map(fh => {
        if (fh.id !== dragging.holeId) return fh
        if (isRectangularCutout(fh.shape) && dragging.anchorX !== undefined && dragging.anchorY !== undefined) {
          const r = resizeRectCutout(dragging.anchorX, dragging.anchorY, pos.x, pos.y, dragging.rotation || 0)
          resized = { ...fh, x: snap(r.x), y: snap(r.y), width: r.width, height: r.height, radius: Math.max(r.width, r.height) / 2 }
          return resized
        }
        resized = { ...fh, radius: resizeRoundCutout(dragging.centerX, dragging.centerY, pos.x, pos.y) }
        return resized
      })
      if (mirror && axis && dragging.mirrorId && resized) {
        const r = resized as FingerHole
        const c = reflectPoint({ x: r.x, y: r.y }, axis)
        updated = updated.map(fh => fh.id === dragging.mirrorId
          ? { ...fh, x: c.x, y: c.y, radius: r.radius, width: r.width, height: r.height }
          : fh)
      }
      setDragHoles(updated)
    } else if (dragging.type === 'rotate-hole') {
      const currentAngle = Math.atan2(pos.y - dragging.centerY, pos.x - dragging.centerX)
      const deltaAngle = (currentAngle - dragging.startAngle) * (180 / Math.PI)
      const newRot = (dragging.origRotation + deltaAngle) % 360
      const mirrorRot = ((-newRot % 360) + 360) % 360
      const updated = currentHoles.map(fh => {
        if (fh.id === dragging.holeId) return { ...fh, rotation: newRot }
        if (mirror && fh.id === dragging.mirrorId) return { ...fh, rotation: mirrorRot }
        return fh
      })
      setDragHoles(updated)
    } else if (dragging.type === 'axis') {
      if (axis) setSymmetryAxis({ ...axis, pos: axis.orientation === 'vertical' ? pos.x : pos.y })
    } else if (dragging.type === 'rotate-polygon') {
      const currentAngle = Math.atan2(pos.y - dragging.centerY, pos.x - dragging.centerX)
      const delta = currentAngle - dragging.startAngle
      const cos = Math.cos(delta), sin = Math.sin(delta)
      const cx = dragging.centerX, cy = dragging.centerY
      const rotPt = (p: Point): Point => {
        const dx = p.x - cx, dy = p.y - cy
        return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos }
      }
      const newPts = dragging.origPoints.map(rotPt)
      const newHoles = dragging.origHoles.map(fh => {
        const dx = fh.x - cx, dy = fh.y - cy
        const origRot = fh.rotation || 0
        return { ...fh, x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos, rotation: (origRot + delta * 180 / Math.PI) % 360 }
      })
      setDragPoints(newPts)
      setDragHoles(newHoles)
      setDragRings(dragging.origRings.map(ring => ring.map(rotPt)))
      rotateDragRef.current = { delta, cx, cy }
    } else if (dragging.type === 'pan') {
      const dx = (e.clientX - dragging.startClientX) / dragging.svgScale
      const dy = (e.clientY - dragging.startClientY) / dragging.svgScale
      setPan({ x: dragging.origPanX - dx, y: dragging.origPanY - dy })
      didPanRef.current = true
    }
  }, [dragging])

  const handleMouseUp = useCallback(() => {
    if (dragging) {
      if (dragging.type === 'pan') {
        setDragging(null)
        return
      }
      if (dragging.type === 'axis') {
        setDragging(null)
        const axis = axisRef.current
        if (axis) applySymmetrizeRef.current(axis, keepSideRef.current)
        return
      }
      const finalPoints = dragPointsRef.current ?? pointsRef.current
      const finalHoles = dragHolesRef.current ?? holesRef.current
      const finalRings = dragRingsRef.current ?? currentRingsRef.current
      if (dragPointsRef.current) onPointsRef.current(finalPoints)
      if (dragHolesRef.current) onHolesRef.current(finalHoles)
      if (dragRingsRef.current) onRingsRef.current?.(finalRings)
      // rotate-polygon drags carry the photo with them
      const m = imageTransformRef.current
      const rotDrag = dragging.type === 'rotate-polygon' ? rotateDragRef.current : null
      const nextTransform = m && rotDrag && rotDrag.delta !== 0
        ? rotateAround(m, rotDrag.delta, rotDrag.cx, rotDrag.cy)
        : m
      const detailBase = rotDrag
        ? rotateGeometry(baseRef.current ?? finalPoints, [], [], rotDrag.delta * 180 / Math.PI,
          { x: rotDrag.cx, y: rotDrag.cy }).points
        : undefined
      pushHistory({ points: finalPoints, fingerHoles: finalHoles, interiorRings: finalRings }, nextTransform, detailBase)
      if (nextTransform && nextTransform !== m) {
        imageTransformRef.current = nextTransform
        onImageTransformRef.current?.(nextTransform)
      }
      rotateDragRef.current = null
      setDragPoints(null)
      setDragHoles(null)
      setDragRings(null)
    }
    setDragging(null)
  }, [dragging, pushHistory])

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

  const handleDeleteHole = () => {
    if (selection?.type !== 'hole') return
    const target = fingerHoles.find(fh => fh.id === selection.holeId)
    const axis = axisRef.current
    const partner = mirrorModeRef.current && axis && target ? findHolePartner(target, fingerHoles, axis) : undefined
    const remove = new Set([selection.holeId, ...(partner ? [partner.id] : [])])
    const updated = fingerHoles.filter(fh => !remove.has(fh.id))
    pushHistory({ points, fingerHoles: updated, interiorRings: currentRings })
    onFingerHolesChange(updated)
    setSelection(null)
  }

  const updateSelectedHole = (updates: Partial<FingerHole>) => {
    if (selection?.type !== 'hole') return
    const target = fingerHoles.find(fh => fh.id === selection.holeId)
    if (!target) return
    const axis = axisRef.current
    const partner = mirrorModeRef.current && axis ? findHolePartner(target, fingerHoles, axis) : undefined
    const updated = fingerHoles.map(fh => {
      if (fh.id !== target.id && fh.id !== partner?.id) return fh
      const next = { ...fh, ...updates }
      return isGrip(next.shape) && !isGrip(fh.shape) ? { ...next, ...nearestEdge(points, fh.x, fh.y).edge } : next
    })
    pushHistory({ points, fingerHoles: updated, interiorRings: currentRings })
    onFingerHolesChange(updated)
  }

  useDeleteShortcut(handleDeleteHole, selection?.type === 'hole')

  const handleAxisMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation()
    setDragging({ type: 'axis' })
  }

  const selectedHole = selection?.type === 'hole'
    ? displayHoles.find(fh => fh.id === selection.holeId)
    : null

  const handleFillRing = useCallback((ringIndex: number) => {
    if (!onInteriorRingsChange) return
    const updated = currentRings.filter((_, i) => i !== ringIndex)
    pushHistory({ points, fingerHoles, interiorRings: updated })
    onInteriorRingsChange(updated)
  }, [currentRings, points, fingerHoles, pushHistory, onInteriorRingsChange])

  // one settings panel at a time: a selected cutout's takes the same place
  const toggleSmoothing = () => {
    const open = !smoothingOpen || selection?.type === 'hole'
    setSmoothingOpen(open)
    if (open && selection?.type === 'hole') setSelection(null)
  }

  const isCutoutMode = isPlacedShape(editMode)
  const CutoutIcon = isPlacedShape(editMode) ? CUTOUT_ICONS[editMode] : Plus
  const cutoutModeIcon = <CutoutIcon className="w-4 h-4" />
  const cutoutModeLabel = isPlacedShape(editMode)
    ? [...GRIP_KINDS, ...POCKET_SHAPES].find(item => item.shape === editMode)!.label
    : 'Grip or cutout'

  const blockedText = (hole: FingerHole) => {
    const grip = resolveGrip(hole, displayPoints)
    const reason = grip && gripBlocked(grip, null, [displayPoints])
    return reason ? gripBlockedText(reason) : null
  }
  const gripPreview: FingerHole | null = isGrip(editMode as CutoutShape) && gripHover
    ? { id: 'grip-preview', ...nearestEdge(points, gripHover.x, gripHover.y).edge, ...getCutoutDefaults(editMode as CutoutShape), shape: editMode as CutoutShape }
    : null
  const gripNotes = new Map([...displayHoles, ...(gripPreview ? [gripPreview] : [])].flatMap(hole => {
    const text = blockedText(hole)
    return text ? [[hole.id, text] as const] : []
  }))

  return (
    <div className="flex h-full w-full flex-col">
      {/* in the layout rather than over the canvas, so it can never cover the
          outline or the page's own controls. one scrolling row on a phone */}
      <div className="relative z-30 flex-shrink-0 border-b border-border bg-surface px-2 py-1">
        <ScrollRow className="lg:overflow-visible">
        <ToolEditorToolbar
          editMode={editMode}
          setEditMode={setEditMode}
          smoothing={smoothingLabel({ smoothed, level: smoothLevel })}
          smoothingOpen={smoothingOpen && !selectedHole}
          toggleSmoothing={toggleSmoothing}
          snapEnabled={snapEnabled}
          setSnapEnabled={setSnapEnabled}
          snapGrid={snapGrid}
          setSnapGrid={setSnapGrid}
          mirrorMode={mirrorMode}
          toggleMirror={toggleMirror}
          axisOrientation={symmetryAxis?.orientation ?? 'vertical'}
          setAxisOrientation={setAxisOrientation}
          keepSide={keepSide}
          flipKeepSide={flipKeepSide}
          canUndo={canUndo}
          canRedo={canRedo}
          handleUndo={handleUndo}
          handleRedo={handleRedo}
          cutoutOpen={cutoutOpen}
          setCutoutOpen={setCutoutOpen}
          isCutoutMode={isCutoutMode}
          cutoutModeIcon={cutoutModeIcon}
          cutoutModeLabel={cutoutModeLabel}
          selection={selection}
          selectedHole={selectedHole}
          handleDeleteHole={handleDeleteHole}
          onSuggestGrip={suggestGrip}
          pointCount={points.length}
          rotateAll={rotateAll}
          flipAll={flipAll}
          outlineSize={sizeOf(points)}
          scaleAll={scaleAll}
          onAutoRotate={handleAutoRotateWrapped}
          autoRotating={autoRotating}
          hasInteriorRings={currentRings.length > 0}
          eraseDisabled={mirrorMode}
          eraserSize={eraser.size}
          setEraserSize={eraser.setSize}
        />
        </ScrollRow>
      </div>

      <div className="relative min-h-0 flex-1">
      <ToolEditorCanvas
        svgRef={svgRef}
        zvbX={zvbX}
        zvbY={zvbY}
        zvbW={zvbW}
        zvbH={zvbH}
        isCutoutMode={isCutoutMode}
        handleBackgroundClick={handleBackgroundClick}
        handleSvgMouseDown={handleSvgMouseDown}
        gridMinX={gridMinX}
        gridMaxX={gridMaxX}
        gridMinY={gridMinY}
        gridMaxY={gridMaxY}
        gridStep={gridStep}
        zoom={zoom}
        displayPoints={displayPoints}
        cutPath={cutPath}
        smoothed={smoothed}
        interiorRings={displayRings}
        points={points}
        editMode={editMode}
        selection={selection}
        handleEdgeClick={handleEdgeClick}
        handleVertexMouseDown={handleVertexMouseDown}
        displayHoles={displayHoles}
        gripPreview={gripPreview}
        cutoutNotes={gripNotes}
        onHover={e => setGripHover(e && isGrip(editMode as CutoutShape) ? screenToMm(e.clientX, e.clientY) : null)}
        handleHoleMouseDown={handleHoleMouseDown}
        handleResizeMouseDown={handleResizeMouseDown}
        handleHoleRotateMouseDown={handleHoleRotateMouseDown}
        handleRotatePolygonMouseDown={handleRotatePolygonMouseDown}
        onRingClick={handleFillRing}
        sourceImageContext={sourceImageContext}
        showSourceImage={showSourceImage}
        sourceImageOpacity={sourceImageOpacity}
        symmetryAxis={mirrorMode ? symmetryAxis : null}
        onAxisMouseDown={handleAxisMouseDown}
        eraserBrush={eraser.brush}
        onEraserPointerDown={eraser.onPointerDown}
        onEraserPointerMove={eraser.onPointerMove}
        onEraserPointerLeave={eraser.onPointerLeave}
      />

      {mirrorNote && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 toolbar px-3 py-1.5 text-2xs max-w-[320px] text-center pointer-events-none text-warning">
          {mirrorNote}
        </div>
      )}

      {/* floating properties panel: right edge, shown when hole selected */}
      {selectedHole && (
        <BinInspectorPanel label="Cutout settings" title={isGrip(selectedHole.shape) ? 'Finger grip' : 'Extra pocket'}>
          {isGrip(selectedHole.shape) ? (
            <>
              <GripFields
                hole={selectedHole} maxDepth={200} blocked={blockedText(selectedHole)}
                onUpdate={updateSelectedHole} onDepthChange={depth_override => updateSelectedHole({ depth_override })}
              />
              <SuggestGripButton key={selectedHole.id} label="Try another spot" none="There is no other good spot for a grip." onSuggest={() => tryAnotherSpot(selectedHole)} className="mt-2 block" />
              <button onClick={() => updateSelectedHole(changeShape(selectedHole, 'cylinder'))} className="mt-3 text-xs text-accent">Use a plain pocket instead</button>
            </>
          ) : (
            <div className="space-y-2">
              <label className="block text-xs text-text-muted">Shape
                <select
                  aria-label="Selected cutout shape" value={selectedHole.shape ?? 'circle'}
                  onChange={e => updateSelectedHole(changeShape(selectedHole, e.target.value as CutoutShape))}
                  className="mt-1 w-full rounded bg-elevated px-2 py-1.5 text-xs text-text-primary border border-border-subtle"
                >
                  <CutoutShapeOptions current={selectedHole.shape} />
                </select>
              </label>
              <PocketSizeFields hole={selectedHole} onUpdate={updateSelectedHole} />
              <DepthField hole={selectedHole} maxDepth={200} onDepthChange={depth_override => updateSelectedHole({ depth_override })} />
            </div>
          )}
        </BinInspectorPanel>
      )}

      {smoothingOpen && !selectedHole && (
        <BinInspectorPanel label="Smoothing settings" title="Smoothing" onClose={() => setSmoothingOpen(false)}>
          <SmoothingField smoothed={smoothed} level={smoothLevel} onChange={onSmoothingChange} />
          <p className="mt-1.5 text-2xs text-text-secondary">
            The green line is where bins and SVG files are cut{smoothed ? '. The thin line is the trace.' : '.'}
          </p>
          <OutlinePointsField
            count={points.length} total={fullPoints.length} level={simplifyLevel} shift={shift}
            disabled={mirrorMode} onPreview={previewSimplify} onCommit={commitSimplify} onTidyUp={tidyUp}
          />
        </BinInspectorPanel>
      )}

      {/* floating info pill: bottom left */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-20 toolbar px-2.5 py-1 text-xs tabular-nums text-text-secondary max-lg:bottom-16">
        {displayPoints.length} points, {displayHoles.length} cutout{displayHoles.length !== 1 ? 's' : ''}
        {' \u00b7 '}
        {((bounds.maxX - bounds.minX)).toFixed(1)}&times;{((bounds.maxY - bounds.minY)).toFixed(1)} mm
      </div>

      {/* floating zoom controls: bottom right */}
      <div className="absolute bottom-3 right-3 z-20 toolbar px-1 py-0.5 flex items-center gap-0.5 text-xs">
        {sourceImageContext && (
          <>
            <button
              onClick={() => onShowSourceImageChange?.(!showSourceImage)}
              className={`cursor-pointer rounded p-2 transition-colors ${showSourceImage ? 'text-accent bg-accent-muted' : 'text-text-secondary hover:bg-hover'}`}
              title={showSourceImage ? 'Hide source photo' : 'Show source photo'}
            >
              {showSourceImage ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </button>
            <ImageIcon className={`w-4 h-4 mx-0.5 ${showSourceImage ? 'text-text-secondary' : 'text-text-muted opacity-50'}`} />
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={sourceImageOpacity}
              disabled={!showSourceImage}
              onChange={e => onSourceImageOpacityChange?.(parseFloat(e.target.value))}
              aria-label="Source photo opacity"
              className="w-20 disabled:opacity-40"
              style={sliderFill(sourceImageOpacity, 0.1, 1)}
              title={`Source photo opacity: ${Math.round(sourceImageOpacity * 100)}%`}
            />
            <div className="h-3.5 w-px bg-border-subtle mx-0.5" />
          </>
        )}
        <button
          onClick={() => setZoom(z => Math.max(0.5, z / ZOOM_FACTOR))}
          aria-label="Zoom out"
          className="min-h-8 min-w-8 cursor-pointer rounded px-2 font-medium text-text-secondary transition-colors hover:bg-hover hover:text-text-primary coarse:min-h-10 coarse:min-w-10"
        >
          -
        </button>
        <span className="px-1.5 text-text-secondary min-w-[36px] text-center">{Math.round(zoom * 100)}%</span>
        <button
          onClick={() => setZoom(z => Math.min(20, z * ZOOM_FACTOR))}
          aria-label="Zoom in"
          className="min-h-8 min-w-8 cursor-pointer rounded px-2 font-medium text-text-secondary transition-colors hover:bg-hover hover:text-text-primary coarse:min-h-10 coarse:min-w-10"
        >
          +
        </button>
        <div className="h-3.5 w-px bg-border-subtle mx-0.5" />
        <button
          onClick={handleResetZoom}
          className="min-h-8 min-w-8 cursor-pointer rounded px-2 font-medium text-text-secondary transition-colors hover:bg-hover hover:text-text-primary coarse:min-h-10 coarse:min-w-10"
        >
          Fit
        </button>
      </div>
      </div>
    </div>
  )
}
