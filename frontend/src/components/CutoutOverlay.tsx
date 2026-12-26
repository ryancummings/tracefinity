import { useId } from 'react'
import type { FingerHole, Point } from '@/types'
import { DEFAULT_CUTOUT_DEPTH, DISPLAY_SCALE } from '@/lib/constants'
import { filletedRectangleRadius, isFilletedRectangleCutout, isRectangularCutout, scoopFloorRadius } from '@/lib/cutouts'
import { isGrip, resolveGrip } from '@/lib/grips'
import { polygonPathData } from '@/lib/svg'

interface Props {
  holes: FingerHole[]
  // the tool the cutouts belong to; grips are drawn on its edge
  outline?: Point[]
  zoom?: number
  interactive?: boolean
  selectedId?: string
  editMode?: string
  defaultCutoutDepth?: number
  maxCutoutDepth?: number
  insertAllowance?: number
  // cutouts to outline in amber, with the reason as a tooltip
  warnings?: Map<string, string>
  onMouseDown?: (id: string, e: React.MouseEvent) => void
  onClick?: (e: React.MouseEvent) => void
}

export function CutoutOverlay({ holes, outline = [], zoom = 1, interactive, selectedId, editMode, defaultCutoutDepth, maxCutoutDepth, insertAllowance = 0, warnings, onMouseDown, onClick }: Props) {
  const clipId = useId()
  return (
    <>
      {/* a pinch grip is cut beside the tool, never under it */}
      {holes.some(fh => fh.shape === 'pinch') && (
        <clipPath id={clipId}>
          <path clipRule="evenodd" d={`M-1e5,-1e5H1e5V1e5H-1e5Z ${polygonPathData(outline, [], DISPLAY_SCALE)}`} />
        </clipPath>
      )}
      {holes.filter(fh => !fh.disabled).map(fh => {
        const x = fh.x * DISPLAY_SCALE
        const y = fh.y * DISPLAY_SCALE
        const r = fh.radius * DISPLAY_SCALE
        const shape = fh.shape || 'circle'
        const rotation = fh.rotation || 0
        const isSelected = interactive && selectedId === fh.id
        const isRectangular = isRectangularCutout(shape)
        const isFilleted = isFilletedRectangleCutout(shape)
        const w = isRectangular && fh.width ? fh.width * DISPLAY_SCALE : r * 2
        const h = isRectangular && fh.height ? fh.height * DISPLAY_SCALE : r * 2

        const fill = isSelected ? 'var(--canvas-cutout-active)' : 'var(--canvas-cutout)'
        const warning = warnings?.get(fh.id)
        const stroke = warning ? 'var(--canvas-warning)' : isSelected ? '#ffffff' : 'var(--canvas-pocket-edge)'
        const strokeWidth = (isSelected ? 3 : warning ? 2 : 1) / zoom
        const requestedDepth = (fh.depth_override ?? defaultCutoutDepth ?? DEFAULT_CUTOUT_DEPTH) + insertAllowance
        const cutoutDepth = (maxCutoutDepth === undefined ? requestedDepth : Math.min(maxCutoutDepth, Math.max(5, requestedDepth))) * DISPLAY_SCALE
        const filletR = filletedRectangleRadius(w, cutoutDepth)
        const left = x - w / 2
        const right = x + w / 2
        const top = y - h / 2
        const bottom = y + h / 2
        const cursor = interactive && editMode === 'select' ? 'cursor-move' : interactive ? 'cursor-default' : 'pointer-events-none'

        if (isGrip(shape)) {
          const grip = resolveGrip(fh, outline)
          if (!grip) return null
          return (
            <g
              key={fh.id} data-testid="grip" className={cursor}
              onMouseDown={interactive && onMouseDown ? (e) => onMouseDown(fh.id, e) : undefined}
              onClick={interactive && onClick ? onClick : undefined}
            >
              {warning && <title>{warning}</title>}
              <path
                d={grip.pads.map(pad => polygonPathData(pad, [], DISPLAY_SCALE)).join(' ')}
                fill={fill} stroke={stroke} strokeWidth={strokeWidth}
                clipPath={shape === 'pinch' ? `url(#${clipId})` : undefined}
              />
              <circle
                cx={grip.edge.x * DISPLAY_SCALE} cy={grip.edge.y * DISPLAY_SCALE} r={(isSelected ? 12 : 8) / zoom}
                fill={warning ? 'var(--canvas-warning)' : 'white'} stroke="var(--canvas-line)" strokeWidth={2 / zoom}
              />
            </g>
          )
        }

        return (
          <g key={fh.id} transform={rotation !== 0 ? `rotate(${rotation} ${x} ${y})` : undefined}>
            {warning && <title>{warning}</title>}
            {(shape === 'circle' || shape === 'cylinder' || shape === 'scoop') && (
              <circle
                cx={x} cy={y} r={r}
                fill={fill} stroke={stroke} strokeWidth={strokeWidth}
                className={cursor}
                onMouseDown={interactive && onMouseDown ? (e) => onMouseDown(fh.id, e) : undefined}
                onClick={interactive && onClick ? onClick : undefined}
              />
            )}
            {(shape === 'cylinder' || (shape === 'scoop' && defaultCutoutDepth !== undefined)) && (
              <circle
                cx={x} cy={y} r={Math.max(0.5, shape === 'scoop' ? scoopFloorRadius(r, cutoutDepth) : r * 0.35)}
                fill="none" stroke={stroke} strokeWidth={strokeWidth}
                className="pointer-events-none"
              />
            )}
            {(shape === 'square' || isRectangular) && (
              <rect
                x={left} y={top} width={w} height={h}
                fill={fill} stroke={stroke} strokeWidth={strokeWidth}
                className={cursor}
                onMouseDown={interactive && onMouseDown ? (e) => onMouseDown(fh.id, e) : undefined}
                onClick={interactive && onClick ? onClick : undefined}
              />
            )}
            {/* the fillets round the floor into the two side walls and run the
                full height, so from above the pocket is a plain rectangle; dashes
                mark where the flat floor starts once the depth, and so the fillet
                radius, is known */}
            {isFilleted && defaultCutoutDepth !== undefined && filletR > 0 && (
              <g className="pointer-events-none">
                {[left + filletR, right - filletR].map(fx => (
                  <line
                    key={fx}
                    x1={fx} y1={top} x2={fx} y2={bottom}
                    stroke={stroke} strokeWidth={strokeWidth} strokeDasharray={`${4 / zoom} ${3 / zoom}`}
                  />
                ))}
              </g>
            )}
          </g>
        )
      })}
    </>
  )
}
