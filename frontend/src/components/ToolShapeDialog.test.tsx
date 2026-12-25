// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Tool } from '@/types'
import { ToolShapeDialog } from './ToolShapeDialog'
import * as api from '@/lib/api'

vi.mock('@/lib/api')

const tool: Tool = {
  id: 't1', name: 'Pliers', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 20 }, { x: 0, y: 20 }],
  finger_holes: [], interior_rings: [], smoothed: false, smooth_level: 0.5, source_session_id: null, image_context: null,
  category: null, drawer: null, tags: [], project_ids: [], review_status: null, needs_cleanup: false, height_mm: null, created_at: null,
}
const shaped: Tool = { ...tool, height_mm: 20, shape: { source: 'model', height_mm: 20, profile: null } }
const view = {
  section: [{ at: 0, bottom: 0, top: 20 }, { at: 1, bottom: 5, top: 10 }],
  length_mm: 100, angle: 0, height_mm: 20, map: 'data:image/png;base64,', map_box: [0, 0, 100, 20] as [number, number, number, number],
}

function open(props: Partial<Parameters<typeof ToolShapeDialog>[0]> = {}) {
  const handlers = { onBeforeFit: vi.fn(async () => {}), onChange: vi.fn(), onClose: vi.fn() }
  render(<ToolShapeDialog tool={tool} {...handlers} {...props} />)
  return handlers
}

const pick = (label: string, file: File) => fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } })

describe('pocket floor shape', () => {
  beforeEach(() => {
    vi.mocked(api.getTool).mockResolvedValue(shaped)
    vi.mocked(api.getToolShape).mockResolvedValue(view)
    URL.createObjectURL = vi.fn(() => 'blob:photo')
    URL.revokeObjectURL = vi.fn()
  })
  afterEach(() => {
    cleanup()
    vi.resetAllMocks()
  })

  it('saves edits, fits a model and shows its warnings', async () => {
    vi.mocked(api.shapeToolFromModel).mockResolvedValue({ tool_id: 't1', height_mm: 20, up: 'z', match: 0.9, scale: 1, warnings: ['Check the size.'] })
    const { onBeforeFit, onChange } = open()
    const file = new File(['solid'], 'pliers.stl')
    pick('3D model of the tool', file)

    expect(await screen.findByText('Check the size.')).toBeTruthy()
    expect(onBeforeFit).toHaveBeenCalledBefore(vi.mocked(api.shapeToolFromModel))
    expect(api.shapeToolFromModel).toHaveBeenCalledWith('t1', file, { up: null, heightMm: null })
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(shaped))

    fireEvent.click(screen.getByText('Turn over'))
    await waitFor(() => expect(api.shapeToolFromModel).toHaveBeenLastCalledWith('t1', file, { up: '-z', heightMm: null }))
  })

  it('keeps a side profile unsaved until it is accepted, with the heights as edited', async () => {
    vi.mocked(api.readSidePhoto).mockResolvedValue({
      profile: { points: [{ at: 0, bottom: 0, top: 20 }, { at: 1, bottom: 5, top: 10 }], angle: 0 },
      height_mm: 20, image_width: 1000, image_height: 500, photo_transform: [8, 0, 0, -8, 100, 400], length_mm: 100, warnings: [],
    })
    open()
    pick("Photo of the tool's side", new File(['x'], 'side.jpg', { type: 'image/jpeg' }))

    const underside = await screen.findByLabelText('Underside 2 of 2')
    fireEvent.keyDown(underside, { key: 'ArrowDown', shiftKey: true })
    const thickness = screen.getByLabelText('Measured thickness of the tool in mm')
    fireEvent.change(thickness, { target: { value: '40' } })
    fireEvent.blur(thickness)
    fireEvent.click(screen.getByText('Swap ends'))
    expect(api.setSideProfile).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Use this profile'))
    await waitFor(() => expect(api.setSideProfile).toHaveBeenCalledWith('t1', {
      points: [{ at: 0, bottom: 8, top: 20 }, { at: 1, bottom: 0, top: 40 }], angle: 0,
    }))
    expect(await screen.findByLabelText('The tool from the side')).toBeTruthy()
  })

  it('starts from a thickness entered before', async () => {
    vi.mocked(api.shapeToolFromModel).mockResolvedValue({ tool_id: 't1', height_mm: 31, up: 'z', match: 0.9, scale: 1, warnings: [] })
    open({ tool: { ...tool, height_mm: 31 } })
    pick('3D model of the tool', new File(['solid'], 'pliers.stl'))
    await waitFor(() => expect(api.shapeToolFromModel).toHaveBeenCalledWith('t1', expect.anything(), { up: null, heightMm: 31 }))
  })

  it('goes back to flat floors', async () => {
    vi.mocked(api.getTool).mockResolvedValue(tool)
    const { onChange } = open({ tool: shaped })
    fireEvent.click(await screen.findByText('Use flat floors'))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(tool))
    expect(api.clearToolShape).toHaveBeenCalledWith('t1')
  })

  it('says why a model was refused', async () => {
    vi.mocked(api.shapeToolFromModel).mockRejectedValue(new Error('This file has no surfaces.'))
    const { onChange } = open()
    pick('3D model of the tool', new File(['x'], 'empty.stl'))
    expect(await screen.findByText('This file has no surfaces.')).toBeTruthy()
    expect(onChange).not.toHaveBeenCalled()
  })
})
