'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { Polygon } from '@/types'
import { spreadLabels } from '@/lib/labelLayout'
import { labelAnchor } from '@/lib/outlineEdit'

// close enough to the drawn chip to tell which ones would touch
const CHAR_WIDTH = 7
const CHIP_PADDING = 16
const CHIP_MAX_WIDTH = 160
const CHIP_CANVAS_SHARE = 0.4
const CHIP_HEIGHT = 22

interface Props {
  polygons: Polygon[]
  viewBox: { x: number; y: number; w: number; h: number }
  onLabelChange: (id: string, label: string) => void
  included?: (id: string) => boolean
  hovered?: string | null
  onHoveredChange?: (id: string | null) => void
  // chips stay visible but let drawing gestures pass through
  interactive: boolean
}

/** Tool names drawn over each outline; click one to rename it in place. */
export function OutlineLabels({ polygons, viewBox, onLabelChange, included, hovered, onHoveredChange, interactive }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const anchors = useMemo(
    () => new Map(polygons.map(p => [p.id, labelAnchor(p.points, p.interior_rings)])),
    [polygons],
  )
  const containerRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const nameOf = (poly: Polygon) => poly.label.trim() || `tool ${polygons.indexOf(poly) + 1}`
  const chipWidth = Math.min(CHIP_MAX_WIDTH, size.width * CHIP_CANVAS_SHARE) || CHIP_MAX_WIDTH
  const shifts = useMemo(() => {
    const visible = polygons.filter(poly => anchors.get(poly.id))
    const boxes = visible.map(poly => {
      const anchor = anchors.get(poly.id)!
      return {
        x: ((anchor.x - viewBox.x) / viewBox.w) * size.width,
        y: ((anchor.y - viewBox.y) / viewBox.h) * size.height,
        width: Math.min(chipWidth, poly.label.length * CHAR_WIDTH + CHIP_PADDING),
        height: CHIP_HEIGHT,
      }
    })
    const spread = spreadLabels(boxes, size.width, size.height)
    return new Map(visible.map((poly, i) => [poly.id, { x: spread[i].x - boxes[i].x, y: spread[i].y - boxes[i].y }]))
  }, [polygons, anchors, viewBox.x, viewBox.y, viewBox.w, viewBox.h, size, chipWidth])

  return (
    <div ref={containerRef} className="absolute inset-0 pointer-events-none overflow-hidden">
      {polygons.map(poly => {
        const anchor = anchors.get(poly.id)
        if (!anchor) return null
        const left = ((anchor.x - viewBox.x) / viewBox.w) * 100
        const top = ((anchor.y - viewBox.y) / viewBox.h) * 100
        const shift = shifts.get(poly.id) ?? { x: 0, y: 0 }
        const name = nameOf(poly)
        const active = included?.(poly.id) || hovered === poly.id
        const editing = editingId === poly.id
        return (
          <div
            key={poly.id}
            className={`absolute hover:z-10 -translate-x-1/2 -translate-y-1/2 ${interactive || editing ? 'pointer-events-auto' : ''}`}
            style={{ left: `calc(${left}% + ${shift.x}px)`, top: `calc(${top}% + ${shift.y}px)` }}
            onClick={e => e.stopPropagation()}
            onMouseDown={e => e.stopPropagation()}
            onMouseEnter={() => onHoveredChange?.(poly.id)}
            onMouseLeave={() => onHoveredChange?.(null)}
          >
            {editing ? (
              <input
                type="text"
                defaultValue={poly.label}
                aria-label={`Rename ${name}`}
                autoFocus
                onFocus={e => e.currentTarget.select()}
                onBlur={e => {
                  onLabelChange(poly.id, e.currentTarget.value)
                  setEditingId(null)
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key === 'Escape') {
                    e.currentTarget.value = poly.label
                    e.currentTarget.blur()
                  }
                }}
                size={Math.max(6, name.length + 1)}
                className="px-2 py-0.5 rounded-md text-xs font-medium bg-surface text-text-primary border border-accent shadow-pop outline-none"
              />
            ) : (
              <button
                type="button"
                title="Click to rename"
                aria-label={`Rename ${name}`}
                onClick={() => setEditingId(poly.id)}
                style={{ maxWidth: chipWidth }}
                className={`truncate px-2 py-0.5 rounded-md text-xs font-medium transition-colors cursor-text ${
                  active
                    ? 'bg-accent text-on-accent'
                    : 'bg-photo-chip text-photo-chip-text hover:bg-photo-chip-hover'
                }`}
              >
                {name}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
