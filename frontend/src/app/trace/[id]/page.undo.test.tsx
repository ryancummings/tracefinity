// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as api from '@/lib/api'
import type { Polygon } from '@/types'
import TracePage from './page'

const router = { push: vi.fn() }
const search = new URLSearchParams()
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useParams: () => ({ id: 's1' }),
  useSearchParams: () => search,
}))
vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getSession: vi.fn(),
  getAvailableKeys: vi.fn(),
  traceTools: vi.fn(),
  updatePolygons: vi.fn(),
}))

// jsdom has no matchMedia; useTheme needs it during init
window.matchMedia = vi.fn().mockReturnValue({
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}) as unknown as typeof window.matchMedia

const outline = (id: string, x: number): Polygon => ({
  id,
  label: id,
  points: [{ x, y: 0 }, { x: x + 10, y: 0 }, { x: x + 10, y: 10 }],
  finger_holes: [],
  interior_rings: [],
})

const outlines = (container: HTMLElement) => container.querySelectorAll('path.cursor-pointer')

async function traceAndDeleteFirst(container: HTMLElement) {
  fireEvent.click(await screen.findByRole('button', { name: 'Trace Tools' }))
  await screen.findByRole('heading', { name: 'Select Tools' })
  await waitFor(() => expect(outlines(container)).toHaveLength(2))
  fireEvent.click(outlines(container)[0])
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(outlines(container)).toHaveLength(1)
}

describe('trace page undo with several tracers', () => {
  beforeEach(() => {
    vi.stubGlobal('Image', class {
      naturalWidth = 100
      naturalHeight = 100
      onload: (() => void) | null = null
      set src(_: string) { queueMicrotask(() => this.onload?.()) }
    })
    vi.mocked(api.getSession).mockResolvedValue({
      id: 's1',
      original_image_path: 'a.jpg',
      corrected_image_path: 'b.jpg',
      polygons: [],
    } as unknown as Awaited<ReturnType<typeof api.getSession>>)
    vi.mocked(api.getAvailableKeys).mockResolvedValue({
      google: true,
      provider: 'local',
      provider_label: 'Local',
      photo_stations: false,
      tracers: [{ id: 'isnet', label: 'IS-Net' }, { id: 'birefnet-lite', label: 'BiRefNet Lite' }],
    } as unknown as Awaited<ReturnType<typeof api.getAvailableKeys>>)
    vi.mocked(api.traceTools).mockReset()
      .mockResolvedValueOnce({ polygons: [outline('a', 0), outline('b', 40)] } as Awaited<ReturnType<typeof api.traceTools>>)
      .mockResolvedValueOnce({ polygons: [outline('c', 0), outline('d', 40)] } as Awaited<ReturnType<typeof api.traceTools>>)
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('returns to the traced outlines, not the empty list before the trace', async () => {
    const { container } = render(<TracePage />)
    await traceAndDeleteFirst(container)

    fireEvent.click(screen.getByTitle('Undo (Ctrl+Z)'))
    expect(outlines(container)).toHaveLength(2)
    expect((screen.getByTitle('Undo (Ctrl+Z)') as HTMLButtonElement).disabled).toBe(true)
  })

  it('starts again from a re-trace', async () => {
    const { container } = render(<TracePage />)
    await traceAndDeleteFirst(container)
    fireEvent.click(screen.getByRole('button', { name: /Trace$/ }))
    await traceAndDeleteFirst(container)

    fireEvent.click(screen.getByTitle('Undo (Ctrl+Z)'))
    expect(outlines(container)).toHaveLength(2)
    expect(screen.getAllByText('c').length).toBeGreaterThan(0)
    expect((screen.getByTitle('Undo (Ctrl+Z)') as HTMLButtonElement).disabled).toBe(true)
  })
})
