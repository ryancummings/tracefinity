// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useMemo, useState } from 'react'
import { ToolEditor } from './ToolEditor'
import { DISPLAY_SCALE } from '@/lib/constants'
import { cutPathData, polygonPathData } from '@/lib/svg'
import type { AffineMatrix, FingerHole, Point } from '@/types'

const points = [
  { x: 0, y: 0 },
  { x: 20, y: 0 },
  { x: 20, y: 20 },
  { x: 0, y: 20 },
]

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockReturnValue({ matches: false }),
  })
})

describe('ToolEditor detail after outline edits', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks() })

  const original = [
    { x: -40, y: -15 }, { x: 32, y: -15 }, { x: 40, y: 0 },
    { x: 32, y: 15 }, { x: -40, y: 15 },
  ]

  function setup() {
    let current = original
    function Editor() {
      const [outline, setOutline] = useState(original)
      return <ToolEditor points={outline} fingerHoles={[]} smoothed={false} smoothLevel={.5}
        onPointsChange={next => { current = next; setOutline(next) }}
        onFingerHolesChange={() => {}} onSmoothingChange={() => {}} />
    }
    const result = render(<Editor />)
    fireEvent.click(screen.getByRole('button', { name: /^Smoothing:/ }))
    const slider = result.container.querySelector('input[type="range"][step="0.01"]')!
    return {
      ...result,
      outline: () => current,
      detail(level: number) {
        fireEvent.change(slider, { target: { value: level } })
        fireEvent.pointerUp(slider)
      },
      shorten() {
        vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
          x: 0, y: 0, left: 0, top: 0, right: 960, bottom: 560,
          width: 960, height: 560, toJSON: () => ({}),
        })
        const vertex = result.container.querySelectorAll('circle.cursor-move')[2]
        fireEvent.mouseDown(vertex, { clientX: 800, clientY: 280 })
        fireEvent.mouseMove(window, { clientX: 736, clientY: 280 })
        fireEvent.mouseUp(window)
      },
    }
  }

  const width = (outline: Point[]) => Math.max(...outline.map(p => p.x)) - Math.min(...outline.map(p => p.x))

  it('keeps a manually shortened outline when changing detail and restoring full detail', () => {
    const editor = setup()
    editor.shorten()
    expect(width(editor.outline())).toBe(72)
    editor.detail(.5)
    expect(width(editor.outline())).toBe(72)
    expect(editor.outline()).toHaveLength(4)
    editor.detail(1)
    expect(width(editor.outline())).toBe(72)
    expect(editor.outline()).toHaveLength(5)
  })

  it.each(['Rotate 90 clockwise', 'Flip horizontally'])('keeps %s when changing detail', action => {
    const editor = setup()
    fireEvent.click(screen.getByRole('button', { name: action }))
    const transformed = editor.outline()
    editor.detail(.5)
    editor.detail(1)
    expect(editor.outline()).toEqual(transformed)
  })

  it('rotates the full-detail base around the same centre as the simplified outline', () => {
    const editor = setup()
    editor.shorten()
    const corrected = editor.outline()
    editor.detail(.5)
    expect(editor.outline()).toHaveLength(4)
    const centre = editor.outline().reduce((sum, p) => ({ x: sum.x + p.x / 4, y: sum.y + p.y / 4 }), { x: 0, y: 0 })
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 90 clockwise' }))
    editor.detail(1)
    expect(editor.outline()).toHaveLength(5)
    editor.outline().forEach((point, index) => {
      expect(point.x).toBeCloseTo(centre.x - (corrected[index].y - centre.y))
      expect(point.y).toBeCloseTo(centre.y + (corrected[index].x - centre.x))
    })
  })

  it('restores the detail base together with the outline through undo and redo', () => {
    const editor = setup()
    editor.shorten()
    const corrected = editor.outline()
    editor.detail(.5)
    fireEvent.click(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }))
    expect(editor.outline()).toEqual(corrected)
    fireEvent.click(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }))
    expect(editor.outline()).toEqual(original)
    fireEvent.click(screen.getByRole('button', { name: 'Redo (Ctrl+Shift+Z)' }))
    expect(editor.outline()).toEqual(corrected)
    editor.detail(.5)
    expect(width(editor.outline())).toBe(72)
    fireEvent.click(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }))
    expect(editor.outline()).toEqual(corrected)
  })
})

function renderEditor(props: Partial<React.ComponentProps<typeof ToolEditor>> = {}) {
  const onSmoothingChange = vi.fn()
  const onPointsChange = vi.fn()
  const result = render(
    <ToolEditor
      points={points}
      fingerHoles={[]}
      smoothed
      smoothLevel={0.5}
      onPointsChange={onPointsChange}
      onFingerHolesChange={() => {}}
      onSmoothingChange={onSmoothingChange}
      {...props}
    />
  )
  const line = () => result.container.querySelector('path[fill-rule="evenodd"]')!.getAttribute('d')
  return { ...result, onSmoothingChange, onPointsChange, line }
}

const openSmoothing = () => fireEvent.click(screen.getByRole('button', { name: /^Smoothing:/ }))

describe('ToolEditor smoothing', () => {
  afterEach(() => { cleanup(); localStorage.clear() })

  it('draws the smoothed outline that is cut, with every point still there to edit', () => {
    const { container, line } = renderEditor()

    expect(line()).toBe(cutPathData(points, [], true, 0.5, DISPLAY_SCALE))
    expect(line()).not.toBe(polygonPathData(points, [], DISPLAY_SCALE))
    expect(container.querySelectorAll('circle.cursor-move')).toHaveLength(points.length)
    for (const name of ['Add point', 'Erase']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false)
    }
  })

  it('shows the trace beside the cut line only while they differ', () => {
    renderEditor()
    expect(screen.getByTestId('trace-line').getAttribute('d')).toBe(polygonPathData(points, [], DISPLAY_SCALE))
    cleanup()

    const { line } = renderEditor({ smoothed: false })
    expect(screen.queryByTestId('trace-line')).toBeNull()
    expect(line()).toBe(polygonPathData(points, [], DISPLAY_SCALE))
  })

  it('names the current smoothing on its button and changes it in the panel', () => {
    const { onSmoothingChange } = renderEditor()
    expect(screen.getByRole('button', { name: 'Smoothing: Medium' })).toBeTruthy()
    openSmoothing()
    expect(screen.getByRole('button', { name: 'Medium' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'Strong' }))
    expect(onSmoothingChange).toHaveBeenLastCalledWith({ smoothed: true, level: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Off' }))
    expect(onSmoothingChange).toHaveBeenLastCalledWith({ smoothed: false, level: 0.5 })
  })

  it('opens the panel even when the cutout settings were left collapsed', () => {
    localStorage.setItem('tracefinity.binInspector.collapsed', '1')
    renderEditor()
    openSmoothing()
    expect(screen.getByRole('group', { name: 'Smoothing' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('group', { name: 'Smoothing' })).toBeNull()
  })

  it('says how far leaving points out moved the outline', () => {
    function Editor() {
      const [outline, setOutline] = useState<Point[]>([
        { x: 0, y: 0 }, { x: 40, y: -0.8 }, { x: 80, y: 0 }, { x: 80, y: 30 }, { x: 0, y: 30 },
      ])
      return <ToolEditor points={outline} fingerHoles={[]} smoothed smoothLevel={0.5}
        onPointsChange={setOutline} onFingerHolesChange={() => {}} onSmoothingChange={() => {}} />
    }
    render(<Editor />)
    openSmoothing()
    expect(screen.getByText('All 5')).toBeTruthy()

    const slider = screen.getByRole('slider', { name: 'Points to drag' })
    fireEvent.change(slider, { target: { value: 0.5 } })
    fireEvent.pointerUp(slider)

    expect(screen.getByText('4 of 5')).toBeTruthy()
    expect(screen.getByText(/moved the outline by up to 0\.\d mm/)).toBeTruthy()
  })

  it('tidies up a wobbly outline in one step that undo takes back', () => {
    // 80 x 30 mm with a wobble of 0.2 mm along every side
    const side = (n: number, at: (t: number, off: number) => Point) =>
      Array.from({ length: n }, (_, i) => at(i / n, i ? (i % 2 ? 0.2 : -0.2) : 0))
    const wobbly = [
      ...side(12, (t, o) => ({ x: 80 * t, y: o })), ...side(8, (t, o) => ({ x: 80 + o, y: 30 * t })),
      ...side(12, (t, o) => ({ x: 80 - 80 * t, y: 30 + o })), ...side(8, (t, o) => ({ x: o, y: 30 - 30 * t })),
    ]
    let current = wobbly
    let changes = 0
    function Editor() {
      const [outline, setOutline] = useState(wobbly)
      return <ToolEditor points={outline} fingerHoles={[]} smoothed smoothLevel={0.5}
        onPointsChange={next => { current = next; changes++; setOutline(next) }} onFingerHolesChange={() => {}} onSmoothingChange={() => {}} />
    }
    render(<Editor />)
    openSmoothing()
    fireEvent.click(screen.getByRole('button', { name: 'Tidy up points' }))

    expect(current).toHaveLength(4)
    expect(screen.getByText('4 of 40')).toBeTruthy()
    // a second press has nothing to change, so it is not a step to undo
    fireEvent.click(screen.getByRole('button', { name: 'Tidy up points' }))
    expect(changes).toBe(1)
    fireEvent.click(screen.getByTitle('Undo (Ctrl+Z)'))
    expect(current).toEqual(wobbly)
    expect(screen.getByText('All 40')).toBeTruthy()
  })

  it('leaves the points slider where it is when there is nothing to tidy', () => {
    const { onPointsChange } = renderEditor()
    openSmoothing()
    fireEvent.click(screen.getByRole('button', { name: 'Tidy up points' }))

    expect(onPointsChange).not.toHaveBeenCalled()
    expect((screen.getByRole('slider', { name: 'Points to drag' }) as HTMLInputElement).value).toBe('1')
  })

  it('adds no undo step when the points slider is only focused or tapped', () => {
    const { onPointsChange } = renderEditor()
    openSmoothing()
    const slider = screen.getByRole('slider', { name: 'Points to drag' })
    fireEvent.keyUp(slider, { key: 'Tab' })
    fireEvent.pointerUp(slider)

    expect(onPointsChange).not.toHaveBeenCalled()
    expect((screen.getByTitle('Undo (Ctrl+Z)') as HTMLButtonElement).disabled).toBe(true)
  })

  it('uses Delete to remove a selected finger hole', () => {
    const onFingerHolesChange = vi.fn()
    const { container } = render(
      <ToolEditor
        points={points}
        fingerHoles={[{ id: 'hole', x: 10, y: 10, radius: 2 }]}
        smoothed={false} smoothLevel={0.5}
        onPointsChange={vi.fn()} onFingerHolesChange={onFingerHolesChange}
        onSmoothingChange={vi.fn()}
      />
    )
    const hole = container.querySelector('circle.cursor-move[cx="80"][cy="80"][r="16"]')
    expect(hole).not.toBeNull()
    fireEvent.mouseDown(hole!)
    fireEvent.mouseUp(window)
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy()

    fireEvent.keyDown(window, { key: 'Delete' })
    expect(onFingerHolesChange).toHaveBeenCalledWith([])
  })
})

describe('ToolEditor finger grips', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks() })

  // a bar 80 x 20 mm; the view spans -20..100 by -20..40mm at 8 svg units per mm
  const bar = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 20 }, { x: 0, y: 20 }]

  function setup() {
    const latest: { holes: FingerHole[] } = { holes: [] }
    function Editor() {
      const [outline, setOutline] = useState(bar)
      const [holes, setHoles] = useState<FingerHole[]>([])
      return <ToolEditor points={outline} fingerHoles={holes} smoothed={false} smoothLevel={.5}
        onPointsChange={setOutline} onFingerHolesChange={next => { latest.holes = next; setHoles(next) }}
        onSmoothingChange={() => {}} />
    }
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 960, height: 480 } as DOMRect)
    const { container } = render(<Editor />)
    return {
      latest,
      hover(label: string, x: number, y: number) {
        fireEvent.click(screen.getByRole('button', { name: 'Grip or cutout' }))
        fireEvent.click(screen.getByText(label, { selector: '[role=group] button > span' }))
        fireEvent.mouseMove(container.querySelector('svg.cursor-crosshair')!, { clientX: 160 + 8 * x, clientY: 160 + 8 * y })
      },
      place(label: string, x: number, y: number) {
        fireEvent.click(screen.getByRole('button', { name: 'Grip or cutout' }))
        fireEvent.click(screen.getByText(label, { selector: '[role=group] button > span' }))
        fireEvent.click(container.querySelector('svg.cursor-crosshair')!, { clientX: 160 + 8 * x, clientY: 160 + 8 * y })
      },
    }
  }

  it('puts a grip on the edge and opens its settings, which can be undone', () => {
    const { latest, place } = setup()
    place('Pinch', 30, 33)
    expect(latest.holes).toEqual([expect.objectContaining({ shape: 'pinch', x: 30, y: 20, width: 26, height: 18 })])
    expect(screen.getByText('A finger fits.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Gloves' }))
    expect(latest.holes[0]).toMatchObject({ width: 34, height: 24 })
    fireEvent.click(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }))
    expect(latest.holes[0]).toMatchObject({ width: 26, height: 18 })
  })

  it('previews a grip without catching clicks or panning', () => {
    const { latest, hover } = setup()
    hover('Pinch', 30, 33)
    const preview = screen.getByTestId('grip')
    expect(preview.closest('g.pointer-events-none')).toBeTruthy()
    fireEvent.mouseDown(preview, { button: 1 })
    fireEvent.mouseUp(window)
    expect(latest.holes).toEqual([])
  })

  it('mirrors a grip to the other end, but not a pinch onto its own far side', () => {
    const { latest, place } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Mirror' }))
    place('Pinch', 20, -3)
    expect(latest.holes.map(h => [h.x, h.y])).toEqual([[20, 0], [60, 0]])

    fireEvent.click(screen.getByTitle('Horizontal axis (mirror top/bottom)'))
    const before = latest.holes.length
    place('Pinch', 40, -3)
    expect(latest.holes).toHaveLength(before + 1)
  })

  it('suggests a grip, tries another spot, and keeps mirrored grips in step', () => {
    const { latest } = setup()
    const suggest = () => {
      fireEvent.click(screen.getByRole('button', { name: /Grip or cutout/ }))
      fireEvent.click(screen.getByRole('button', { name: 'Suggest a grip' }))
    }
    suggest()
    expect(latest.holes).toHaveLength(1)
    const [first] = latest.holes
    fireEvent.click(screen.getByRole('button', { name: 'Try another spot' }))
    expect(latest.holes).toHaveLength(1)
    expect(latest.holes[0].id).toBe(first.id)
    expect([latest.holes[0].x, latest.holes[0].y]).not.toEqual([first.x, first.y])

    fireEvent.click(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }))
    expect(latest.holes).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Mirror' }))
    suggest()
    // every grip off the line has its twin, wherever the suggestions go
    for (let i = 0; i < 4; i++) {
      const xs = latest.holes.map(h => h.x)
      expect(xs.length).toBeLessThanOrEqual(2)
      expect(xs.reduce((sum, x) => sum + x - 40, 0)).toBeCloseTo(0)
      fireEvent.click(screen.getByRole('button', { name: 'Try another spot' }))
    }
  })

  it('edits the size and depth of a plain cutout', () => {
    const { latest, place } = setup()
    place('Round, flat floor', 30, 30)
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.mouseDown(document.querySelector('circle.cursor-move[r="80"]')!)
    fireEvent.mouseUp(window)
    const depth = screen.getByLabelText('Depth (mm)')
    fireEvent.change(depth, { target: { value: '12' } })
    fireEvent.blur(depth)
    expect(latest.holes[0].depth_override).toBe(12)
  })
})

describe('ToolEditor point eraser', () => {
  afterEach(cleanup)

  // a wobbly top edge: the brush along it should leave only the corners
  const wobbly = [
    { x: 0, y: 0 }, { x: 5, y: 0.5 }, { x: 10, y: 0 }, { x: 15, y: 0.5 }, { x: 20, y: 0 },
    { x: 20, y: 20 }, { x: 0, y: 20 },
  ]

  // the view spans -20..40mm at 8 svg units per mm; a 480px canvas maps one
  // pixel to one svg unit, so client = 160 + 8 * mm and the 16px default
  // brush is 2mm
  const at = (x: number, y: number) => ({ clientX: 160 + 8 * x, clientY: 160 + 8 * y, button: 0, isPrimary: true })

  function renderEraser(overrides: Partial<React.ComponentProps<typeof ToolEditor>> = {}) {
    const onPointsChange = vi.fn()
    const onInteriorRingsChange = vi.fn()
    const result = render(
      <ToolEditor
        points={wobbly}
        fingerHoles={[]}
        smoothed={false} smoothLevel={0.5}
        onPointsChange={onPointsChange} onFingerHolesChange={vi.fn()}
        onSmoothingChange={vi.fn()}
        onInteriorRingsChange={onInteriorRingsChange}
        {...overrides}
      />
    )
    const canvas = result.container.querySelector('svg[preserveAspectRatio="xMidYMid meet"]') as SVGSVGElement
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 480, height: 480 } as DOMRect)
    return { ...result, canvas, onPointsChange, onInteriorRingsChange }
  }

  it('erases the points under one drag and records it as a single change', () => {
    const { canvas, onPointsChange } = renderEraser()
    fireEvent.click(screen.getByRole('button', { name: 'Erase' }))

    fireEvent.pointerDown(canvas, at(4, 0))
    fireEvent.pointerMove(window, at(10, 0))
    // the outline previews the stroke without committing it
    expect(onPointsChange).not.toHaveBeenCalled()
    fireEvent.pointerUp(window, at(16, 0))

    expect(onPointsChange).toHaveBeenCalledTimes(1)
    expect(onPointsChange).toHaveBeenCalledWith([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }])
  })

  it('undoes a whole stroke in one step', () => {
    const { canvas, onPointsChange } = renderEraser()
    fireEvent.click(screen.getByRole('button', { name: 'Erase' }))
    fireEvent.pointerDown(canvas, at(4, 0))
    fireEvent.pointerUp(window, at(16, 0))

    fireEvent.click(screen.getByTitle('Undo (Ctrl+Z)'))

    expect(onPointsChange).toHaveBeenLastCalledWith(wobbly)
  })

  it('removes an interior hole the brush wipes out and leaves the outline alone', () => {
    const ring = [{ x: 9, y: 9 }, { x: 11, y: 9 }, { x: 11, y: 11 }, { x: 9, y: 11 }]
    const { canvas, onPointsChange, onInteriorRingsChange } = renderEraser({ interiorRings: [ring] })
    fireEvent.click(screen.getByRole('button', { name: 'Erase' }))
    fireEvent.pointerDown(canvas, at(10, 10))
    fireEvent.pointerUp(window, at(10, 10))

    expect(onInteriorRingsChange).toHaveBeenCalledWith([])
    expect(onPointsChange).not.toHaveBeenCalled()
  })

  it('works on a smoothed outline too', () => {
    const { canvas, onPointsChange } = renderEraser({ smoothed: true })
    fireEvent.click(screen.getByRole('button', { name: 'Erase' }))
    fireEvent.pointerDown(canvas, at(4, 0))
    fireEvent.pointerUp(window, at(16, 0))

    expect(onPointsChange).toHaveBeenCalledTimes(1)
  })

  it('resizes the brush with [ and ]', () => {
    renderEraser()
    fireEvent.click(screen.getByRole('button', { name: 'Erase' }))
    const size = () => Number((screen.getByLabelText('Eraser size') as HTMLInputElement).value)
    const before = size()

    fireEvent.keyDown(window, { key: ']' })
    expect(size()).toBe(before + 4)
    fireEvent.keyDown(window, { key: '[' })
    fireEvent.keyDown(window, { key: '[' })
    expect(size()).toBe(before - 4)
  })
})

describe('ToolEditor outline size', () => {
  afterEach(cleanup)

  // 80 x 30.5 mm. the shallow top vertex is the first thing Detail drops, and
  // it pulls the vertex mean to (1.6, -3.1), off the bounding-box centre
  const original = [
    { x: -40, y: -15 }, { x: 8, y: -15.5 }, { x: 40, y: -15 },
    { x: 40, y: 15 }, { x: -40, y: 15 },
  ]
  const centre = { x: 1.6, y: -3.1 }
  const ring = [{ x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }]
  // a turned square, 20.5 mm across, that overhangs the right and bottom edges
  const hole: FingerHole = { id: 'fh', x: 36.6, y: 6.9, radius: 7.5, rotation: 30, shape: 'square', depth_override: 12 }
  // image px -> mm, rotated so every matrix term takes part
  const transform: AffineMatrix = [0.08, 0.06, -0.06, 0.08, -35, 12]

  const span = (outline: Point[], axis: 'x' | 'y') =>
    Math.max(...outline.map(p => p[axis])) - Math.min(...outline.map(p => p[axis]))
  const about = (p: Point, c: Point, factor: number): Point =>
    ({ x: c.x + (p.x - c.x) * factor, y: c.y + (p.y - c.y) * factor })
  const expectOutline = (actual: Point[], expected: Point[]) => {
    expect(actual).toHaveLength(expected.length)
    actual.forEach((p, i) => {
      expect(p.x).toBeCloseTo(expected[i].x, 9)
      expect(p.y).toBeCloseTo(expected[i].y, 9)
    })
  }

  function setup(points: Point[] = original) {
    const latest = { points, holes: [hole], rings: [ring], transform }
    const onPointsChange = vi.fn()
    const onImageTransformChange = vi.fn()
    function Editor() {
      const [tool, setTool] = useState({ ...latest })
      const update = (patch: Partial<typeof latest>) => {
        Object.assign(latest, patch)
        setTool(prev => ({ ...prev, ...patch }))
      }
      const context = useMemo(() => ({
        image_url: '/photo.jpg', image_width: 1000, image_height: 600,
        origin_x_mm: 0, origin_y_mm: 0, scale_factor: 0.1, transform: tool.transform,
      }), [tool.transform])
      return <ToolEditor points={tool.points} fingerHoles={tool.holes} interiorRings={tool.rings}
        smoothed={false} smoothLevel={.5} sourceImageContext={context}
        onImageTransformChange={next => { onImageTransformChange(next); update({ transform: next }) }}
        onPointsChange={next => { onPointsChange(next); update({ points: next }) }}
        onFingerHolesChange={next => update({ holes: next })}
        onInteriorRingsChange={next => update({ rings: next })}
        onSmoothingChange={() => {}} />
    }
    const result = render(<Editor />)
    fireEvent.click(screen.getByRole('button', { name: /^Smoothing:/ }))
    const slider = result.container.querySelector('input[type="range"][step="0.01"]') as HTMLInputElement
    const field = (name: 'width' | 'height' | 'scale') =>
      screen.getByTitle(new RegExp(`^Outline ${name} `)) as HTMLInputElement
    const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
    return {
      latest, slider, field, onPointsChange, onImageTransformChange,
      undo: () => button('Undo (Ctrl+Z)'),
      redo: () => button('Redo (Ctrl+Shift+Z)'),
      // Enter commits the field and blurs it
      type(name: 'width' | 'height' | 'scale', value: string) {
        const input = field(name)
        input.focus()
        fireEvent.change(input, { target: { value } })
        fireEvent.keyDown(input, { key: 'Enter' })
      },
      detail(level: number) {
        fireEvent.change(slider, { target: { value: level } })
        fireEvent.pointerUp(slider)
      },
    }
  }

  it('shows the outline bounding box, without cutouts, in the current orientation', () => {
    const editor = setup()
    expect(editor.field('width').value).toBe('80')
    expect(editor.field('height').value).toBe('30.5')
    expect(editor.field('scale').value).toBe('100')
    expect(screen.getByText(/ points,/).textContent).toMatch(/86\.8×32\.6 mm$/)
    fireEvent.click(screen.getByRole('button', { name: 'Rotate 90 clockwise' }))
    expect(editor.field('width').value).toBe('30.5')
    expect(editor.field('height').value).toBe('80')
  })

  it('scales the outline to a typed width and keeps its proportions', () => {
    const editor = setup()
    editor.type('width', '60')
    expectOutline(editor.latest.points, original.map(p => about(p, centre, 0.75)))
    expect(span(editor.latest.points, 'x')).toBeCloseTo(60, 9)
    expect(span(editor.latest.points, 'y')).toBeCloseTo(22.875, 9)
    expectOutline(editor.latest.rings[0], ring.map(p => about(p, centre, 0.75)))
    expect(editor.field('width').value).toBe('60')
    expect(editor.field('height').value).toBe('22.9')
  })

  it('reaches the typed width exactly when the reading shown was rounded', () => {
    // 80.04 mm wide reads as 80
    const editor = setup(original.map(p => ({ ...p, x: p.x * 1.0005 })))
    editor.type('width', '60')
    expect(span(editor.latest.points, 'x')).toBeCloseTo(60, 9)
  })

  it('scales the outline to a typed height', () => {
    const editor = setup()
    editor.type('height', '61')
    expectOutline(editor.latest.points, original.map(p => about(p, centre, 2)))
    expect(editor.field('width').value).toBe('160')
  })

  it('applies a percentage once and returns the field to 100', () => {
    const editor = setup()
    editor.type('scale', '110')
    expect(span(editor.latest.points, 'x')).toBeCloseTo(88, 9)
    expect(span(editor.latest.points, 'y')).toBeCloseTo(33.55, 9)
    expect(editor.field('scale').value).toBe('100')

    editor.type('scale', '50')
    expect(span(editor.latest.points, 'x')).toBeCloseTo(44, 9)
    expect(editor.field('scale').value).toBe('100')

    // one history entry per percentage
    fireEvent.click(editor.undo())
    expect(span(editor.latest.points, 'x')).toBeCloseTo(88, 9)
    fireEvent.click(editor.undo())
    expect(editor.latest.points).toEqual(original)
    expect(editor.undo().disabled).toBe(true)
  })

  it('discards typed text when the field loses focus without Enter', () => {
    // a drag reads the outline on mousedown, before the blur it causes: a
    // scale applied on that blur would be overwritten by the drag
    const editor = setup()
    const height = editor.field('height')
    height.focus()
    fireEvent.change(height, { target: { value: '61' } })
    act(() => editor.field('scale').focus())
    expect(editor.onPointsChange).not.toHaveBeenCalled()
    expect(editor.field('height').value).toBe('30.5')
    expect(editor.undo().disabled).toBe(true)
  })

  it('discards typed text on Escape', () => {
    const editor = setup()
    for (const name of ['width', 'height', 'scale'] as const) {
      const input = editor.field(name)
      input.focus()
      fireEvent.change(input, { target: { value: '55' } })
      fireEvent.keyDown(input, { key: 'Escape' })
    }
    expect(editor.onPointsChange).not.toHaveBeenCalled()
    expect(editor.field('width').value).toBe('80')
    expect(editor.field('scale').value).toBe('100')
    expect(editor.undo().disabled).toBe(true)
  })

  it('stops a repeated percentage at the largest size the fields accept', () => {
    const editor = setup()
    editor.type('scale', '500')
    editor.type('scale', '500')
    expect(span(editor.latest.points, 'x')).toBeCloseTo(2000, 6)
    editor.onPointsChange.mockClear()
    editor.type('scale', '500')
    expect(editor.onPointsChange).not.toHaveBeenCalled()
    expect(span(editor.latest.points, 'x')).toBeCloseTo(2000, 6)
  })

  it('keeps the new size when Detail moves afterwards', () => {
    const editor = setup()
    editor.type('width', '60')
    const scaled = editor.latest.points
    editor.detail(.5)
    expect(editor.latest.points).toHaveLength(4)
    expect(span(editor.latest.points, 'x')).toBeCloseTo(60, 9)
    editor.detail(1)
    expect(editor.latest.points).toEqual(scaled)
  })

  it('scales the full-detail base about the simplified outline centre and keeps the Detail level', () => {
    const editor = setup()
    editor.detail(.5)
    expect(editor.latest.points).toHaveLength(4)
    const fewer = editor.latest.points
    const middle = { x: fewer.reduce((sum, p) => sum + p.x / 4, 0), y: fewer.reduce((sum, p) => sum + p.y / 4, 0) }
    editor.type('width', '60')
    expect(editor.latest.points).toHaveLength(4)
    expect(editor.slider.value).toBe('0.5')
    editor.detail(1)
    expectOutline(editor.latest.points, original.map(p => about(p, middle, 60 / span(fewer, 'x'))))
  })

  it('undoes and redoes a scale as one step', () => {
    const editor = setup()
    editor.type('width', '60')
    const scaled = { ...editor.latest }
    expect(editor.onPointsChange).toHaveBeenCalledTimes(1)

    fireEvent.click(editor.undo())
    expect(editor.latest).toEqual({ points: original, holes: [hole], rings: [ring], transform })
    expect(editor.undo().disabled).toBe(true)
    expect(editor.field('width').value).toBe('80')

    fireEvent.click(editor.redo())
    expect(editor.latest).toEqual(scaled)
    expect(editor.redo().disabled).toBe(true)
    expect(editor.field('width').value).toBe('60')
  })

  it('scales the photo transform about the same centre', () => {
    const editor = setup()
    editor.type('width', '60')
    expect(editor.onImageTransformChange).toHaveBeenCalledTimes(1)
    const apply = ([a, b, c, d, e, f]: AffineMatrix, x: number, y: number): Point =>
      ({ x: a * x + c * y + e, y: b * x + d * y + f })
    const [scaled] = editor.onImageTransformChange.mock.calls[0] as [AffineMatrix]
    for (const [x, y] of [[0, 0], [1000, 0], [420, 600]]) {
      const expected = about(apply(transform, x, y), centre, 0.75)
      const actual = apply(scaled, x, y)
      expect(actual.x).toBeCloseTo(expected.x, 9)
      expect(actual.y).toBeCloseTo(expected.y, 9)
    }
  })

  it('moves a cutout with the outline without resizing it', () => {
    const editor = setup()
    editor.type('width', '60')
    const [scaled] = editor.latest.holes
    // 35 mm right of and 10 mm below the centre before the scale
    expect(scaled.x).toBeCloseTo(centre.x + 26.25, 9)
    expect(scaled.y).toBeCloseTo(centre.y + 7.5, 9)
    expect(scaled).toEqual({ ...hole, x: scaled.x, y: scaled.y })
  })

  it('leaves the outline alone when a field is left unchanged', () => {
    // 80.04 mm wide reads as 80: committing that reading must not rescale to it
    const editor = setup(original.map(p => ({ ...p, x: p.x * 1.0005 })))
    for (const name of ['width', 'height', 'scale'] as const) {
      editor.field(name).focus()
      fireEvent.keyDown(editor.field(name), { key: 'Enter' })
    }
    expect(editor.field('width').value).toBe('80')
    expect(editor.onPointsChange).not.toHaveBeenCalled()
    expect(editor.undo().disabled).toBe(true)
  })

  it('does not clamp a reading that is already outside the typed range', () => {
    const editor = setup([{ x: -40, y: -0.3 }, { x: 40, y: -0.3 }, { x: 40, y: 0.3 }, { x: -40, y: 0.3 }])
    expect(editor.field('height').value).toBe('0.6')
    editor.field('height').focus()
    fireEvent.keyDown(editor.field('height'), { key: 'Enter' })
    expect(editor.field('height').value).toBe('0.6')
    expect(editor.onPointsChange).not.toHaveBeenCalled()
  })

  it('clamps typed sizes', () => {
    const editor = setup()
    editor.type('width', '5000')
    expect(span(editor.latest.points, 'x')).toBeCloseTo(2000, 6)
    editor.type('scale', '1')
    expect(span(editor.latest.points, 'x')).toBeCloseTo(200, 6)
    editor.type('height', '0.2')
    expect(span(editor.latest.points, 'y')).toBeCloseTo(1, 9)
  })
})
