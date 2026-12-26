// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Tool } from '@/types'
import { ModelToolDialog } from './ModelToolDialog'
import * as api from '@/lib/api'

vi.mock('@/lib/api')
afterEach(cleanup)

it('goes back to the working unit when another one is refused', async () => {
  const points = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 20 }]
  vi.mocked(api.createToolFromModel).mockResolvedValue({ tool_id: 't', height_mm: 20, up: 'z', match: null, scale: 1, warnings: [] })
  vi.mocked(api.getTool).mockResolvedValue({ id: 't', name: 'Wedge', points } as Tool)
  vi.mocked(api.getToolShape).mockResolvedValue({
    section: [{ at: 0, bottom: 0, top: 20 }, { at: 1, bottom: 0, top: 20 }], length_mm: 80, angle: 0, height_mm: 20,
    map: 'data:image/png;base64,', map_box: [0, 0, 80, 20],
  })
  render(<ModelToolDialog file={new File(['x'], 'wedge.stl')} onLibraryChange={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />)
  fireEvent.click(screen.getByText('Create tool'))
  await screen.findByText(/80 × 20 mm/)

  vi.mocked(api.createToolFromModel).mockRejectedValueOnce(new Error('This model is too large.'))
  fireEvent.click(screen.getByText('in'))
  await screen.findByText('This model is too large.')
  expect(screen.getByText('mm').getAttribute('aria-pressed')).toBe('true')
  expect(api.deleteTool).not.toHaveBeenCalled()

  vi.mocked(api.deleteTool).mockResolvedValue(undefined)
  fireEvent.click(screen.getByText('Turn over'))
  await waitFor(() => expect(api.createToolFromModel).toHaveBeenLastCalledWith(expect.anything(), { unit: 'mm', up: '-z', heightMm: null }))
})
