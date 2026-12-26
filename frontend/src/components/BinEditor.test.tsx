// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import type { FingerSlot, PlacedTool } from '@/types'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BinEditor } from './BinEditor'
import { SNAP_GRID } from '@/lib/constants'

const baseProps = {
  placedTools: [],
  onPlacedToolsChange: () => {},
  textLabels: [],
  onTextLabelsChange: () => {},
  gridX: 2,
  gridY: 2,
  partialBins: false,
  partialBinsValues: [false, false],
  wallThickness: 1.6,
  defaultCutoutDepth: 10,
  maxCutoutDepth: 20,
}

describe('BinEditor snap to grid', () => {
  afterEach(cleanup)

  it('defaults to off', () => {
    render(<BinEditor {...baseProps} />)

    expect(screen.getByTitle(`Snap to ${SNAP_GRID}mm grid (off)`)).toBeTruthy()
  })

  it('can be toggled on', () => {
    render(<BinEditor {...baseProps} />)

    fireEvent.click(screen.getByTitle(`Snap to ${SNAP_GRID}mm grid (off)`))

    expect(screen.getByTitle(`Snap to ${SNAP_GRID}mm grid (on)`)).toBeTruthy()
  })
})

describe('bin cutouts', () => {
  afterEach(cleanup)

  it('opens visible tool settings when an outline is selected', () => {
    const tool = {
      id: 'placed', tool_id: 'source', name: 'Wrench', rotation: 0,
      points: [{ x: 15, y: 15 }, { x: 35, y: 15 }, { x: 35, y: 35 }, { x: 15, y: 35 }],
      finger_holes: [], interior_rings: [],
    }
    render(<BinEditor {...baseProps} placedTools={[tool]} />)
    const canvas = screen.getByTestId('bin-canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 742, height: 702 } as DOMRect)
    fireEvent.mouseDown(canvas.querySelector('path')!, { clientX: 210, clientY: 210 })
    fireEvent.mouseUp(window)
    fireEvent.click(canvas.querySelector('path')!, { clientX: 210, clientY: 210 })
    expect(screen.getByRole('complementary', { name: 'Tool settings' })).toBeTruthy()
    expect(screen.getByLabelText('Tool pocket depth (mm)').getAttribute('value')).toBe('10')
  })

  it('adds a suggested grip in one tap and moves it to the next spot', () => {
    const ruler: PlacedTool = {
      id: 'placed', tool_id: 'source', name: 'Rule', rotation: 0,
      points: [{ x: 30, y: 30 }, { x: 130, y: 30 }, { x: 130, y: 50 }, { x: 30, y: 50 }],
      finger_holes: [], interior_rings: [],
    }
    let latest: PlacedTool[] = []
    function Harness() {
      const [tools, setTools] = useState([ruler])
      return <BinEditor {...baseProps} gridX={4} toolThickness={new Map([['source', 2]])} placedTools={tools}
        onPlacedToolsChange={next => { latest = next; setTools(next) }} />
    }
    render(<Harness />)
    const canvas = screen.getByTestId('bin-canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 742, height: 702 } as DOMRect)
    const path = canvas.querySelector('path')!
    fireEvent.mouseDown(path, { clientX: 210, clientY: 210 })
    fireEvent.mouseUp(window)
    fireEvent.click(path, { clientX: 210, clientY: 210 })
    fireEvent.click(screen.getByRole('button', { name: 'Add a suggested grip' }))
    const [first] = latest[0].finger_holes
    expect(first).toMatchObject({ shape: 'lift', bin_override: true })
    // its settings open, with a way to the next spot
    fireEvent.click(screen.getByRole('button', { name: 'Try another spot' }))
    const [second, ...rest] = latest[0].finger_holes
    expect(rest).toEqual([])
    expect(second.id).toBe(first.id)
    expect({ x: second.x, y: second.y }).not.toEqual({ x: first.x, y: first.y })
  })

  it('offers a flat floor only for a tool with a shape', () => {
    const onPlacedToolsChange = vi.fn()
    const tool = {
      id: 'placed', tool_id: 'source', name: 'Wrench', rotation: 0,
      points: [{ x: 15, y: 15 }, { x: 35, y: 15 }, { x: 35, y: 35 }, { x: 15, y: 35 }],
      finger_holes: [], interior_rings: [],
    }
    const { rerender } = render(<BinEditor {...baseProps} placedTools={[tool]} onPlacedToolsChange={onPlacedToolsChange} />)
    const canvas = screen.getByTestId('bin-canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 742, height: 702 } as DOMRect)
    fireEvent.mouseDown(canvas.querySelector('path')!, { clientX: 210, clientY: 210 })
    fireEvent.mouseUp(window)
    fireEvent.click(canvas.querySelector('path')!, { clientX: 210, clientY: 210 })
    expect(screen.queryByRole('group', { name: 'Pocket floor' })).toBeNull()

    rerender(<BinEditor {...baseProps} placedTools={[tool]} onPlacedToolsChange={onPlacedToolsChange} shapedToolIds={new Set(['source'])} />)
    expect(screen.getByText('Follow tool').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByText('Flat'))
    expect(onPlacedToolsChange).toHaveBeenLastCalledWith([{ ...tool, shaped_floor: false }])
  })

  const square = (id: string, x: number) => ({
    id, tool_id: `source-${id}`, name: `Tool ${id}`, rotation: 0,
    points: [{ x, y: 15 }, { x: x + 20, y: 15 }, { x: x + 20, y: 35 }, { x, y: 35 }],
    finger_holes: [], interior_rings: [],
  })
  const renderPlacing = (tools: ReturnType<typeof square>[], shape?: string) => {
    localStorage.setItem('tracefinity-settings', JSON.stringify({ cutoutShape: shape, cutoutDefaults: { cylinder: { radius: 7 } } }))
    const onPlacedToolsChange = vi.fn()
    render(<BinEditor {...baseProps} placedTools={tools} onPlacedToolsChange={onPlacedToolsChange} />)
    const canvas = screen.getByTestId('bin-canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 742, height: 702 } as DOMRect)
    fireEvent.click(screen.getByText('Add cutout'))
    return { canvas, onPlacedToolsChange, tap: (x: number, y: number) => fireEvent.click(canvas, { clientX: 10 + x * 8, clientY: 10 + y * 8 }) }
  }

  it('asks which tool owns a plain cutout only when there are several', () => {
    const { canvas, onPlacedToolsChange, tap } = renderPlacing([square('a', 5), square('b', 35)], 'cylinder')
    expect(screen.getByText(/Tap the tool that should own/)).toBeTruthy()
    const outline = canvas.querySelectorAll('path')[1]
    fireEvent.click(outline, { clientX: 370, clientY: 210 })
    expect(screen.getByRole('status').textContent).toMatch(/Placing cylinder for Tool b/)
    expect(onPlacedToolsChange).not.toHaveBeenCalled()
    tap(30, 25)
    expect(onPlacedToolsChange.mock.calls[0][0][1].finger_holes).toEqual([
      expect.objectContaining({ radius: 7, shape: 'cylinder', x: 30, y: 25, bin_override: true }),
    ])
  })

  it('places a plain cutout straight away for the only tool', () => {
    const { onPlacedToolsChange, tap } = renderPlacing([square('a', 15)], 'cylinder')
    tap(45, 25)
    expect(onPlacedToolsChange.mock.calls[0][0][0].finger_holes).toEqual([expect.objectContaining({ x: 45, y: 25 })])
  })

  it.each([undefined, 'scoop'])('puts a grip on the edge of the nearest tool (saved shape %s)', shape => {
    const { onPlacedToolsChange, tap } = renderPlacing([square('a', 5), square('b', 35)], shape)
    tap(62, 25)
    const [a, b] = onPlacedToolsChange.mock.calls[0][0]
    expect(a.finger_holes).toEqual([])
    expect(b.finger_holes).toEqual([expect.objectContaining({ shape: 'pinch', x: 55, y: 25, width: 26, height: 18, bin_override: true })])
  })

  it('slides a grip along the edge and changes its kind and finger room', () => {
    const tool = { ...square('a', 15), finger_holes: [{ id: 'g', x: 35, y: 25, radius: 15, shape: 'pinch' as const, depth_override: 12 }] }
    let latest = [tool] as PlacedTool[]
    function Harness() {
      const [tools, setTools] = useState<PlacedTool[]>([tool])
      return <BinEditor {...baseProps} placedTools={tools} onPlacedToolsChange={next => { latest = next; setTools(next) }} />
    }
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => { run(0); return 0 })
    render(<Harness />)
    vi.spyOn(screen.getByTestId('bin-canvas'), 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 742, height: 702 } as DOMRect)
    fireEvent.mouseDown(screen.getByTestId('grip'), { clientX: 10 + 35 * 8, clientY: 10 + 25 * 8 })
    fireEvent.mouseMove(window, { clientX: 10 + 27 * 8, clientY: 10 + 45 * 8 })
    fireEvent.mouseUp(window)
    expect(latest[0].finger_holes[0]).toMatchObject({ x: 27, y: 35, bin_override: true })
    expect(screen.queryByLabelText('Resize cutout')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Gloves' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lift an end' }))
    expect(latest[0].finger_holes[0]).toMatchObject({ shape: 'lift', width: 34, height: 24, depth_override: null })
    vi.unstubAllGlobals()
  })

  it('places a cutout without crypto.randomUUID, as over plain HTTP', () => {
    vi.stubGlobal('crypto', {})
    const { onPlacedToolsChange, tap } = renderPlacing([square('a', 15)])
    tap(45, 25)
    expect(onPlacedToolsChange.mock.calls[0][0][0].finger_holes).toEqual([expect.objectContaining({ id: expect.stringMatching(/^bin-fh-/) })])
    vi.unstubAllGlobals()
  })

  it('edits the selected cutout diameter and keeps ownership visible', () => {
    const tool = {
      id: 'placed', tool_id: 'source', name: 'Wrench', rotation: 0,
      points: [{ x: 15, y: 15 }, { x: 35, y: 15 }, { x: 35, y: 35 }, { x: 15, y: 35 }],
      finger_holes: [{ id: 'hole', x: 40, y: 25, radius: 5, shape: 'scoop' as const }], interior_rings: [],
    }
    const updated = vi.fn()
    function Harness() {
      const [tools, setTools] = useState([tool])
      return <BinEditor {...baseProps} placedTools={tools} onPlacedToolsChange={next => { updated(next); setTools(next as typeof tools) }} />
    }
    render(<Harness />)
    const canvas = screen.getByTestId('bin-canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 742, height: 702 } as DOMRect)
    const cutout = canvas.querySelector('circle')!
    fireEvent.mouseDown(cutout, { clientX: 330, clientY: 210 })
    fireEvent.mouseUp(cutout)
    fireEvent.click(cutout, { clientX: 330, clientY: 210 })
    expect(screen.getByText('Cutout for Wrench')).toBeTruthy()
    const diameter = screen.getByLabelText('Diameter (mm)')
    fireEvent.change(diameter, { target: { value: '18' } })
    fireEvent.blur(diameter)
    expect(updated).toHaveBeenCalledWith([expect.objectContaining({ finger_holes: [expect.objectContaining({ radius: 9, bin_override: true })] })])
  })
})

describe('two depths in one pocket', () => {
  afterEach(cleanup)

  it('adds a divider, drags it and removes it again', async () => {
    const updated = vi.fn()
    function Harness() {
      const [tools, setTools] = useState<PlacedTool[]>([{
        id: 'placed', tool_id: 'source', name: 'Hammer', rotation: 0,
        points: [{ x: 10, y: 30 }, { x: 70, y: 30 }, { x: 70, y: 50 }, { x: 10, y: 50 }],
        finger_holes: [], interior_rings: [],
      }])
      return <BinEditor {...baseProps} placedTools={tools} onPlacedToolsChange={next => { updated(next); setTools(next) }} />
    }
    render(<Harness />)
    const canvas = screen.getByTestId('bin-canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 742, height: 702 } as DOMRect)
    fireEvent.mouseDown(canvas.querySelector('path')!, { clientX: 330, clientY: 330 })
    fireEvent.mouseUp(window)
    expect(screen.queryByTestId('second-depth')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Add a second depth' }))
    expect(updated.mock.lastCall![0][0].depth_split).toEqual({ angle: 0, position: 0.5, depth: 5 })
    expect(screen.getByTestId('second-depth')).toBeTruthy()

    fireEvent.mouseDown(screen.getByLabelText('Move depth divider'), { clientX: 330, clientY: 330 })
    // 8 px per mm after a 10 px margin: x = 25 mm is a quarter of the way along
    fireEvent.mouseMove(window, { clientX: 210, clientY: 330 })
    await waitFor(() => expect(updated.mock.lastCall![0][0].depth_split.position).toBeCloseTo(0.25))
    fireEvent.mouseUp(window)

    fireEvent.click(screen.getByRole('button', { name: 'Use one depth' }))
    expect(updated.mock.lastCall![0][0].depth_split).toBeNull()
    expect(screen.queryByTestId('second-depth')).toBeNull()
  })
})

describe('finger slot', () => {
  afterEach(cleanup)

  const bar = (id: string, x: number, y: number): PlacedTool => ({
    id, tool_id: id, name: id, rotation: 0, interior_rings: [], finger_holes: [],
    points: [{ x, y }, { x: x + 100, y }, { x: x + 100, y: y + 15 }, { x, y: y + 15 }],
  })

  function Harness({ tools, gripSpace, initial = [] }: { initial?: FingerSlot[]; tools: PlacedTool[]; gripSpace?: { minX: number; minY: number; maxX: number; maxY: number } }) {
    const [placed, setPlaced] = useState(tools)
    const [slots, setSlots] = useState<FingerSlot[]>(initial)
    return (
      <>
        <BinEditor {...baseProps} placedTools={placed} onPlacedToolsChange={setPlaced} fingerSlots={slots} onFingerSlotsChange={setSlots} gripSpace={gripSpace} />
        <output data-testid="tops">{placed.map(t => Math.min(...t.points.map(p => p.y))).join(',')}</output>
      </>
    )
  }

  it('serves tools side by side, spaces them out and can be removed', () => {
    render(<Harness tools={[bar('Small', 10, 10), bar('Large', 10, 30)]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Finger slot' }))
    expect(screen.getByText('Finger slot for 2 tools')).toBeTruthy()
    expect(screen.getByText('Fingers fit beside every tool.')).toBeTruthy()
    expect(screen.getByTestId('tops').textContent).toBe('10,40')
    fireEvent.click(screen.getByRole('button', { name: 'Remove slot' }))
    expect(screen.queryByTestId('finger-slot')).toBeNull()
  })

  it('offers to line up tools that lie end to end', () => {
    render(<Harness tools={[bar('Small', 10, 10), bar('Large', 120, 10)]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Finger slot' }))
    expect(screen.queryByTestId('finger-slot')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Line the tools up' }))
    expect(screen.getByTestId('finger-slot')).toBeTruthy()
    expect(screen.getByText('Finger slot for 2 tools')).toBeTruthy()
  })

  it('does not bring back a slot its tools were moved off', () => {
    // lining up puts the tools where this one would meet them again
    const old: FingerSlot = { id: 'old', tool_ids: ['Small', 'Large'], axis: 'y', at: 0 }
    render(<Harness initial={[old]} tools={[bar('Small', 20, 10), bar('Large', 130, 10)]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Finger slot' }))
    fireEvent.click(screen.getByRole('button', { name: 'Line the tools up' }))
    expect(screen.getAllByTestId('finger-slot')).toHaveLength(1)
    expect(screen.getByText('Finger slot for 2 tools')).toBeTruthy()
  })

  it('says so when a fixed-size bin has no room to space them out', () => {
    render(<Harness tools={[bar('Small', 5, 20), bar('Large', 5, 40)]} gripSpace={{ minX: 3, minY: 3, maxX: 123, maxY: 81 }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Finger slot' }))
    expect(screen.getByRole('complementary').textContent).toContain('No room for a finger between Small and Large.')
    expect(screen.getByText(/The bin is too small to space them out/)).toBeTruthy()
    expect(screen.getByTestId('tops').textContent).toBe('20,40')
  })
})
