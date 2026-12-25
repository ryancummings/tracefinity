'use client'

import { useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { OptionalNumber } from '@/components/OptionalNumber'
import { MAX_HEIGHT_MM } from '@/components/ToolHeightPanel'
import type { Point, ProfilePoint } from '@/types'
import { addPlace, edgeLine, framePoint, moveEdge, moveEnd, profileOutline } from '@/lib/toolShape'
import type { ProfileFrame } from '@/lib/toolShape'
import { applyAffine, invertAffine } from '@/lib/affine'

type Edge = 'top' | 'bottom'
type End = 'first' | 'last'
const ENDS: End[] = ['first', 'last']
const EDGES: Edge[] = ['top', 'bottom']
const EDGE_NAMES = { top: 'Top', bottom: 'Underside' }

interface Props {
  points: ProfilePoint[]
  frame: ProfileFrame
  photoUrl: string | null
  onChange: (points: ProfilePoint[]) => void
  // lets the ends of the tool be moved over the photo
  onEndsChange?: (points: ProfilePoint[], frame: ProfileFrame) => void
}

/** The side of a tool with handles on its top and underside. */
export function ProfileEditor({ points, frame, photoUrl, onChange, onEndsChange }: Props) {
  const svgRef = useRef<SVGSVGElement>(null)
  const dragRef = useRef<{ index: number; edge: Edge | End; dx: number; dy: number } | null>(null)
  const [selected, setSelected] = useState(0)
  const index = Math.min(selected, points.length - 1)
  const place = points[index]
  const [viewX, viewY, viewWidth, viewHeight] = frame.view
  const unit = viewWidth / 100
  const isEnd = (edge: Edge | End): edge is End => edge === 'first' || edge === 'last'
  // the marks for the ends hang below the table, clear of the points
  const endSpot = (end: End) => {
    const [, , c, d] = frame.transform
    const at = framePoint(frame, end === 'first' ? 0 : 1, 0)
    const down = unit * 6 / Math.hypot(c, d)
    return { x: at.x - c * down, y: at.y - d * down }
  }
  const start = framePoint(frame, 0, 0)
  const end = framePoint(frame, 1, 0)

  function pictureSpot(event: PointerEvent): Point | null {
    const box = svgRef.current?.getBoundingClientRect()
    if (!box?.width) return null
    // the picture keeps its shape, so one scale fits both ways
    const scale = viewWidth / box.width
    return { x: viewX + (event.clientX - box.left) * scale, y: viewY + (event.clientY - box.top) * scale }
  }

  // the nearest handle is taken, so a finger need not hit it
  function grab(event: PointerEvent<SVGSVGElement>) {
    const spot = pictureSpot(event)
    if (!spot || event.button !== 0) return
    const handles: { i: number; edge: Edge | End; at: Point; distance: number }[] = points.flatMap((p, i) => EDGES.map(edge => {
      const at = framePoint(frame, p.at, p[edge])
      return { i, edge, at, distance: Math.hypot(at.x - spot.x, at.y - spot.y) }
    }))
    if (onEndsChange) {
      for (const end of ENDS) {
        const at = endSpot(end)
        handles.push({ i: end === 'first' ? 0 : points.length - 1, edge: end, at, distance: Math.hypot(at.x - spot.x, at.y - spot.y) })
      }
    }
    const nearest = handles.reduce((best, h) => h.distance < best.distance ? h : best)
    setSelected(nearest.i)
    dragRef.current = { index: nearest.i, edge: nearest.edge, dx: nearest.at.x - spot.x, dy: nearest.at.y - spot.y }
    svgRef.current?.setPointerCapture?.(event.pointerId)
  }

  function drag(event: PointerEvent) {
    const held = dragRef.current
    const spot = held && pictureSpot(event)
    const toMm = invertAffine(frame.transform)
    if (!held || !spot || !toMm) return
    const mm = applyAffine(toMm, { x: spot.x + held.dx, y: spot.y + held.dy })
    if (isEnd(held.edge)) shiftEnd(held.edge, mm.x)
    else onChange(moveEdge(points, held.index, held.edge, mm.y, MAX_HEIGHT_MM))
  }

  function shiftEnd(end: End, alongMm: number) {
    const moved = moveEnd(points, frame, end, alongMm)
    onEndsChange?.(moved.points, moved.frame)
  }

  function stepEnd(event: KeyboardEvent, end: End) {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key]
    if (!by) return
    event.preventDefault()
    // right is right in the picture, whichever way the profile runs
    const way = frame.transform[0] < 0 ? -by : by
    shiftEnd(end, (end === 'first' ? 0 : frame.lengthMm) + way * (event.shiftKey ? 5 : 0.5))
  }

  function step(event: KeyboardEvent, i: number, edge: Edge) {
    const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key]
    if (!by) return
    event.preventDefault()
    onChange(moveEdge(points, i, edge, points[i][edge] + by * (event.shiftKey ? 1 : 0.1), MAX_HEIGHT_MM))
  }

  return (
    <div className="space-y-3">
      <svg
        ref={svgRef}
        viewBox={`${viewX} ${viewY} ${viewWidth} ${viewHeight}`}
        className="block w-full cursor-ns-resize touch-none rounded-lg bg-foam"
        role="group"
        aria-label="Side of the tool"
        onPointerDown={grab}
        onPointerMove={drag}
        onPointerUp={() => { dragRef.current = null }}
        onPointerCancel={() => { dragRef.current = null }}
      >
        {photoUrl && <image href={photoUrl} width={frame.width} height={frame.height} preserveAspectRatio="none" />}
        <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="var(--canvas-label)" strokeWidth={unit * 0.3} strokeDasharray={`${unit} ${unit}`} />
        <path d={profileOutline(points, frame)} fill="rgb(var(--canvas-line-rgb) / 0.2)" />
        <polyline points={edgeLine(points, 'top', frame)} fill="none" stroke="var(--canvas-line)" strokeWidth={unit * 0.4} />
        <polyline points={edgeLine(points, 'bottom', frame)} fill="none" stroke="var(--canvas-depth)" strokeWidth={unit * 0.6} />
        {onEndsChange && ENDS.map(end => {
          const mark = endSpot(end)
          const top = framePoint(frame, end === 'first' ? 0 : 1, Math.max(...points.map(p => p.top)))
          return (
            <g
              key={end}
              role="slider"
              tabIndex={0}
              aria-label={end === 'first' ? 'Start of the tool' : 'End of the tool'}
              aria-valuemin={0}
              aria-valuemax={Math.round(frame.width)}
              aria-valuenow={Math.round(mark.x)}
              className="cursor-ew-resize"
              onKeyDown={e => stepEnd(e, end)}
            >
              <line x1={mark.x} y1={mark.y} x2={top.x} y2={top.y} stroke="var(--canvas-warning)" strokeWidth={unit * 0.3} />
              <rect
                x={mark.x - unit * 1.2} y={mark.y - unit * 1.2} width={unit * 2.4} height={unit * 2.4} rx={unit * 0.4}
                fill="var(--canvas-warning)" stroke="var(--canvas-handle)" strokeWidth={unit * 0.25}
              />
            </g>
          )
        })}
        {points.map((p, i) => EDGES.map(edge => {
          const spot = framePoint(frame, p.at, p[edge])
          return (
            <g
              key={`${i}-${edge}`}
              role="slider"
              tabIndex={0}
              aria-label={`${EDGE_NAMES[edge]} ${i + 1} of ${points.length}`}
              aria-valuemin={edge === 'top' ? p.bottom : 0}
              aria-valuemax={edge === 'top' ? MAX_HEIGHT_MM : p.top}
              aria-valuenow={Number(p[edge].toFixed(1))}
              aria-valuetext={`${p[edge].toFixed(1)} mm`}
              aria-orientation="vertical"
              onFocus={() => setSelected(i)}
              onKeyDown={e => step(e, i, edge)}
            >
              <circle
                cx={spot.x} cy={spot.y} r={i === index ? unit : unit * 0.65}
                fill={i === index ? 'var(--canvas-add)' : edge === 'top' ? 'var(--canvas-line)' : 'var(--canvas-depth)'}
                stroke="var(--canvas-handle)" strokeWidth={unit * 0.25}
              />
            </g>
          )
        }))}
      </svg>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <span className="tabular-nums text-text-secondary">Point {index + 1} of {points.length}, {(place.at * frame.lengthMm).toFixed(0)} mm along</span>
        {EDGES.map(edge => (
          <span key={edge} className="flex items-center gap-1.5">
            {EDGE_NAMES[edge]}
            <OptionalNumber
              label={`${EDGE_NAMES[edge]} at this point in mm`}
              value={Number(place[edge].toFixed(1))}
              placeholder="0"
              min={0}
              max={MAX_HEIGHT_MM}
              onCommit={value => onChange(moveEdge(points, index, edge, value ?? 0, MAX_HEIGHT_MM))}
            />
            mm
          </span>
        ))}
        <span className="flex gap-2">
          <button
            onClick={() => {
              const added = addPlace(points, index)
              if (!added) return
              onChange(added.points)
              setSelected(added.index)
            }}
            className="btn-secondary h-8 px-3 text-xs"
          >Add point</button>
          <button
            onClick={() => onChange(points.filter((_, i) => i !== index))}
            // the ends hold the profile at the tool's full length
            disabled={index === 0 || index === points.length - 1}
            className="btn-secondary h-8 px-3 text-xs"
          >Remove point</button>
        </span>
      </div>
    </div>
  )
}
