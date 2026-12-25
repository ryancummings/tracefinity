'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, Plus, TriangleAlert, X } from 'lucide-react'
import type { BinSummary } from '@/types'
import { DEFAULT_BIN_COLOR } from '@/lib/drawerLayout'
import { GF_HEIGHT_UNIT } from '@/lib/binDefaults'
import { projectScopedHref } from '@/lib/projectNavigation'
import { binLabel } from '@/lib/projectSelectors'
import { formatMm, outerHeight, stackedHeight, unitsLeftOnTop, type Stack, type StackMeasure, type StackProblem } from '@/lib/stacking'

interface Props {
  projectId: string
  stack: Stack
  measure: StackMeasure
  limitMm: number | null
  baseMm: number
  candidates: { bin: BinSummary; rotation: number; fits: boolean }[]
  /** The bin whose lip is being changed, while that saves. */
  raisingBinId: string | null
  onAdd: (binId: string, rotation: number) => void
  onRemove: (placementId: string) => void
  onSwap: (placementId: string, direction: 'up' | 'down') => void
  onRaiseLip: (binId: string, units: number) => void
}

const VIEW_W = 240
const VIEW_H = 150

/** The stack from the side, to scale: bins, tools standing out of them, and the drawer's height. */
function StackElevation({ measure, limitMm, baseMm }: Pick<Props, 'measure' | 'limitMm' | 'baseMm'>) {
  const scale = (VIEW_H - 22) / Math.max(measure.height, limitMm ?? 0, 1)
  const y = (z: number) => VIEW_H - 6 - z * scale
  const left = 24
  const width = 132
  const tooTall = measure.problems.some(p => p.kind === 'too-tall')
  const hits = new Set(measure.problems.flatMap(p => (p.kind === 'hits-above' ? [p.placementId] : [])))
  const line = tooTall ? 'var(--color-danger)' : 'var(--color-text-muted)'
  const top = left + width + 14

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      role="img"
      aria-label={`Side view. The stack is ${formatMm(measure.height)} high${limitMm === null ? '' : ` in a drawer with ${formatMm(limitMm)}`}.`}
      className="mx-auto block w-full max-w-sm tabular-nums"
    >
      <path d={`M 6 ${y(0)} H ${left + width + 18}`} stroke="var(--color-text-muted)" />
      {baseMm > 0 && <rect x={left - 6} y={y(baseMm)} width={width + 12} height={baseMm * scale} fill="var(--color-border)" />}
      {measure.levels.map(({ placement, bin, z, toolTop }, i) => {
        const face = z + bin.height_units * GF_HEIGHT_UNIT
        const seat = z + stackedHeight(bin)
        const color = placement.color ?? DEFAULT_BIN_COLOR
        const end = z + outerHeight(bin)
        return (
          <g key={placement.id}>
            <path
              d={`M ${left + 3} ${y(z)} H ${left + width - 3} L ${left + width} ${y(z + 4.75)} V ${y(end)} L ${left + width - 6} ${y(seat)} V ${y(face)} H ${left + 6} V ${y(seat)} L ${left} ${y(end)} V ${y(z + 4.75)} Z`}
              fill={color} fillOpacity={0.35} stroke={color}
            />
            {toolTop !== null && (
              <rect
                x={left + 34} y={y(toolTop)} width={width - 68} height={(toolTop - face) * scale}
                fill={hits.has(placement.id) ? 'var(--color-danger)' : 'var(--color-pocket)'}
                stroke={hits.has(placement.id) ? 'var(--color-danger)' : 'none'}
              />
            )}
            <text x={left + width / 2} y={(y(z) + y(face)) / 2} dominantBaseline="middle" textAnchor="middle" fontSize="10" fill="var(--color-text-primary)">
              {i + 1}
            </text>
          </g>
        )
      })}
      {limitMm !== null && (
        <path d={`M 6 ${y(limitMm)} H ${left + width + 18}`} stroke={line} strokeWidth={1.5} strokeDasharray="5,3" />
      )}
      <path d={`M ${top - 3} ${y(measure.height)} H ${top + 3} M ${top} ${y(measure.height)} V ${y(0)}`} stroke="var(--color-text-muted)" fill="none" />
      <text x={top + 6} y={y(measure.height / 2)} dominantBaseline="middle" fontSize="11" fill="var(--color-text-primary)">
        {formatMm(measure.height)}
      </text>
    </svg>
  )
}

function problemText(problem: StackProblem, stack: Stack): string {
  const level = (id: string) => stack.placements.findIndex(p => p.id === id) + 1
  switch (problem.kind) {
    case 'too-tall':
      return problem.byTool
        ? `${problem.byTool} comes ${formatMm(problem.overMm)} too close to the top of the drawer.`
        : `${formatMm(problem.overMm)} too high for the drawer.`
    case 'hits-above': {
      const what = problem.isLabel ? `The raised label “${problem.name}”` : problem.name
      return `${what} stands ${formatMm(problem.stickOutMm)} out of bin ${level(problem.placementId)}, with ${formatMm(problem.roomMm)} of room under the bin above.`
    }
    case 'no-lip':
      return `Bin ${level(problem.placementId)} has no stacking lip, so the bin above can slide off.`
    case 'size':
      return `Bin ${level(problem.placementId)} no longer has the size of the bin under it.`
  }
}

/** One stack in a drawer plan: how high it is, what is wrong with it, and what can go on top. */
export function StackPanel({ projectId, stack, measure, limitMm, baseMm, candidates, raisingBinId, onAdd, onRemove, onSwap, onRaiseLip }: Props) {
  const [adding, setAdding] = useState(false)
  const levels = measure.levels
  const count = levels.length
  const left = limitMm === null ? null : unitsLeftOnTop(measure, limitMm)
  const single = count < 2

  return (
    <section aria-label="Selected stack" className="py-4">
      <h3 className="mb-2 text-sm font-semibold text-text-primary">{single ? 'Selected bin' : `Stack of ${count} bins`}</h3>
      <div className="rounded border border-border bg-inset px-1 py-1.5">
        <StackElevation measure={measure} limitMm={limitMm} baseMm={baseMm} />
      </div>

      {measure.problems.map((problem, i) => (
        <div key={i} role="status" className="mt-2 rounded bg-warning-soft px-2.5 py-2 text-xs text-warning">
          <p className="flex items-start gap-1.5"><TriangleAlert className="mt-px h-4 w-4 flex-shrink-0" />{problemText(problem, stack)}</p>
          {problem.kind === 'hits-above' && (problem.raiseTo !== null ? (
            <button
              type="button"
              disabled={raisingBinId !== null}
              onClick={() => onRaiseLip(problem.binId, problem.raiseTo!)}
              title="Changes the bin itself, so every copy of it"
              className="btn-secondary mt-2 h-9 w-full px-2 text-xs"
            >
              {raisingBinId === problem.binId ? 'Saving...' : `Set Raise Lip to ${problem.raiseTo}u`}
            </button>
          ) : <p className="mt-1">Raise Lip cannot clear this. Put this bin on top, or make the pocket deeper.</p>)}
        </div>
      ))}

      {measure.toolsWithoutHeight.length > 0 && (
        <p className="mt-2 text-2xs text-text-secondary">
          Not checked: {measure.toolsWithoutHeight.slice(0, 3).join(', ')}{measure.toolsWithoutHeight.length > 3 ? ` and ${measure.toolsWithoutHeight.length - 3} more` : ''}. Add a thickness on the tool&apos;s page, or by selecting the tool in its bin.
        </p>
      )}

      <ol reversed className="mt-3 space-y-1">
        {levels.map(({ placement, bin }, i) => ({ placement, bin, i })).reverse().map(({ placement, bin, i }) => (
          <li key={placement.id} className="flex min-h-9 items-center gap-1 rounded border border-border bg-surface pl-2.5 text-xs">
            <span className="w-4 flex-shrink-0 tabular-nums text-text-muted">{i + 1}</span>
            <span className="min-w-0 flex-1">
              <Link href={projectScopedHref(projectId, `/bins/${bin.id}`)} className="block truncate font-medium hover:text-accent hover:underline">{binLabel(bin)}</Link>
            </span>
            <span className="flex-shrink-0 tabular-nums text-text-secondary">{bin.height_units}u{bin.stacking_lip && bin.rim_units > 0 ? ` + ${bin.rim_units}u` : ''}</span>
            {!single && (
              <>
                <button type="button" disabled={i === count - 1} onClick={() => onSwap(placement.id, 'up')} aria-label={`Move ${binLabel(bin)} up`} className="btn-icon touch-target disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                <button type="button" disabled={i === 0} onClick={() => onSwap(placement.id, 'down')} aria-label={`Move ${binLabel(bin)} down`} className="btn-icon touch-target disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                <button type="button" onClick={() => onRemove(placement.id)} aria-label={`Take ${binLabel(bin)} out of the stack`} className="btn-icon touch-target"><X className="h-4 w-4" /></button>
              </>
            )}
          </li>
        ))}
      </ol>

      <button type="button" aria-expanded={adding} onClick={() => setAdding(open => !open)} className="btn-secondary mt-2 h-9 w-full px-3 text-xs">
        <Plus className="h-4 w-4" />
        Stack a bin on top
      </button>
      {left !== null && (
        <p className="mt-1.5 text-2xs text-text-secondary">
          {left > 0 ? `Room on top for a bin up to ${left}u high.` : 'No room on top for another bin.'}
        </p>
      )}
      {adding && (
        <ul className="mt-1.5 space-y-1">
          {candidates.map(({ bin, rotation, fits }) => (
            <li key={bin.id}>
              <button
                type="button"
                onClick={() => onAdd(bin.id, rotation)}
                className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded border border-border bg-surface px-2.5 text-left text-xs hover:bg-hover coarse:min-h-11"
              >
                <span className="min-w-0 flex-1 truncate font-medium">{binLabel(bin)}</span>
                <span className="flex-shrink-0 tabular-nums text-text-secondary">{bin.height_units}u</span>
                {!fits && <span className="flex-shrink-0 text-2xs text-warning">Too high</span>}
              </button>
            </li>
          ))}
          <li className="text-2xs text-text-secondary">Only bins of the same width and depth can stack.</li>
        </ul>
      )}
    </section>
  )
}
