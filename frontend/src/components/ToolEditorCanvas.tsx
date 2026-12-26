'use client'

import { RefObject, useState } from 'react'
import type { Point, FingerHole, ToolImageContext } from '@/types'
import type { SymmetryAxis } from '@/lib/symmetry'
import { polygonPathData } from '@/lib/svg'
import { DISPLAY_SCALE } from '@/lib/constants'
import { isRectangularCutout } from '@/lib/cutouts'
import { isGrip } from '@/lib/grips'
import { toolFootprint } from '@/lib/toolPlacement'
import { CutoutOverlay } from '@/components/CutoutOverlay'
import type { EditMode, Selection } from '@/components/ToolEditorToolbar'
import type { EraserBrush } from '@/hooks/useOutlineEraser'

interface Props {
  svgRef: RefObject<SVGSVGElement | null>
  zvbX: number
  zvbY: number
  zvbW: number
  zvbH: number
  isCutoutMode: boolean
  handleBackgroundClick: (e: React.MouseEvent) => void
  handleSvgMouseDown: (e: React.MouseEvent) => void

  // grid
  gridMinX: number
  gridMaxX: number
  gridMinY: number
  gridMaxY: number
  gridStep: number
  zoom: number

  // polygon
  displayPoints: Point[]
  // what bins and SVG files are cut from, in display units
  cutPath: string
  smoothed: boolean
  interiorRings?: Point[][]

  // edge/vertex interactions
  points: Point[]
  editMode: EditMode
  selection: Selection
  handleEdgeClick: (edgeIdx: number) => (e: React.MouseEvent) => void
  handleVertexMouseDown: (pointIdx: number) => (e: React.MouseEvent) => void

  // cutout holes
  displayHoles: FingerHole[]
  gripPreview: FingerHole | null
  cutoutNotes: Map<string, string>
  onHover: (e: React.MouseEvent | null) => void
  handleHoleMouseDown: (holeId: string) => (e: React.MouseEvent) => void
  handleResizeMouseDown: (holeId: string, cornerIndex?: number) => (e: React.MouseEvent) => void
  handleHoleRotateMouseDown: (holeId: string) => (e: React.MouseEvent) => void
  handleRotatePolygonMouseDown: (e: React.MouseEvent) => void
  onRingClick: (ringIndex: number) => void
  sourceImageContext?: ToolImageContext | null
  showSourceImage: boolean
  sourceImageOpacity: number

  // symmetric editing
  symmetryAxis?: SymmetryAxis | null
  onAxisMouseDown?: (e: React.MouseEvent) => void

  // point eraser
  eraserBrush?: EraserBrush | null
  onEraserPointerDown?: (e: React.PointerEvent) => void
  onEraserPointerMove?: (e: React.PointerEvent) => void
  onEraserPointerLeave?: () => void
}

export function ToolEditorCanvas({
  svgRef, zvbX, zvbY, zvbW, zvbH, isCutoutMode,
  handleBackgroundClick, handleSvgMouseDown,
  gridMinX, gridMaxX, gridMinY, gridMaxY, gridStep, zoom,
  displayPoints, cutPath, smoothed, interiorRings,
  points, editMode, selection,
  handleEdgeClick, handleVertexMouseDown,
  displayHoles, gripPreview, cutoutNotes, onHover, handleHoleMouseDown, handleResizeMouseDown, handleHoleRotateMouseDown,
  handleRotatePolygonMouseDown, onRingClick,
  sourceImageContext, showSourceImage, sourceImageOpacity,
  symmetryAxis, onAxisMouseDown,
  eraserBrush, onEraserPointerDown, onEraserPointerMove, onEraserPointerLeave,
}: Props) {
  const erasing = editMode === 'erase'
  const stopClick = (e: React.MouseEvent) => e.stopPropagation()
  const [hoveredRing, setHoveredRing] = useState<number | null>(null)
  const sourceImage = sourceImageContext && showSourceImage ? (() => {
    const [a, b, c, d, e, f] = sourceImageContext.transform
    const ds = DISPLAY_SCALE
    return {
      url: sourceImageContext.image_url,
      width: sourceImageContext.image_width,
      height: sourceImageContext.image_height,
      // image-pixel coords -> display-mm coords (already includes scale + origin + rotation/flip)
      transform: `matrix(${a * ds} ${b * ds} ${c * ds} ${d * ds} ${e * ds} ${f * ds})`,
    }
  })() : null

  return (
    <>
      {/* SVG canvas - full bleed */}
      <div className="absolute inset-0">
        <svg
          ref={svgRef}
          viewBox={`${zvbX} ${zvbY} ${zvbW} ${zvbH}`}
          preserveAspectRatio="xMidYMid meet"
          className={`w-full h-full ${erasing ? 'cursor-none touch-none' : isCutoutMode ? 'cursor-crosshair' : 'cursor-default'}`}
          style={{ overflow: 'hidden', backgroundColor: 'var(--color-foam)' }}
          onClick={handleBackgroundClick}
          onMouseDown={handleSvgMouseDown}
          onMouseMove={onHover}
          onMouseLeave={() => onHover(null)}
          onPointerDown={onEraserPointerDown}
          onPointerMove={onEraserPointerMove}
          onPointerLeave={onEraserPointerLeave}
        >
          {/* background fill */}
          <rect x={zvbX} y={zvbY} width={zvbW} height={zvbH} fill="var(--color-foam)" />

          {sourceImage && (
            <image
              href={sourceImage.url}
              x={0}
              y={0}
              width={sourceImage.width}
              height={sourceImage.height}
              transform={sourceImage.transform}
              preserveAspectRatio="none"
              opacity={sourceImageOpacity}
              className="pointer-events-none select-none"
            />
          )}

          {/* grid lines */}
          {Array.from({ length: Math.ceil((gridMaxX - gridMinX) / gridStep) + 1 }).map((_, i) => {
            const x = (gridMinX + i * gridStep) * DISPLAY_SCALE
            const isOrigin = gridMinX + i * gridStep === 0
            return (
              <line
                key={`v${i}`}
                x1={x} y1={gridMinY * DISPLAY_SCALE}
                x2={x} y2={gridMaxY * DISPLAY_SCALE}
                stroke={isOrigin ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.08)'}
                strokeWidth={(isOrigin ? 1.5 : 0.5) / zoom}
              />
            )
          })}
          {Array.from({ length: Math.ceil((gridMaxY - gridMinY) / gridStep) + 1 }).map((_, i) => {
            const y = (gridMinY + i * gridStep) * DISPLAY_SCALE
            const isOrigin = gridMinY + i * gridStep === 0
            return (
              <line
                key={`h${i}`}
                x1={gridMinX * DISPLAY_SCALE} y1={y}
                x2={gridMaxX * DISPLAY_SCALE} y2={y}
                stroke={isOrigin ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.08)'}
                strokeWidth={(isOrigin ? 1.5 : 0.5) / zoom}
              />
            )
          })}

          {/* polygon fill */}
          <path
            d={cutPath}
            fillRule="evenodd"
            fill={sourceImage ? 'rgb(var(--canvas-line-rgb) / 0.12)' : 'var(--canvas-pocket)'}
            stroke={sourceImage ? 'var(--canvas-line)' : 'var(--color-pocket)'}
            strokeWidth={(sourceImage ? 2.5 : 2) / zoom}
          />

          {/* the trace the points lie on, where smoothing leaves it */}
          {smoothed && (
            <path
              data-testid="trace-line"
              d={polygonPathData(displayPoints, interiorRings, DISPLAY_SCALE)}
              fill="none"
              stroke="rgba(255,255,255,0.75)"
              strokeWidth={1.25 / zoom}
              className="pointer-events-none"
            />
          )}

          {/* symmetry axis */}
          {symmetryAxis && (() => {
            const ds = DISPLAY_SCALE
            const vertical = symmetryAxis.orientation === 'vertical'
            const pos = symmetryAxis.pos * ds
            const x1 = vertical ? pos : zvbX
            const y1 = vertical ? zvbY : pos
            const x2 = vertical ? pos : zvbX + zvbW
            const y2 = vertical ? zvbY + zvbH : pos
            const hx = vertical ? pos : zvbX + zvbW * 0.5
            const hy = vertical ? zvbY + zvbH * 0.12 : pos
            return (
              <g>
                <line
                  x1={x1} y1={y1} x2={x2} y2={y2}
                  stroke="var(--canvas-line)" strokeWidth={2.5 / zoom}
                  strokeDasharray={`${8 / zoom},${6 / zoom}`}
                  className="pointer-events-none"
                />
                <circle
                  cx={hx} cy={hy} r={9 / zoom}
                  fill="var(--canvas-handle)" stroke="var(--canvas-line)" strokeWidth={2 / zoom}
                  className={vertical ? 'cursor-ew-resize' : 'cursor-ns-resize'}
                  onMouseDown={onAxisMouseDown}
                  onClick={(e) => e.stopPropagation()}
                />
              </g>
            )
          })()}

          {/* per-ring hit areas for fill-ring mode */}
          {editMode === 'fill-ring' && interiorRings?.map((ring, idx) => {
            const d = ring.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x * DISPLAY_SCALE} ${p.y * DISPLAY_SCALE}`).join(' ') + ' Z'
            return (
              <path
                key={`ring-hit-${idx}`}
                d={d}
                fill={hoveredRing === idx ? 'rgb(var(--canvas-line-rgb) / 0.5)' : 'transparent'}
                stroke="none"
                className="cursor-pointer"
                onMouseEnter={() => setHoveredRing(idx)}
                onMouseLeave={() => setHoveredRing(null)}
                onClick={(e) => { e.stopPropagation(); onRingClick(idx) }}
              />
            )
          })}

          {/* edge click targets for add-vertex mode */}
          {editMode === 'add-vertex' && displayPoints.map((p, idx) => {
            const next = displayPoints[(idx + 1) % displayPoints.length]
            const midX = ((p.x + next.x) / 2) * DISPLAY_SCALE
            const midY = ((p.y + next.y) / 2) * DISPLAY_SCALE
            return (
              <g key={`edge-${idx}`}>
                <line
                  x1={p.x * DISPLAY_SCALE} y1={p.y * DISPLAY_SCALE}
                  x2={next.x * DISPLAY_SCALE} y2={next.y * DISPLAY_SCALE}
                  stroke="transparent" strokeWidth={20 / zoom}
                  className="cursor-crosshair"
                  onClick={handleEdgeClick(idx)}
                />
                <circle
                  cx={midX} cy={midY} r={5 / zoom}
                  fill="var(--canvas-add)" stroke="var(--canvas-handle)" strokeWidth={2 / zoom}
                  className="pointer-events-none"
                />
              </g>
            )
          })}

          {/* point eraser: every point is a target, so show them all */}
          {erasing && (
            <g className="pointer-events-none" data-testid="eraser-points">
              {[displayPoints, ...(interiorRings ?? [])].flatMap((ring, r) => ring.map((p, i) => (
                <circle key={`e-${r}-${i}`} cx={p.x * DISPLAY_SCALE} cy={p.y * DISPLAY_SCALE} r={3 * zvbW / 800} fill="var(--canvas-line)" />
              )))}
            </g>
          )}
          {erasing && eraserBrush && (
            <circle
              data-testid="eraser-brush"
              cx={eraserBrush.x * DISPLAY_SCALE}
              cy={eraserBrush.y * DISPLAY_SCALE}
              r={eraserBrush.r * DISPLAY_SCALE}
              fill={eraserBrush.pressed ? 'rgb(var(--canvas-erase-rgb) / 0.25)' : 'rgb(var(--canvas-erase-rgb) / 0.12)'}
              stroke="var(--canvas-erase)"
              strokeWidth={1.5 * zvbW / 800}
              className="pointer-events-none"
            />
          )}

          {/* vertex handles */}
          {(editMode === 'select' || editMode === 'add-vertex' || editMode === 'delete-vertex') && displayPoints.map((p, idx) => (
            <circle
              key={`v-${idx}`}
              cx={p.x * DISPLAY_SCALE}
              cy={p.y * DISPLAY_SCALE}
              r={8 / zoom}
              fill={editMode === 'delete-vertex' ? 'var(--canvas-erase)' : selection?.type === 'vertex' && selection.pointIdx === idx ? 'var(--canvas-line)' : 'var(--canvas-handle)'}
              stroke={editMode === 'delete-vertex' ? 'var(--canvas-erase-edge)' : 'var(--canvas-line)'}
              strokeWidth={2 / zoom}
              className={editMode === 'delete-vertex' ? 'cursor-pointer' : 'cursor-move'}
              onMouseDown={handleVertexMouseDown(idx)}
              onClick={stopClick}
            />
          ))}

          {/* bounding box with corner rotation zones */}
          {editMode === 'select' && displayPoints.length > 0 && (() => {
            const s = zvbW / 800
            const pad = 8 * s
            const box = toolFootprint({ points: displayPoints, finger_holes: displayHoles })
            const dMinX = box.minX * DISPLAY_SCALE - pad
            const dMinY = box.minY * DISPLAY_SCALE - pad
            const dMaxX = box.maxX * DISPLAY_SCALE + pad
            const dMaxY = box.maxY * DISPLAY_SCALE + pad
            const cornerSize = 28 * s
            const corners = [
              { x: dMinX, y: dMinY },
              { x: dMaxX, y: dMinY },
              { x: dMaxX, y: dMaxY },
              { x: dMinX, y: dMaxY },
            ]
            return (
              <g>
                <rect
                  x={dMinX} y={dMinY}
                  width={dMaxX - dMinX} height={dMaxY - dMinY}
                  fill="none" stroke="rgb(var(--canvas-line-rgb) / 0.8)" strokeWidth={1.5 * s}
                  strokeDasharray={`${6 * s},${4 * s}`}
                  className="pointer-events-none"
                />
                {corners.map((c, i) => {
                  const dx = i === 0 || i === 3 ? 1 : -1
                  const dy = i < 2 ? 1 : -1
                  const r = 14 * s
                  return (
                    <g key={i}>
                      <path
                        d={`M${c.x},${c.y + dy * r} A${r},${r} 0 0 ${dy * dx > 0 ? 1 : 0} ${c.x + dx * r},${c.y}`}
                        fill="none" stroke="rgb(var(--canvas-line-rgb))" strokeWidth={2 * s}
                        className="pointer-events-none"
                      />
                      <rect
                        x={c.x - cornerSize / 2} y={c.y - cornerSize / 2}
                        width={cornerSize} height={cornerSize}
                        fill="transparent"
                        className="cursor-rotate"
                        onMouseDown={handleRotatePolygonMouseDown}
                        onClick={stopClick}
                      />
                    </g>
                  )
                })}
              </g>
            )
          })()}

          {/* finger holes / cutouts */}
          <CutoutOverlay
            holes={displayHoles}
            outline={displayPoints}
            warnings={cutoutNotes}
            zoom={zoom}
            interactive
            selectedId={selection?.type === 'hole' ? selection.holeId : undefined}
            editMode={editMode}
            onMouseDown={(id, e) => { e.stopPropagation(); handleHoleMouseDown(id)(e) }}
            onClick={stopClick}
          />

          {/* not interactive, so clicks and panning reach the canvas under it */}
          {gripPreview && (
            <g opacity={0.7} className="pointer-events-none">
              <CutoutOverlay holes={[gripPreview]} outline={displayPoints} zoom={zoom} warnings={cutoutNotes} />
            </g>
          )}

          {/* selected hole handles */}
          {selection?.type === 'hole' && (() => {
            const fh = displayHoles.find(h => h.id === selection.holeId)
            if (!fh || isGrip(fh.shape)) return null
            const x = fh.x * DISPLAY_SCALE
            const y = fh.y * DISPLAY_SCALE
            const r = fh.radius * DISPLAY_SCALE
            const shape = fh.shape || 'circle'
            const rotation = fh.rotation || 0
            const isRectangular = isRectangularCutout(shape)
            const w = isRectangular && fh.width ? fh.width * DISPLAY_SCALE : r * 2
            const h = isRectangular && fh.height ? fh.height * DISPLAY_SCALE : r * 2
            const s = zvbW / 800
            const handleR = 10 * s
            const topEdge = shape === 'circle' || shape === 'cylinder' || shape === 'scoop' ? r : h / 2
            const hr = 18 * s

            if (isRectangular) {
              const hw = w / 2, hh = h / 2
              const corners = [
                { x: -hw, y: -hh },
                { x: hw, y: -hh },
                { x: hw, y: hh },
                { x: -hw, y: hh },
              ]
              return (
                <g transform={`translate(${x},${y})${rotation !== 0 ? ` rotate(${rotation})` : ''}`}>
                  {corners.map((c, i) => (
                    <circle
                      key={i}
                      cx={c.x} cy={c.y} r={handleR}
                      fill="var(--canvas-handle)" stroke="var(--canvas-line)" strokeWidth={2 * s}
                      className="cursor-nwse-resize"
                      onMouseDown={handleResizeMouseDown(fh.id, i)}
                      onClick={stopClick}
                    />
                  ))}
                  <line
                    x1={0} y1={0}
                    x2={0} y2={-hh - 20 * s}
                    stroke="rgb(var(--canvas-line-rgb) / 0.6)" strokeWidth={2 * s} strokeDasharray={`${6 * s},${5 * s}`}
                  />
                  <circle
                    cx={0} cy={-hh - 20 * s - hr}
                    r={hr}
                    fill="var(--canvas-line)" stroke="white" strokeWidth={2 * s}
                    className="cursor-rotate"
                    onMouseDown={handleHoleRotateMouseDown(fh.id)}
                    onClick={stopClick}
                  />
                  <text
                    x={0} y={-hh - 20 * s - hr * 0.4}
                    textAnchor="middle" fill="white" fontSize={hr * 1.3}
                    className="pointer-events-none select-none"
                  >&#x21BB;</text>
                </g>
              )
            }

            // circle / square: single resize handle + rotation for squares
            const resizeOffset = shape === 'circle' ? r : r
            return (
              <g transform={rotation !== 0 ? `rotate(${rotation} ${x} ${y})` : undefined}>
                <circle
                  cx={x + resizeOffset} cy={y} r={12 * s}
                  fill="var(--canvas-line)" stroke="white" strokeWidth={2 * s}
                  className="cursor-ew-resize"
                  onMouseDown={handleResizeMouseDown(fh.id)}
                  onClick={stopClick}
                />
                {shape === 'square' && <>
                  <line
                    x1={x} y1={y}
                    x2={x} y2={y - topEdge - 20 * s}
                    stroke="rgb(var(--canvas-line-rgb) / 0.6)" strokeWidth={2 * s} strokeDasharray={`${6 * s},${5 * s}`}
                  />
                  <circle
                    cx={x} cy={y - topEdge - 20 * s - hr}
                    r={hr}
                    fill="var(--canvas-line)" stroke="white" strokeWidth={2 * s}
                    className="cursor-rotate"
                    onMouseDown={handleHoleRotateMouseDown(fh.id)}
                    onClick={stopClick}
                  />
                  <text
                    x={x} y={y - topEdge - 20 * s - hr * 0.4}
                    textAnchor="middle" fill="white" fontSize={hr * 1.3}
                    className="pointer-events-none select-none"
                  >&#x21BB;</text>
                </>}
              </g>
            )
          })()}
        </svg>
      </div>
    </>
  )
}
