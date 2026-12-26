'use client'

import { ReactNode, useState } from 'react'
import { MousePointer2, Plus, Minus, Eraser, Undo2, Redo2, Trash2, Circle, Disc, Square, RectangleHorizontal, Grab, Pointer, type LucideIcon, Magnet, RotateCw, RotateCcw, FlipHorizontal2, FlipVertical2, ChevronDown, PaintBucket, Locate, Columns2, Rows2, ArrowLeftRight, Waypoints } from 'lucide-react'
import type { AxisOrientation, KeepSide } from '@/lib/symmetry'
import type { CutoutShape, FingerHole } from '@/types'
import { ERASER_MAX, ERASER_MIN, SNAP_GRID_MIN, SNAP_GRID_MAX, OUTLINE_SIZE_MIN, OUTLINE_SIZE_MAX, OUTLINE_SCALE_MIN, OUTLINE_SCALE_MAX } from '@/lib/constants'
import { NumericInput } from '@/components/NumericInput'
import { getCutoutDefaults } from '@/lib/settings'
import { POCKET_SHAPES } from '@/lib/cutouts'
import { SuggestGripButton } from '@/components/SuggestGripButton'
import { GRIP_KINDS } from '@/lib/grips'
import { sliderFill } from '@/lib/utils'

function savedCutoutSize(shape: CutoutShape): string {
  const size = getCutoutDefaults(shape)
  return size.width && size.height ? `${size.width}×${size.height}mm` : `${size.radius * 2}mm`
}

export type EditMode = 'select' | 'add-vertex' | 'delete-vertex' | 'erase' | PlacedShape | 'fill-ring'

/** Shapes the tool editor can add. Old finger scoops are kept but no longer offered. */
export type PlacedShape = Exclude<CutoutShape, 'scoop'>

export const CUTOUT_ICONS: Record<PlacedShape, LucideIcon> = {
  pinch: Grab, lift: Pointer, circle: Circle, cylinder: Disc, square: Square, rectangle: RectangleHorizontal, filleted_rectangle: RectangleHorizontal,
}

export function isPlacedShape(mode: EditMode): mode is PlacedShape {
  return mode in CUTOUT_ICONS
}

const CUTOUT_GROUPS = [
  { title: 'Finger grips', items: GRIP_KINDS },
  { title: 'Extra pockets', items: POCKET_SHAPES },
]

export type Selection =
  | { type: 'vertex'; pointIdx: number }
  | { type: 'hole'; holeId: string }
  | null

interface SizeFieldsProps {
  width: number
  height: number
  scaleAll: (factor: number) => void
}

const sizeInput = 'field h-8 w-14 flex-shrink-0 px-1 text-center text-xs tabular-nums disabled:opacity-30 disabled:cursor-not-allowed'

// the fields scale on Enter only. a drag snapshots the outline on mousedown,
// before the blur that mousedown causes, so a scale committed on blur would
// be overwritten by the drag while the photo and Detail base stayed scaled
function SizeFields({ width, height, scaleAll }: SizeFieldsProps) {
  // remounts the percentage field, which then reads 100 again
  const [percentKey, setPercentKey] = useState(0)
  // one decimal, as in the footer readout
  const shownWidth = Number(width.toFixed(1))
  const shownHeight = Number(height.toFixed(1))
  // Enter on an untouched field commits its own reading, which must not rescale
  const resize = (mm: number, shown: number, current: number) => {
    if (mm !== shown) scaleAll(mm / current)
  }

  // min and max widen to the current reading so Enter never clamps it
  return (
    <div className="flex flex-shrink-0 items-center gap-1 text-xs text-text-secondary">
      <span>Size</span>
      <NumericInput
        value={shownWidth}
        onChange={mm => resize(mm, shownWidth, width)}
        min={Math.min(OUTLINE_SIZE_MIN, shownWidth)}
        max={Math.max(OUTLINE_SIZE_MAX, shownWidth)}
        step={0.1}
        disabled={!(width > 0)}
        commitOnBlur={false}
        title="Outline width (mm). Type a size and press Enter to scale the whole outline."
        className={sizeInput}
      />
      <span>&times;</span>
      <NumericInput
        value={shownHeight}
        onChange={mm => resize(mm, shownHeight, height)}
        min={Math.min(OUTLINE_SIZE_MIN, shownHeight)}
        max={Math.max(OUTLINE_SIZE_MAX, shownHeight)}
        step={0.1}
        disabled={!(height > 0)}
        commitOnBlur={false}
        title="Outline height (mm). Type a size and press Enter to scale the whole outline."
        className={sizeInput}
      />
      <span>mm</span>
      <NumericInput
        key={percentKey}
        value={100}
        onChange={percent => {
          if (percent === 100) return
          scaleAll(percent / 100)
          setPercentKey(key => key + 1)
        }}
        min={OUTLINE_SCALE_MIN}
        max={OUTLINE_SCALE_MAX}
        step={0.1}
        disabled={!(width > 0 || height > 0)}
        commitOnBlur={false}
        title="Outline scale (%). Type a percentage and press Enter. It applies once, then returns to 100."
        className={sizeInput}
      />
      <span>%</span>
    </div>
  )
}

interface Props {
  editMode: EditMode
  setEditMode: (mode: EditMode) => void
  previewSmoothed: boolean
  setPreviewSmoothed: (smoothed: boolean) => void
  outputSmoothed: boolean
  smoothLevel: number
  onOutputSmoothedChange: (smoothed: boolean) => void
  onSmoothLevelChange: (level: number) => void
  snapEnabled: boolean
  setSnapEnabled: (enabled: boolean) => void
  snapGrid: number
  setSnapGrid: (grid: number) => void
  mirrorMode: boolean
  toggleMirror: () => void
  axisOrientation: AxisOrientation
  setAxisOrientation: (o: AxisOrientation) => void
  keepSide: KeepSide
  flipKeepSide: () => void
  simplifyLevel: number
  onSimplifyPreview: (level: number) => void
  onSimplifyCommit: () => void
  simplifyDisabled: boolean
  nodeCount: number
  canUndo: boolean
  canRedo: boolean
  handleUndo: () => void
  handleRedo: () => void
  cutoutOpen: boolean
  setCutoutOpen: (open: boolean | ((prev: boolean) => boolean)) => void
  isCutoutMode: boolean
  cutoutModeIcon: ReactNode
  cutoutModeLabel: string
  selection: Selection
  selectedHole: FingerHole | null | undefined
  handleDeleteHole: () => void
  // false when no spot suits a grip
  onSuggestGrip: () => boolean
  displayPointsCount: number
  rotateAll: (angleDeg: number) => void
  flipAll: (axis: 'horizontal' | 'vertical') => void
  outlineSize: { width: number; height: number }
  scaleAll: (factor: number) => void
  onAutoRotate?: () => void
  autoRotating?: boolean
  hasInteriorRings: boolean
  eraseDisabled: boolean
  eraserSize: number
  setEraserSize: (size: number) => void
}

export function ToolEditorToolbar({
  editMode, setEditMode,
  previewSmoothed, setPreviewSmoothed, outputSmoothed, smoothLevel, onOutputSmoothedChange, onSmoothLevelChange,
  snapEnabled, setSnapEnabled, snapGrid, setSnapGrid,
  mirrorMode, toggleMirror, axisOrientation, setAxisOrientation, keepSide, flipKeepSide,
  simplifyLevel, onSimplifyPreview, onSimplifyCommit, simplifyDisabled, nodeCount,
  canUndo, canRedo, handleUndo, handleRedo,
  cutoutOpen, setCutoutOpen,
  isCutoutMode, cutoutModeIcon, cutoutModeLabel,
  selection, selectedHole, handleDeleteHole, onSuggestGrip,
  displayPointsCount, rotateAll, flipAll, outlineSize, scaleAll, onAutoRotate, autoRotating, hasInteriorRings,
  eraseDisabled, eraserSize, setEraserSize,
}: Props) {
  const eraseUnavailable = previewSmoothed || eraseDisabled
  return (
    <>
      <div className="flex items-center gap-1.5 lg:flex-wrap">
        {/* mode selector */}
        <div className="flex flex-shrink-0">
          <button
            onClick={() => setEditMode('select')}
            className={`flex min-h-8 flex-shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-xs font-medium coarse:min-h-11 transition-colors ${
              editMode === 'select' ? 'bg-accent-muted text-accent' : 'hover:bg-hover text-text-secondary'
            }`}
            title="Select and drag vertices / cutouts"
          >
            <MousePointer2 className="w-4 h-4" />
            Select
          </button>
          <button
            onClick={() => setEditMode('add-vertex')}
            className={`flex min-h-8 flex-shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-xs font-medium coarse:min-h-11 transition-colors ${
              previewSmoothed ? 'opacity-30 cursor-not-allowed text-text-muted' : editMode === 'add-vertex' ? 'bg-accent-muted text-accent' : 'hover:bg-hover text-text-secondary'
            }`}
            title={previewSmoothed ? 'Switch to Accurate view to add points' : 'Add vertex on edge'}
            disabled={previewSmoothed}
          >
            <Plus className="w-4 h-4" />
            Add point
          </button>
          <button
            onClick={() => setEditMode('delete-vertex')}
            data-delete-shortcut
            className={`flex min-h-8 flex-shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-xs font-medium coarse:min-h-11 transition-colors ${
              previewSmoothed || displayPointsCount <= 3 ? 'opacity-30 cursor-not-allowed text-text-muted' : editMode === 'delete-vertex' ? 'bg-accent-muted text-accent' : 'hover:bg-hover text-text-secondary'
            }`}
            title={previewSmoothed ? 'Switch to Accurate view to remove points' : 'Delete vertex'}
            disabled={previewSmoothed || displayPointsCount <= 3}
          >
            <Minus className="w-4 h-4" />
            Remove
          </button>
          <button
            onClick={() => setEditMode('erase')}
            className={`flex min-h-8 flex-shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-xs font-medium coarse:min-h-11 transition-colors ${
              eraseUnavailable ? 'opacity-30 cursor-not-allowed text-text-muted' : editMode === 'erase' ? 'bg-accent-muted text-accent' : 'hover:bg-hover text-text-secondary'
            }`}
            title={previewSmoothed ? 'Switch to Accurate view to erase points'
              : eraseDisabled ? 'Turn off Mirror to erase points'
              : 'Erase points: drag over the outline to delete the points under the brush. [ and ] resize it'}
            aria-pressed={editMode === 'erase'}
            disabled={eraseUnavailable}
          >
            <Eraser className="w-4 h-4" />
            Erase
          </button>
          {editMode === 'erase' && !eraseUnavailable && (
            <label className="px-1.5 flex items-center gap-1.5 text-2xs text-text-muted">
              Brush
              <input
                type="range"
                min={ERASER_MIN}
                max={ERASER_MAX}
                value={eraserSize}
                onChange={e => setEraserSize(Number(e.target.value))}
                className="w-20"
                style={sliderFill(eraserSize, ERASER_MIN, ERASER_MAX)}
                aria-label="Eraser size"
              />
            </label>
          )}
          <div className="relative">
            <button
              onClick={() => setCutoutOpen(prev => !prev)}
              className={`flex min-h-8 flex-shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-xs font-medium coarse:min-h-11 transition-colors ${
                isCutoutMode ? 'bg-accent-muted text-accent' : 'hover:bg-hover text-text-secondary'
              }`}
            >
              {cutoutModeIcon}
              <span>{cutoutModeLabel}</span>
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>
            {cutoutOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setCutoutOpen(false)} />
                <div className="absolute top-full left-0 z-40 mt-1 min-w-[230px] rounded-lg border border-border-subtle bg-surface py-1 shadow-pop max-lg:fixed max-lg:inset-x-3 max-lg:bottom-3 max-lg:top-auto">
                  <div className="px-3 pt-1">
                    <SuggestGripButton
                      label="Suggest a grip" none="No other spot on this tool suits a grip."
                      onSuggest={() => {
                        const added = onSuggestGrip()
                        if (added) setCutoutOpen(false)
                        return added
                      }}
                      className="w-full"
                    />
                  </div>
                  {CUTOUT_GROUPS.map(({ title, items }) => (
                    <div key={title} role="group" aria-label={title}>
                      <p className="px-3 pb-1 pt-2 text-2xs font-medium text-text-muted">{title}</p>
                      {items.map(({ shape, label }) => {
                        const mode = shape as PlacedShape
                        const Icon = CUTOUT_ICONS[mode]
                        return (
                          <button
                            key={mode}
                            onClick={() => { setEditMode(mode); setCutoutOpen(false) }}
                            className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left hover:bg-hover ${
                              editMode === mode ? 'text-accent' : 'text-text-primary'
                            }`}
                          >
                            <Icon className="w-4 h-4 flex-shrink-0" />
                            <span className="flex-1 text-left">{label}</span>
                            <span className="text-text-muted text-xs flex-shrink-0">{savedCutoutSize(mode)}</span>
                          </button>
                        )
                      })}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
          {hasInteriorRings && (
            <button
              onClick={() => setEditMode('fill-ring')}
              className={`flex min-h-8 flex-shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-xs font-medium coarse:min-h-11 transition-colors ${
                editMode === 'fill-ring' ? 'bg-accent-muted text-accent' : 'hover:bg-hover text-text-secondary'
              }`}
              title="Fill in interior holes"
            >
              <PaintBucket className="w-4 h-4" />
              Fill in
            </button>
          )}
        </div>

        <div className="mx-0.5 h-5 w-px flex-shrink-0 bg-border-subtle" />

        {/* utility actions */}
        <div className="flex flex-shrink-0 items-center">
          <button
            onClick={() => rotateAll(-90)}
            className="cursor-pointer rounded p-2 text-text-secondary hover:bg-hover hover:text-text-primary coarse:p-3"
            title="Rotate 90 counter-clockwise"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            onClick={() => rotateAll(90)}
            className="cursor-pointer rounded p-2 text-text-secondary hover:bg-hover hover:text-text-primary coarse:p-3"
            title="Rotate 90 clockwise"
          >
            <RotateCw className="w-4 h-4" />
          </button>
          <button
            onClick={() => flipAll('horizontal')}
            className="cursor-pointer rounded p-2 text-text-secondary hover:bg-hover hover:text-text-primary coarse:p-3"
            title="Flip horizontally"
          >
            <FlipHorizontal2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => flipAll('vertical')}
            className="cursor-pointer rounded p-2 text-text-secondary hover:bg-hover hover:text-text-primary coarse:p-3"
            title="Flip vertically"
          >
            <FlipVertical2 className="w-4 h-4" />
          </button>
          {onAutoRotate && (
            <button
              onClick={onAutoRotate}
              disabled={autoRotating}
              className="flex min-h-8 flex-shrink-0 cursor-pointer items-center gap-1 rounded px-2 text-xs font-medium coarse:min-h-11 transition-colors hover:bg-hover text-text-secondary disabled:opacity-40 disabled:cursor-wait"
              title="Auto-rotate to minimise bounding box"
            >
              <Locate className="w-4 h-4" />
              Auto
            </button>
          )}
        </div>

        <SizeFields width={outlineSize.width} height={outlineSize.height} scaleAll={scaleAll} />

        <div className="mx-0.5 h-5 w-px flex-shrink-0 bg-border-subtle" />

        <button
          onClick={() => setSnapEnabled(!snapEnabled)}
          className={`flex min-h-8 flex-shrink-0 cursor-pointer items-center gap-1 rounded px-2 text-xs font-medium coarse:min-h-11 transition-colors ${
            snapEnabled ? 'bg-accent-muted text-accent' : 'hover:bg-hover text-text-secondary'
          }`}
          title={`Snap to ${snapGrid}mm grid${snapEnabled ? ' (on)' : ' (off)'}`}
        >
          <Magnet className="w-4 h-4" />
          Snap
        </button>
        {snapEnabled && (
          <NumericInput
            value={snapGrid}
            onChange={setSnapGrid}
            min={SNAP_GRID_MIN}
            max={SNAP_GRID_MAX}
            step={0.5}
            title="Snap distance (mm) — how far apart the snap grid points are"
            className="field h-8 w-14 flex-shrink-0 px-1 text-center text-xs"
          />
        )}

        <button
          onClick={toggleMirror}
          className={`flex min-h-8 flex-shrink-0 cursor-pointer items-center gap-1 rounded px-2 text-xs font-medium coarse:min-h-11 transition-colors ${
            mirrorMode ? 'bg-accent-muted text-accent' : 'hover:bg-hover text-text-secondary'
          }`}
          title="Symmetric editing — mirror one half onto the other and keep edits symmetric"
        >
          <FlipHorizontal2 className="w-4 h-4" />
          Mirror
        </button>
        {mirrorMode && (
          <>
            <div className="flex flex-shrink-0 items-center overflow-hidden rounded border border-border-subtle">
              <button
                onClick={() => setAxisOrientation('vertical')}
                className={`cursor-pointer px-2 py-1.5 transition-colors ${axisOrientation === 'vertical' ? 'bg-accent-muted text-accent' : 'text-text-secondary hover:bg-hover'}`}
                title="Vertical axis (mirror left/right)"
              >
                <Columns2 className="w-4 h-4" />
              </button>
              <button
                onClick={() => setAxisOrientation('horizontal')}
                className={`cursor-pointer px-2 py-1.5 transition-colors ${axisOrientation === 'horizontal' ? 'bg-accent-muted text-accent' : 'text-text-secondary hover:bg-hover'}`}
                title="Horizontal axis (mirror top/bottom)"
              >
                <Rows2 className="w-4 h-4" />
              </button>
            </div>
            <button
              onClick={flipKeepSide}
              className="flex min-h-8 cursor-pointer items-center rounded px-2 coarse:min-h-11 transition-colors hover:bg-hover text-text-secondary"
              title={`Keep ${axisOrientation === 'vertical' ? (keepSide === 'low' ? 'left' : 'right') : (keepSide === 'low' ? 'top' : 'bottom')} half — click to swap`}
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>
          </>
        )}

        <div
          className="flex flex-shrink-0 items-center overflow-hidden rounded border border-border-subtle"
          aria-label="Outline view"
        >
          <button
            onClick={() => setPreviewSmoothed(false)}
            aria-pressed={!previewSmoothed}
            className={`min-h-7 cursor-pointer px-2.5 text-xs font-medium transition-colors coarse:min-h-10 ${!previewSmoothed ? 'bg-accent-muted text-accent' : 'text-text-secondary hover:bg-hover'}`}
          >
            Accurate
          </button>
          <button
            onClick={() => { setPreviewSmoothed(true); if (editMode === 'add-vertex' || editMode === 'delete-vertex') setEditMode('select') }}
            aria-pressed={previewSmoothed}
            className={`min-h-7 cursor-pointer px-2.5 text-xs font-medium transition-colors coarse:min-h-10 ${previewSmoothed ? 'bg-accent-muted text-accent' : 'text-text-secondary hover:bg-hover'}`}
          >
            Smooth
          </button>
        </div>
        {previewSmoothed && (
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={smoothLevel}
            onChange={e => onSmoothLevelChange(parseFloat(e.target.value))}
            aria-label="Smooth level"
            className="w-20"
            style={sliderFill(smoothLevel, 0, 1)}
            title={`Smooth level: ${Math.round(smoothLevel * 100)}%`}
          />
        )}
        <button
          onClick={() => onOutputSmoothedChange(!outputSmoothed)}
          aria-pressed={outputSmoothed}
          className={`min-h-8 flex-shrink-0 cursor-pointer whitespace-nowrap rounded px-2 text-xs font-medium transition-colors ${
            outputSmoothed ? 'bg-accent-muted text-accent' : 'hover:bg-hover text-text-secondary'
          }`}
          title={`Bins and exports use the ${outputSmoothed ? 'smooth' : 'accurate'} outline`}
        >
          Output: {outputSmoothed ? 'Smooth' : 'Accurate'}
        </button>

        <div className="mx-0.5 h-5 w-px flex-shrink-0 bg-border-subtle" />

        {/* node-count slider: simple <-> accurate (re-derives from the original trace) */}
        <div
          className={`flex flex-shrink-0 items-center gap-1.5 text-text-secondary ${simplifyDisabled ? 'opacity-30' : ''}`}
          title={simplifyDisabled
            ? 'Detail is unavailable while Mirror mode is on'
            : `Detail: ${nodeCount} nodes — drag toward Accurate for full trace detail, Simple for fewer nodes`}
        >
          <Waypoints className="w-4 h-4" />
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={simplifyLevel}
            disabled={simplifyDisabled}
            onChange={e => onSimplifyPreview(parseFloat(e.target.value))}
            onPointerUp={onSimplifyCommit}
            onKeyUp={onSimplifyCommit}
            aria-label="Outline detail"
            className="w-24 disabled:cursor-not-allowed"
            style={sliderFill(simplifyLevel, 0, 1)}
          />
          <span className="text-2xs tabular-nums w-8 text-right">{nodeCount}</span>
        </div>

        <div className="mx-0.5 h-5 w-px flex-shrink-0 bg-border-subtle" />

        <button
          onClick={handleUndo}
          disabled={!canUndo}
          className="max-lg:order-first cursor-pointer rounded p-2 text-text-secondary hover:bg-hover hover:text-text-primary coarse:p-3 disabled:opacity-30 disabled:cursor-not-allowed"
          title="Undo (Ctrl+Z)"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          onClick={handleRedo}
          disabled={!canRedo}
          className="max-lg:order-first cursor-pointer rounded p-2 text-text-secondary hover:bg-hover hover:text-text-primary coarse:p-3 disabled:opacity-30 disabled:cursor-not-allowed"
          title="Redo (Ctrl+Shift+Z)"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        {selection?.type === 'hole' && (
          <>
            <div className="mx-0.5 h-5 w-px flex-shrink-0 bg-border-subtle" />
            <button
              onClick={handleDeleteHole}
              data-delete-shortcut
              className="px-2 py-1 text-2xs font-medium text-white bg-danger-solid hover:bg-danger-solid-hover rounded flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              Delete
            </button>
          </>
        )}
      </div>

    </>
  )
}
