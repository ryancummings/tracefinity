'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Box, Camera, Loader2 } from 'lucide-react'
import { Alert } from '@/components/Alert'
import { Dialog } from '@/components/Dialog'
import { ModelUpSelect } from '@/components/ModelUpSelect'
import { ProfileEditor } from '@/components/ProfileEditor'
import { OptionalNumber } from '@/components/OptionalNumber'
import { MAX_HEIGHT_MM } from '@/components/ToolHeightPanel'
import { SidePicture, UndersidePicture } from '@/components/ToolShapePictures'
import { clearToolShape, getTool, getToolShape, readSidePhoto, setSideProfile, shapeToolFromModel } from '@/lib/api'
import { flipEnds, photoFrame, plainFrame, profileHeight, settled, stretchTo } from '@/lib/toolShape'
import type { ProfileFrame } from '@/lib/toolShape'
import { MODEL_FILES } from '@/lib/constants'
import type { ModelUp, ProfilePoint, Tool, ToolModelResult, ToolShapeView } from '@/types'

interface Draft {
  points: ProfilePoint[]
  frame: ProfileFrame
  // null = along the outline's long side
  angle: number | null
  photoUrl: string | null
  warnings: string[]
}

interface Props {
  tool: Tool
  // saves waiting edits, so a shape is fitted to the outline on screen
  onBeforeFit: () => Promise<void>
  // the stored height and shape changed
  onChange: (tool: Tool) => void
  onClose: () => void
}

export function ToolShapeDialog({ tool, onBeforeFit, onChange, onClose }: Props) {
  const [view, setView] = useState<ToolShapeView | null>(null)
  const [loading, setLoading] = useState(Boolean(tool.shape))
  const [working, setWorking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [model, setModel] = useState<{ file: File; result: ToolModelResult } | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  // a shape sets the thickness too, so only one entered before it was measured
  const [measured, setMeasured] = useState<number | null>(tool.shape ? null : tool.height_mm)
  const modelInput = useRef<HTMLInputElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  const photoUrl = draft?.photoUrl
  const hasShape = Boolean(tool.shape)

  useEffect(() => {
    if (!hasShape) return
    let gone = false
    // edits to the outline move the shape, so they have to be stored first
    onBeforeFit().then(() => getToolShape(tool.id))
      .then(v => { if (!gone) setView(v) }, () => { if (!gone) setError('Could not load the shape of this tool.') })
      .finally(() => { if (!gone) setLoading(false) })
    return () => { gone = true }
    // only when the dialog opens; later changes load through `refresh`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => () => { if (photoUrl) URL.revokeObjectURL(photoUrl) }, [photoUrl])

  const run = useCallback(async (what: string, work: () => Promise<void>) => {
    setWorking(what)
    setError(null)
    try {
      await work()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setWorking(null)
    }
  }, [])

  async function refresh() {
    const stored = await getTool(tool.id)
    setView(stored.shape ? await getToolShape(tool.id) : null)
    onChange(stored)
  }

  const fitModel = (file: File, up: ModelUp | null, heightMm: number | null) => run('Fitting the model to the outline', async () => {
    await onBeforeFit()
    const result = await shapeToolFromModel(tool.id, file, { up, heightMm })
    setModel({ file, result })
    await refresh()
  })

  const readPhoto = (file: File) => run('Finding the tool in the photo', async () => {
    await onBeforeFit()
    const photo = await readSidePhoto(tool.id, file, measured)
    setDraft({
      points: photo.profile.points,
      frame: photoFrame(photo),
      angle: photo.profile.angle ?? null,
      photoUrl: URL.createObjectURL(file),
      warnings: photo.warnings,
    })
  })

  const saveDraft = () => run('Saving the profile', async () => {
    if (!draft) return
    await setSideProfile(tool.id, { points: settled(draft.points), angle: draft.angle })
    setDraft(null)
    setModel(null)
    await refresh()
  })

  const removeShape = () => run('Removing the shape', async () => {
    await clearToolShape(tool.id)
    setModel(null)
    await refresh()
  })

  function changeMeasured(value: number | null) {
    setMeasured(value)
    if (value === null) return
    if (draft) setDraft({ ...draft, ...stretchTo(draft.points, draft.frame, value) })
    else if (model) void fitModel(model.file, model.result.up, value)
  }

  const picked = (use: (file: File) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // the same file can be picked again
    e.target.value = ''
    if (file) use(file)
  }

  const thickness = (
    <label className="flex flex-wrap items-center gap-2 text-xs">
      <span>Measured thickness <span className="text-text-secondary">(optional)</span></span>
      <OptionalNumber
        label="Measured thickness of the tool in mm"
        value={measured}
        placeholder={draft ? profileHeight(draft.points).toFixed(1) : view ? view.height_mm.toFixed(1) : ''}
        min={0.5}
        max={MAX_HEIGHT_MM}
        onCommit={changeMeasured}
      />
      mm
    </label>
  )
  const status = working && (
    <p role="status" className="mr-auto flex items-center gap-2 text-xs text-text-secondary">
      <Loader2 className="h-4 w-4 animate-spin" />{working}
    </p>
  )
  const notes = draft ? draft.warnings : model?.result.warnings ?? []

  return (
    <Dialog
      title={draft ? 'Check the side profile' : 'Pocket floor shape'}
      wide
      onClose={onClose}
      footer={draft ? (
        <>
          {status}
          <button onClick={() => { setDraft(null); setError(null) }} disabled={working !== null} className="btn-secondary h-10 px-4 text-sm">Cancel</button>
          <button onClick={saveDraft} disabled={working !== null} className="btn-primary h-10 px-4 text-sm">Use this profile</button>
        </>
      ) : (
        <>
          {status}
          {view && <button onClick={removeShape} disabled={working !== null} className="btn-secondary h-10 px-4 text-sm">Use flat floors</button>}
          <button onClick={onClose} className={`${view ? 'btn-primary' : 'btn-secondary'} h-10 px-4 text-sm`}>{view ? 'Done' : 'Close'}</button>
        </>
      )}
    >
      <div className="space-y-4">
        {error && <Alert variant="error">{error}</Alert>}
        {notes.map(note => <Alert key={note} variant="warning">{note}</Alert>)}

        {draft ? (
          <>
            <p className="text-sm text-text-secondary">
              {draft.photoUrl && 'First put the yellow marks at the two ends of the tool: its length sets the scale of the photo. '}
              The dashed line is the table. Drag the points until green follows the top of the tool and blue follows its underside.
            </p>
            <ProfileEditor
              points={draft.points}
              frame={draft.frame}
              photoUrl={draft.photoUrl}
              onChange={points => setDraft({ ...draft, points })}
              // a measured thickness still holds after the scale changes
              onEndsChange={draft.photoUrl
                ? (points, frame) => setDraft({ ...draft, ...(measured ? stretchTo(points, frame, measured) : { points, frame }) })
                : undefined}
            />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3">
              {thickness}
              {!draft.photoUrl ? null : (
                <button onClick={() => setDraft({ ...draft, ...flipEnds(draft.points, draft.frame) })} className="btn-secondary h-8 px-3 text-xs">Swap ends</button>
              )}
            </div>
            {draft.photoUrl && <EndsHint tool={tool} draft={draft} />}
          </>
        ) : (
          <>
            {loading ? (
              <p role="status" className="flex items-center gap-2 text-sm text-text-secondary"><Loader2 className="h-4 w-4 animate-spin" />Loading the shape</p>
            ) : view ? (
              <>
                <p className="text-sm text-text-secondary">
                  Pockets follow the underside of this tool, {view.height_mm.toFixed(1)} mm thick, {tool.shape?.source === 'side' ? 'from its side profile' : 'from a 3D model'}. The tool still lifts straight out.
                </p>
                <figure>
                  <figcaption className="mb-1 text-xs font-semibold">From the side</figcaption>
                  <SidePicture section={view.section} lengthMm={view.length_mm} heightMm={view.height_mm} />
                </figure>
                <figure>
                  <figcaption className="mb-1 text-xs font-semibold">Underside, from above</figcaption>
                  <UndersidePicture view={view} outline={tool.points} />
                  <p className="mt-1 text-2xs text-text-secondary">
                    Dark blue touches the pocket floor; yellow is higher up. The white line is the traced outline, and the coloured shape should fill it.
                  </p>
                </figure>
              </>
            ) : (
              <p className="text-sm text-text-secondary">
                Pockets for this tool have a flat floor. Give it a 3D model or a photo of its side, and the floor follows its underside, so thin parts are held up instead of hanging over a deep hole.
              </p>
            )}

            {model && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                <span className="min-w-0 truncate">{model.file.name}</span>
                <ModelUpSelect value={model.result.up} disabled={working !== null} onChange={up => void fitModel(model.file, up, measured)} />
              </div>
            )}
            {thickness}

            <div className="flex flex-wrap gap-2">
              <button onClick={() => modelInput.current?.click()} disabled={working !== null} className="btn-secondary h-10 px-4 text-sm">
                <Box className="h-4 w-4" />{view ? 'Use another 3D model' : 'Use a 3D model'}
              </button>
              <button onClick={() => photoInput.current?.click()} disabled={working !== null} className="btn-secondary h-10 px-4 text-sm">
                <Camera className="h-4 w-4" />Use a side photo
              </button>
              {view && tool.shape?.source === 'side' && (
                <button
                  onClick={() => setDraft({
                    points: view.section, frame: plainFrame(view.length_mm, view.height_mm), angle: view.angle, photoUrl: null, warnings: [],
                  })}
                  disabled={working !== null}
                  className="btn-secondary h-10 px-4 text-sm"
                >Adjust profile</button>
              )}
            </div>
            <p className="text-2xs text-text-secondary">
              Models: STL, OBJ, PLY, 3MF or GLB. For a side photo, stand the camera at table height, step back, zoom in, and show the whole tool from its long side.
            </p>
          </>
        )}
        <input ref={modelInput} type="file" accept={MODEL_FILES} aria-label="3D model of the tool" className="hidden" onChange={picked(file => void fitModel(file, null, measured))} />
        <input ref={photoInput} type="file" accept="image/*,.heic,.heif" aria-label="Photo of the tool's side" className="hidden" onChange={picked(file => void readPhoto(file))} />
      </div>
    </Dialog>
  )
}

/** Which end of the outline the left of the photo is, so a swap can be judged. */
function EndsHint({ tool, draft }: { tool: Tool; draft: Draft }) {
  const xs = tool.points.map(p => p.x)
  const ys = tool.points.map(p => p.y)
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  const [width, height] = [Math.max(...xs) - x, Math.max(...ys) - y]
  const angle = (draft.angle ?? 0) * Math.PI / 180
  const along = [Math.cos(angle), Math.sin(angle)]
  // the profile starts at the left of the photo unless it was read backwards
  const way = draft.frame.transform[0] > 0 ? -1 : 1
  const centre = { x: x + width / 2, y: y + height / 2 }
  const reach = Math.max(...tool.points.map(p => way * ((p.x - centre.x) * along[0] + (p.y - centre.y) * along[1])))
  const end = { x: centre.x + way * reach * along[0], y: centre.y + way * reach * along[1] }
  const size = Math.max(width, height)
  const margin = size * 0.08
  return (
    <figure className="flex items-center gap-3 text-2xs text-text-secondary">
      <svg viewBox={`${x - margin} ${y - margin} ${width + 2 * margin} ${height + 2 * margin}`} role="img" aria-label="The outline, with the end at the photo's left marked" className="h-24 w-40 flex-shrink-0 rounded-lg bg-foam">
        <polygon points={tool.points.map(p => `${p.x},${p.y}`).join(' ')} fill="var(--canvas-pocket)" />
        <circle cx={end.x} cy={end.y} r={size * 0.04} fill="var(--canvas-warning)" />
      </svg>
      <figcaption>The marked end of the outline should be the end at the left of the photo. If it is not, swap the ends.</figcaption>
    </figure>
  )
}
