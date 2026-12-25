import type { Point, ProfilePoint, ToolShapeView } from '@/types'
import { edgeLine, framePoint, plainFrame, profileOutline } from '@/lib/toolShape'

/** The tool from the side, standing on the table. */
export function SidePicture({ section, lengthMm, heightMm }: { section: ProfilePoint[]; lengthMm: number; heightMm: number }) {
  const frame = plainFrame(lengthMm, heightMm)
  const [start, end] = [framePoint(frame, 0, 0), framePoint(frame, 1, 0)]
  const unit = frame.width / 100
  return (
    <svg viewBox={`0 0 ${frame.width} ${frame.height}`} role="img" aria-label="The tool from the side" className="block max-h-56 w-full rounded-lg bg-foam">
      <path d={profileOutline(section, frame)} fill="var(--canvas-pocket)" />
      <polyline points={edgeLine(section, 'bottom', frame)} fill="none" stroke="var(--canvas-depth)" strokeWidth={unit * 0.7} />
      <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="var(--canvas-label)" strokeWidth={unit * 0.3} strokeDasharray={`${unit} ${unit}`} />
    </svg>
  )
}

/** How high the tool's underside is, seen from above, with the traced outline over it. */
export function UndersidePicture({ view, outline }: { view: ToolShapeView; outline: Point[] }) {
  const [x, y, width, height] = view.map_box
  return (
    <svg viewBox={`${x} ${y} ${width} ${height}`} role="img" aria-label="Height of the tool's underside, from above" className="block max-h-72 w-full rounded-lg bg-foam">
      <image href={view.map} x={x} y={y} width={width} height={height} preserveAspectRatio="none" />
      <polygon
        points={outline.map(p => `${p.x},${p.y}`).join(' ')}
        fill="none" stroke="var(--canvas-add)" strokeWidth={Math.max(width, height) / 250}
      />
    </svg>
  )
}
