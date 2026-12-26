// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerSettings } from '@/types'
import { getServerSettings, updateServerSettings } from './api'
import { getSettings, saveSettings } from './settings'
import { flushSettings, forgetSettings, getSyncStatus, pullSettings, startSettingsSync } from './settingsSync'

vi.mock('./api', () => ({ getServerSettings: vi.fn(), updateServerSettings: vi.fn() }))

const NOTHING: ServerSettings = {
  account: 'a',
  bin_defaults: {}, cutout_defaults: {}, text_size: null, paper_size: null, cutout_shape: null,
  snap_enabled: null, snap_grid: null, tool_sort: null, auto_grips: null, updated_at: null,
}
let server: ServerSettings
let stop: () => void = () => {}

async function start() {
  const sync = startSettingsSync()
  stop = sync.stop
  await sync.ready
}

beforeEach(() => {
  localStorage.clear()
  server = NOTHING
  vi.mocked(getServerSettings).mockReset().mockImplementation(async () => server)
  vi.mocked(updateServerSettings).mockReset().mockImplementation(async changes => (
    server = { ...server, ...changes, updated_at: 'now' }
  ))
})
afterEach(() => stop())

describe('settings sync', () => {
  it('moves settings saved before the server kept them, once', async () => {
    localStorage.setItem('tracefinity-settings', JSON.stringify({ bedSize: 220, paperSize: 'letter' }))
    await start()
    expect(server.bin_defaults).toEqual({ bed_size: 220 })
    expect(server.paper_size).toBe('letter')
    expect(updateServerSettings).toHaveBeenCalledTimes(1)
  })

  it('takes the server copy over an older browser that never synced', async () => {
    localStorage.setItem('tracefinity-settings', JSON.stringify({ paperSize: 'letter' }))
    server = { ...NOTHING, paper_size: 'a4', updated_at: 'before' }
    await start()
    expect(getSettings().paperSize).toBe('a4')
    expect(updateServerSettings).not.toHaveBeenCalled()
  })

  it('sends only what was saved', async () => {
    await start()
    saveSettings({ textSize: 7 })
    await flushSettings()
    expect(updateServerSettings).toHaveBeenCalledWith({ text_size: 7, account: 'a' }, undefined)
    expect(getSyncStatus()).toBe('saved')
  })

  it('clears a setting on the server too', async () => {
    server = { ...NOTHING, bin_defaults: { magnets: false }, updated_at: 'before' }
    await start()
    saveSettings({ binDefaults: undefined })
    await flushSettings()
    expect(server.bin_defaults).toEqual({})
  })

  it('keeps an unsent change through a reload and sends it later', async () => {
    await start()
    vi.mocked(updateServerSettings).mockRejectedValueOnce(new Error('offline'))
    saveSettings({ textSize: 7 })
    await flushSettings()
    expect(getSyncStatus()).toBe('error')
    stop()

    server = { ...NOTHING, text_size: 3, paper_size: 'a3', updated_at: 'elsewhere' }
    await start()
    expect(getSettings().textSize).toBe(7)
    expect(getSettings().paperSize).toBe('a3')
    expect(server.text_size).toBe(7)
  })

  it('sends an edit made while an earlier one was on its way', async () => {
    await start()
    vi.mocked(updateServerSettings).mockImplementationOnce(async changes => {
      saveSettings({ textSize: 9 })
      return (server = { ...server, ...changes, updated_at: 'now' })
    })
    saveSettings({ textSize: 7 })
    await flushSettings()
    expect(server.text_size).toBe(9)
  })

  it('never gives one account the unsent changes of another', async () => {
    await start()
    vi.mocked(updateServerSettings).mockRejectedValue(new Error('offline'))
    saveSettings({ textSize: 7 })
    await flushSettings()
    stop()

    server = { ...NOTHING, account: 'b' }
    vi.mocked(updateServerSettings).mockClear()
    await start()
    expect(getSettings().textSize).toBeUndefined()
    expect(updateServerSettings).not.toHaveBeenCalled()
  })

  it('sends what is left and forgets everything on logout', async () => {
    await start()
    saveSettings({ textSize: 7 })
    await forgetSettings()
    expect(server.text_size).toBe(7)
    expect(getSettings().textSize).toBeUndefined()
    expect(localStorage.getItem('tracefinity-settings-unsent')).toBeNull()
    expect(localStorage.getItem('tracefinity-settings-account')).toBeNull()
  })

  it('reads again when a change was sent while the copy was on its way', async () => {
    await start()
    saveSettings({ textSize: 5 })
    await flushSettings()
    let answer = (_: ServerSettings) => {}
    const stale = server
    vi.mocked(getServerSettings).mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
    const pull = pullSettings()
    // another tab's edit, already waiting in this browser, goes out meanwhile
    localStorage.setItem('tracefinity-settings', JSON.stringify({ textSize: 7 }))
    localStorage.setItem('tracefinity-settings-unsent', JSON.stringify(['textSize']))
    await flushSettings()
    answer(stale)
    await pull
    expect(getSettings().textSize).toBe(7)
  })

  it('waits for a change on its way before reading', async () => {
    await start()
    saveSettings({ textSize: 7 })
    void flushSettings()
    await pullSettings()
    expect(getSettings().textSize).toBe(7)
    expect(server.text_size).toBe(7)
  })

  it('clears the error once another tab has sent the change', async () => {
    await start()
    for (const settle of [flushSettings, pullSettings]) {
      vi.mocked(updateServerSettings).mockRejectedValueOnce(new Error('offline'))
      saveSettings({ textSize: 7 })
      await flushSettings()
      expect(getSyncStatus()).toBe('error')
      localStorage.setItem('tracefinity-settings-unsent', '[]')
      await settle()
      expect(getSyncStatus()).toBe('saved')
    }
  })
})
