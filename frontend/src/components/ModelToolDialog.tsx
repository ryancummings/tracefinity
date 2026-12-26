'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Alert } from '@/components/Alert'
import { Dialog } from '@/components/Dialog'
import { ModelUpSelect } from '@/components/ModelUpSelect'
import { SidePicture, UndersidePicture } from '@/components/ToolShapePictures'
import { createToolFromModel, deleteTool, getTool, getToolShape } from '@/lib/api'
import type { ModelUnit, ModelUp, Tool, ToolModelResult, ToolShapeView } from '@/types'

const UNITS: ModelUnit[] = ['mm', 'cm', 'in', 'm']

interface Props {
  file: File
  // the library gained or lost tools
  onLibraryChange: () => void
  onOpen: (toolId: string) => void
  onClose: () => void
}

/** Makes a library tool from a 3D model, its silhouette as the outline. */
export function ModelToolDialog({ file, onLibraryChange, onOpen, onClose }: Props) {
  const [unit, setUnit] = useState<ModelUnit>('mm')
  const [made, setMade] = useState<{ result: ToolModelResult; tool: Tool; view: ToolShapeView } | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function make(nextUnit: ModelUnit, up: ModelUp | null) {
    setWorking(true)
    setError(null)
    try {
      const result = await createToolFromModel(file, { unit: nextUnit, up, heightMm: null })
      const [tool, view] = await Promise.all([getTool(result.tool_id), getToolShape(result.tool_id)])
      // another side or unit gives another outline, so the last try goes
      if (made) await deleteTool(made.tool.id).catch(() => {})
      setMade({ result, tool, view })
      setUnit(nextUnit)
      onLibraryChange()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read this model')
    } finally {
      setWorking(false)
    }
  }

  const xs = made?.tool.points.map(p => p.x) ?? []
  const ys = made?.tool.points.map(p => p.y) ?? []
  const spans = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].map(v => v.toFixed(0))

  return (
    <Dialog
      title="Tool from a 3D model"
      wide={made !== null}
      onClose={onClose}
      footer={
        <>
          {working && <p role="status" className="mr-auto flex items-center gap-2 text-xs text-text-secondary"><Loader2 className="h-4 w-4 animate-spin" />Reading the model</p>}
          {made ? (
            <>
              <button onClick={onClose} className="btn-secondary h-10 px-4 text-sm">Done</button>
              <button onClick={() => onOpen(made.tool.id)} disabled={working} className="btn-primary h-10 px-4 text-sm">Open tool</button>
            </>
          ) : (
            <>
              <button onClick={onClose} className="btn-secondary h-10 px-4 text-sm">Cancel</button>
              <button onClick={() => void make(unit, null)} disabled={working} className="btn-primary h-10 px-4 text-sm">Create tool</button>
            </>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert variant="error">{error}</Alert>}
        {made?.result.warnings.map(note => <Alert key={note} variant="warning">{note}</Alert>)}
        {made ? (
          <p className="text-sm">
            <span className="font-semibold">{made.tool.name}</span> is in your library: {spans[0]} × {spans[1]} mm, {made.view.height_mm.toFixed(1)} mm thick. Check these against the real tool.
          </p>
        ) : (
          <p className="text-sm text-text-secondary">
            {file.name} is used at its own size, without a photo. The outline is its silhouette from above, and pockets follow its underside.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-xs">
          <div role="group" aria-label="Unit of the model" className="flex items-center gap-1.5">
            Drawn in
            {UNITS.map(u => (
              <button key={u} aria-pressed={unit === u} disabled={working} onClick={() => made ? void make(u, made.result.up) : setUnit(u)} className="chip">{u}</button>
            ))}
          </div>
          {made && <ModelUpSelect value={made.result.up} disabled={working} onChange={up => void make(unit, up)} />}
        </div>
        {made && (
          <div className="grid gap-4 sm:grid-cols-2">
            <SidePicture section={made.view.section} lengthMm={made.view.length_mm} heightMm={made.view.height_mm} />
            <UndersidePicture view={made.view} outline={made.tool.points} />
          </div>
        )}
      </div>
    </Dialog>
  )
}
