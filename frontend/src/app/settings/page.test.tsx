// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import SettingsPage from './page'
import { getCutoutDefaults, getSettings, saveSettings } from '@/lib/settings'

const getAppVersion = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', () => ({ getAppVersion, getServerSettings: vi.fn(), updateServerSettings: vi.fn() }))

beforeEach(() => { getAppVersion.mockReset().mockResolvedValue('0.6.0') })
afterEach(() => { cleanup(); localStorage.clear() })

describe('cutout settings', () => {
  it('saves a cutout diameter and text size for later creation', () => {
    render(<SettingsPage />)
    const cylinder = screen.getByRole('group', { name: 'Round, flat floor' })
    const diameter = within(cylinder).getByLabelText(/Diameter/i)
    fireEvent.change(diameter, { target: { value: '24' } })
    fireEvent.blur(diameter)
    expect(getCutoutDefaults('cylinder').radius).toBe(12)

    const text = screen.getByLabelText(/Default text size/i)
    fireEvent.change(text, { target: { value: '7.5' } })
    fireEvent.blur(text)
    expect(getSettings().textSize).toBe(7.5)
  })

  it('uses one finger room for both kinds of grip', () => {
    render(<SettingsPage />)
    const button = (name: string) => within(screen.getByRole('group', { name: 'Finger room' })).getByRole('button', { name })
    expect(button('Normal').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button('Gloves'))
    expect(button('Gloves').getAttribute('aria-pressed')).toBe('true')
    expect(getCutoutDefaults('pinch')).toMatchObject({ width: 34, height: 24 })
    expect(getCutoutDefaults('lift')).toMatchObject({ width: 34, height: 24 })
  })
})

describe('paper size setting', () => {
  it('starts from the browser region and saves a chosen size', () => {
    const languages = vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US'])
    render(<SettingsPage />)
    const group = screen.getByRole('group', { name: 'Default paper size' })
    const radio = (name: string) => within(group).getByRole('radio', { name }) as HTMLInputElement
    expect(radio('Letter').checked).toBe(true)

    fireEvent.click(radio('A4'))
    expect(getSettings().paperSize).toBe('a4')
    expect(radio('A4').checked).toBe(true)
    expect(radio('Letter').checked).toBe(false)
    languages.mockRestore()
  })

  it('saves the inferred size when it is clicked, so a later region change cannot move it', () => {
    const languages = vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-GB'])
    render(<SettingsPage />)
    expect(screen.getByText(/Following your browser's region/)).toBeTruthy()
    const group = screen.getByRole('group', { name: 'Default paper size' })
    fireEvent.click(within(group).getByRole('radio', { name: 'A4' }))
    expect(getSettings().paperSize).toBe('a4')
    expect(screen.queryByText(/Following your browser's region/)).toBeNull()
    languages.mockRestore()
  })
})

describe('bin defaults', () => {
  it('asks before a reset throws saved defaults away', () => {
    saveSettings({ binDefaults: { magnet_diameter: 6.2 } })
    render(<SettingsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Reset bin defaults' }))
    expect(getSettings().binDefaults).toEqual({ magnet_diameter: 6.2 })
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(getSettings().binDefaults).toBeUndefined()
  })
})

describe('version', () => {
  it('shows the running version', async () => {
    render(<SettingsPage />)
    expect(await screen.findByText('Version 0.6.0')).toBeTruthy()
  })

  it('leaves it out when the server does not report one', async () => {
    // SHOW_APP_VERSION=false makes /api/version return 404
    getAppVersion.mockRejectedValue(new Error('not found'))
    render(<SettingsPage />)
    await Promise.resolve()
    expect(screen.queryByText(/^Version /)).toBeNull()
  })
})
