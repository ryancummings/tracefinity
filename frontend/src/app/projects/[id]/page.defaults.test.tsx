// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import ProjectPage from './page'
import { replaceLocalSettings } from '@/lib/settings'

const PROJECT = {
  id: 'p1', name: 'Bench', description: null, status: 'active', tool_ids: [], bin_ids: [], sketches: [],
  default_bin_config: null, notes: null, created_at: null, updated_at: null,
}
const mocks = vi.hoisted(() => ({ updateProject: vi.fn() }))

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'p1' }), useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/lib/api', async original => ({
  ...await original<typeof import('@/lib/api')>(),
  getProject: async () => PROJECT,
  getProjectHealth: async () => null,
  listBins: async () => [],
  listProjects: async () => [],
  listTools: async () => [],
  updateProject: mocks.updateProject,
}))

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('tracefinity.project.collapsedSections', '{"binDefaults":false}')
  mocks.updateProject.mockReset().mockResolvedValue(PROJECT)
})
afterEach(cleanup)

async function saveAfter(edit: () => void, ...steps: (() => void)[]) {
  render(<ProjectPage />)
  await screen.findByRole('switch', { name: 'Magnet holes' })
  for (const step of [edit, ...steps]) act(step)
  fireEvent.click(screen.getByRole('button', { name: /save.*defaults/i }))
  await waitFor(() => expect(mocks.updateProject).toHaveBeenCalled())
  return mocks.updateProject.mock.calls[0][1].default_bin_config
}
const noMagnets = () => { fireEvent.click(screen.getByRole('switch', { name: 'Magnet holes' })) }
const otherDevice = () => replaceLocalSettings({ binDefaults: { height_units: 6 } })

it('saves only the edited setting when your defaults changed before the edit', async () => {
  expect(await saveAfter(otherDevice, noMagnets)).toEqual({ magnets: false })
})

it('saves only the edited setting when your defaults changed after the edit', async () => {
  expect(await saveAfter(noMagnets, otherDevice)).toEqual({ magnets: false })
})
