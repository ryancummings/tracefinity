// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { BinData, PlacedTool, ToolSummary } from '@/types'
import { FACTORY_BIN_CONFIG } from '@/lib/binDefaults'
import BinPage from './page'
import { generateBinStl, getBin, listTools, updateBin, updateTool } from '@/lib/api'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useParams: () => ({ id: 'bin-1' }),
}))

vi.mock('@/hooks/useProjectSource', () => ({
  useProjectSource: () => ({ rootLabel: 'Bins', rootHref: '/', scopedHref: (path: string) => path }),
}))

vi.mock('@/lib/api', () => ({
  getBin: vi.fn(),
  listTools: vi.fn(),
  updateBin: vi.fn().mockResolvedValue(undefined),
  generateBinStl: vi.fn().mockResolvedValue({ stl_url: '/test.stl' }),
  getImageUrl: (url: string) => url,
  getBinStlUrl: vi.fn(),
  getBinZipUrl: vi.fn(),
  getBinThreemfUrl: vi.fn(),
  getBinInsertUrl: vi.fn(),
  updateTool: vi.fn(),
}))

vi.mock('@/components/BinEditor', () => ({
  BinEditor: ({ placedTools, oversizedToolIds, smoothedToolIds, smoothLevels, onSmoothingChange, onPlacedToolsChange }: {
    placedTools: PlacedTool[]
    oversizedToolIds: Set<string>
    smoothedToolIds: Set<string>
    smoothLevels: Map<string, number>
    onSmoothingChange: (toolId: string, choice: { smoothed: boolean; level: number }) => void
    onPlacedToolsChange: (tools: PlacedTool[]) => void
  }) => (
    <>
      <output data-testid="smoothing">{smoothedToolIds.has('tool-1') ? smoothLevels.get('tool-1') : 'off'}</output>
      <button onClick={() => onSmoothingChange('tool-1', { smoothed: true, level: 0.2 })}>Light</button>
      <button onClick={() => onSmoothingChange('tool-1', { smoothed: true, level: 0.8 })}>Strong</button>
      <button onClick={() => onPlacedToolsChange(placedTools.map(t => ({ ...t, finger_holes: [] })))}>Remove all grips</button>
      <output data-testid="placed-rings">{JSON.stringify(placedTools[0]?.interior_rings)}</output>
      <output data-testid="oversized-tools">{[...oversizedToolIds].join(',')}</output>
    </>
  ),
}))

vi.mock('@/components/BinConfigurator', () => ({
  calcMaxCutoutDepth: () => 20,
  BinConfigurator: ({ config, autoSize, onAutoSizeChange }: {
    config: BinData['bin_config']
    autoSize: boolean
    onAutoSizeChange: (value: boolean) => void
  }) => (
    <div>
      <output data-testid="grid-size">{config.grid_x}x{config.grid_y}</output>
      <output data-testid="auto-size">{String(autoSize)}</output>
      <button onClick={() => onAutoSizeChange(!autoSize)}>Toggle auto size</button>
    </div>
  ),
}))

vi.mock('@/components/BinPreview3D', () => ({ BinPreview3D: () => null }))
vi.mock('@/components/ToolBrowser', () => ({
  ToolBrowser: ({ onAddTool }: { onAddTool: (tool: PlacedTool) => void }) => (
    <button onClick={() => onAddTool({
      ...placed,
      id: 'large-placement',
      points: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 90 }, { x: 0, y: 90 }],
      interior_rings: [],
    })}>Add large tool</button>
  ),
}))
vi.mock('@/components/Breadcrumb', () => ({ Breadcrumb: () => null }))

const placed: PlacedTool = {
  id: 'placed-1', tool_id: 'tool-1', name: 'Scissors', rotation: 0,
  points: [
    { x: 22, y: 27 }, { x: 62, y: 27 }, { x: 62, y: 57 },
    { x: 22, y: 57 }, { x: 22, y: 42 },
  ],
  finger_holes: [],
  interior_rings: [[{ x: 42, y: 42 }, { x: 45, y: 42 }, { x: 42, y: 45 }]],
}

const libraryTool = {
  id: 'tool-1', points: [
    { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 },
    { x: 0, y: 30 }, { x: 0, y: 15 },
  ],
  interior_rings: [[{ x: 20, y: 15 }, { x: 23, y: 15 }, { x: 20, y: 18 }]],
  smoothed: false, smooth_level: 0.5,
} as ToolSummary

beforeEach(() => {
  vi.mocked(generateBinStl).mockClear()
  vi.mocked(updateTool).mockReset()
  vi.mocked(getBin).mockResolvedValue({
    id: 'bin-1', name: 'Scissors tray', project_id: null,
    bin_config: { ...FACTORY_BIN_CONFIG, grid_x: 4, grid_y: 3 },
    auto_size: false, placed_tools: [placed], text_labels: [], finger_slots: [],
    stl_path: null, created_at: null,
  })
  vi.mocked(listTools).mockResolvedValue([libraryTool])
  vi.mocked(updateBin).mockReset().mockResolvedValue(undefined)
})

afterEach(() => cleanup())

describe('bin reload', () => {
  it('uses the already synced interior rings without moving them again', async () => {
    render(<BinPage />)
    await waitFor(() => expect(screen.getByTestId('placed-rings').textContent).toBe(JSON.stringify(placed.interior_rings)))
  })

  it('restores manual grid mode and saves a later mode change', async () => {
    render(<BinPage />)
    await waitFor(() => expect(screen.getByTestId('auto-size').textContent).toBe('false'))
    expect(screen.getByTestId('grid-size').textContent).toBe('4x3')
    fireEvent.click(screen.getByRole('button', { name: 'Toggle auto size' }))
    await waitFor(() => expect(updateBin).toHaveBeenCalledWith('bin-1', expect.objectContaining({ auto_size: true })))
  })

  it('does not resize a manually sized bin when another tool is placed', async () => {
    render(<BinPage />)
    await waitFor(() => expect(screen.getByTestId('auto-size').textContent).toBe('false'))
    fireEvent.click(screen.getByRole('button', { name: 'Add large tool' }))
    expect(screen.getByTestId('grid-size').textContent).toBe('4x3')
    expect(screen.getByTestId('oversized-tools').textContent).toBe('large-placement')
    expect(screen.getByText(/1 tool may be clipped/)).toBeTruthy()
    expect(screen.getByText(/No free space for Scissors/)).toBeTruthy()
    expect(screen.queryByText(/finger grip/)).toBeNull()
    await waitFor(() => expect(screen.getByText('Export')).toBeTruthy())
  })

  it('saves smoothing choices one at a time and ends on the newest', async () => {
    const finish: (() => void)[] = []
    vi.mocked(updateTool).mockImplementation(() => new Promise(resolve => {
      finish.push(() => resolve(undefined as never))
    }))
    render(<BinPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Light' }))
    fireEvent.click(screen.getByRole('button', { name: 'Strong' }))
    expect(updateTool).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('smoothing').textContent).toBe('off')

    finish[0]()
    await waitFor(() => expect(updateTool).toHaveBeenCalledTimes(2))
    expect(updateTool).toHaveBeenLastCalledWith('tool-1', { smoothed: true, smooth_level: 0.8 })
    finish[1]()
    await waitFor(() => expect(screen.getByTestId('smoothing').textContent).toBe('0.8'))
  })

  it('generates the bin only after the smoothing is saved', async () => {
    let finish = () => {}
    vi.mocked(updateTool).mockImplementation(() => new Promise(resolve => {
      finish = () => resolve(undefined as never)
    }))
    render(<BinPage />)
    const light = await screen.findByRole('button', { name: 'Light' })
    await waitFor(() => expect(generateBinStl).toHaveBeenCalled(), { timeout: 5000 })
    // loading can generate again once auto-size has settled the grid
    await new Promise(resolve => setTimeout(resolve, 1500))
    const before = vi.mocked(generateBinStl).mock.calls.length
    fireEvent.click(light)
    await new Promise(resolve => setTimeout(resolve, 1500))
    expect(generateBinStl).toHaveBeenCalledTimes(before)
    finish()
    await waitFor(() => expect(vi.mocked(generateBinStl).mock.calls.length).toBeGreaterThan(before), { timeout: 5000 })
  }, 15000)

  it('says so when a smoothing choice is not saved', async () => {
    vi.mocked(updateTool).mockRejectedValue(new Error('disk full'))
    render(<BinPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Light' }))
    expect(await screen.findByText(/disk full/)).toBeTruthy()
    expect(screen.getByTestId('smoothing').textContent).toBe('off')
  })

  it('says when a tool that was just added got no grip, and makes room on request', async () => {
    render(<BinPage />)
    await waitFor(() => expect(screen.getByTestId('auto-size').textContent).toBe('false'))
    expect(screen.queryByText(/No finger grip fits/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle auto size' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add large tool' }))
    expect(screen.getByText(/No finger grip fits on Scissors/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Make it \d+ × \d+$/ }))
    expect(screen.queryByText(/No finger grip fits/)).toBeNull()
    await waitFor(() => {
      const saved = vi.mocked(updateBin).mock.lastCall![1].placed_tools!
      expect(saved.map(t => t.finger_holes.length)).toEqual([0, 1])
    })
    // it fitted, so taking it off again is a choice and not a lack of room
    fireEvent.click(screen.getByRole('button', { name: 'Remove all grips' }))
    expect(screen.queryByText(/finger grip/)).toBeNull()
  })

  it('says when fingers do not fit in a slot', async () => {
    const beside = { ...placed, id: 'placed-2', points: placed.points.map(p => ({ x: p.x + 46, y: p.y })), interior_rings: [] }
    const bin = await vi.mocked(getBin)('bin-1')
    vi.mocked(getBin).mockResolvedValue({
      ...bin, placed_tools: [placed, beside], finger_slots: [{ id: 's', tool_ids: ['placed-1', 'placed-2'], axis: 'x', at: 42 }],
    })
    render(<BinPage />)
    await waitFor(() => expect(screen.getByText(/No room for a finger in 1 slot/)).toBeTruthy())
  })
})
