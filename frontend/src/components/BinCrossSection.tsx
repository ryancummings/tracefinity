import type { BinConfig, BinStickOut } from '@/types'
import { formatMm, LIP_HEIGHT as LIP, outerHeight } from '@/lib/stacking'
import { calcMaxCutoutDepth, GF_BASE_HEIGHT, GF_HEIGHT_UNIT, MIN_CUTOUT_DEPTH } from '@/lib/binDefaults'

const VIEW_W = 256
const VIEW_H = 112
// room for the size labels either side of the bin
const SIDE = 66
const BIN_W = VIEW_W - 2 * SIDE

function mm(value: number): string {
  return `${Number(value.toFixed(2))} mm`
}

function Dimension({ x, from, to, label, side }: { x: number; from: number; to: number; label: string; side: 'left' | 'right' }) {
  const text = side === 'left' ? x - 6 : x + 6
  return (
    <g>
      <path d={`M ${x - 3} ${from} H ${x + 3} M ${x} ${from} V ${to} M ${x - 3} ${to} H ${x + 3}`} stroke="var(--color-text-muted)" fill="none" />
      <text x={text} y={(from + to) / 2} dominantBaseline="middle" textAnchor={side === 'left' ? 'end' : 'start'} fontSize="11" fill="var(--color-text-primary)">
        {label}
      </text>
    </g>
  )
}

/** The bin cut in half, to scale from top to bottom, so depth and height can be judged together. */
export function BinCrossSection({ config, stickOut }: { config: BinConfig; stickOut?: BinStickOut | null }) {
  const max = calcMaxCutoutDepth(config.height_units)
  const face = config.height_units * GF_HEIGHT_UNIT
  const rim = config.stacking_lip ? config.rim_units * GF_HEIGHT_UNIT : 0
  const total = outerHeight(config)
  const over = stickOut && stickOut.mm > 0 ? stickOut.mm : 0
  const depth = Math.min(Math.max(MIN_CUTOUT_DEPTH, config.cutout_depth), max)
  const insert = config.insert_enabled ? Math.min(config.insert_height, max - depth) : 0
  const floor = face - depth - insert

  const scale = Math.min(3, (VIEW_H - 16) / Math.max(total, face + over))
  const y = (z: number) => VIEW_H - 8 - z * scale
  const left = SIDE
  const right = SIDE + BIN_W
  const wall = 7
  const foot = Math.min(6, GF_BASE_HEIGHT * scale)
  const middle = VIEW_W / 2
  const pocketLeft = left + 22
  const pocketRight = right - 22
  const bevel = Math.min(config.cutout_chamfer, depth) * scale

  const feet = [[left, middle - 1], [middle + 1, right]]
  const magnets = config.magnets && !config.half_grid_base
  const summary = `Side view. The bin is ${mm(total)} tall. Pockets are ${mm(depth)} deep with ${mm(floor)} of bin under them.${over > 0 ? ` ${stickOut!.name} stands ${formatMm(over)} above the top face.` : ''}`

  return (
    <figure className="mb-2 rounded border border-border bg-inset px-1 py-1.5">
      <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} role="img" aria-label={summary} className="mx-auto block w-full max-w-sm tabular-nums">
        {feet.map(([a, b]) => (
          <path key={a} d={`M ${a} ${y(GF_BASE_HEIGHT)} L ${a + foot} ${y(0)} H ${b - foot} L ${b} ${y(GF_BASE_HEIGHT)} Z`} fill="var(--color-foam)" />
        ))}
        <rect x={left} y={y(face)} width={BIN_W} height={y(GF_BASE_HEIGHT) - y(face) + 0.5} fill="var(--color-foam)" />
        {config.stacking_lip && [[left, 1], [right, -1]].map(([x, dir]) => (
          <path key={x} d={`M ${x} ${y(face) + 0.5} V ${y(total)} L ${x + dir * wall} ${y(face + rim)} V ${y(face) + 0.5} Z`} fill="var(--color-foam)" />
        ))}
        <path
          d={`M ${pocketLeft - bevel} ${y(face)} L ${pocketLeft} ${y(face) + bevel} V ${y(floor)} H ${pocketRight} V ${y(face) + bevel} L ${pocketRight + bevel} ${y(face)} Z`}
          fill="var(--color-pocket)"
        />
        {over > 0 && !stickOut!.is_label && (
          <rect
            x={pocketLeft + 10} y={y(face + over)} width={pocketRight - pocketLeft - 20} height={(over + depth) * scale} rx={2}
            fill="var(--color-surface)" fillOpacity={0.55} stroke="var(--color-text-primary)" strokeDasharray="3,2"
          />
        )}
        {insert > 0 && <rect x={pocketLeft + 1.5} y={y(floor + insert)} width={pocketRight - pocketLeft - 3} height={insert * scale} fill="var(--color-warning-line)" />}
        {magnets && feet.map(([a, b]) => [a + 14, b - 14].map(x => (
          <rect key={x} x={x - 5} y={y(config.magnet_depth)} width={10} height={config.magnet_depth * scale} fill="var(--color-inset)" />
        )))}
        <Dimension x={left - 8} from={y(total)} to={y(0)} label={mm(total)} side="left" />
        <Dimension x={right + 8} from={y(face)} to={y(face - depth)} label={mm(depth)} side="right" />
      </svg>
      <figcaption className="px-2 text-center text-2xs text-text-secondary">
        {mm(floor)} of bin left under each pocket{depth >= max && ', as deep as this height allows'}
      </figcaption>
    </figure>
  )
}
