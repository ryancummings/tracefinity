import type { ServerSettings } from '@/types'
import { getServerSettings, updateServerSettings } from './api'
import {
  getSettings,
  replaceLocalSettings,
  setSettingsSender,
  type CutoutDefaults,
  type SettingName,
  type UserSettings,
} from './settings'

/**
 * Keeps settings on the server so every browser shares them. The local copy
 * stays, so pages can read settings at once and keep working offline. Names of
 * settings the server has not confirmed are stored too, and win over its copy
 * until they arrive.
 */

export type SyncStatus = 'off' | 'saving' | 'saved' | 'error'

const UNSENT_KEY = 'tracefinity-settings-unsent'
const ACCOUNT_KEY = 'tracefinity-settings-account'
const SEND_DELAY_MS = 300
const LOGOUT_WAIT_MS = 2_000

const SERVER_NAMES: Record<SettingName, keyof ServerSettings> = {
  binDefaults: 'bin_defaults',
  cutoutDefaults: 'cutout_defaults',
  textSize: 'text_size',
  paperSize: 'paper_size',
  cutoutShape: 'cutout_shape',
  snapEnabled: 'snap_enabled',
  snapGrid: 'snap_grid',
  toolSort: 'tool_sort',
  autoGrips: 'auto_grips',
}
const NAMES = Object.keys(SERVER_NAMES) as SettingName[]
const EMPTY_VALUES: Partial<ServerSettings> = { bin_defaults: {}, cutout_defaults: {} }

let status: SyncStatus = 'off'
let sending: Promise<void> | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let editCount = 0
let sentCount = 0
const listeners = new Set<() => void>()

function setStatus(next: SyncStatus) {
  if (next === status) return
  status = next
  listeners.forEach(listener => listener())
}

export function getSyncStatus(): SyncStatus {
  return status
}

export function subscribeSyncStatus(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

// null when this browser has never been in step with the server
function readUnsent(): SettingName[] | null {
  try {
    const raw = window.localStorage.getItem(UNSENT_KEY)
    if (raw === null) return null
    return (JSON.parse(raw) as SettingName[]).filter(name => NAMES.includes(name))
  } catch {
    return null
  }
}

function writeUnsent(names: SettingName[]) {
  try {
    window.localStorage.setItem(UNSENT_KEY, JSON.stringify(names))
  } catch {
    // without storage there is nothing to keep between visits
  }
}

// whose settings this browser holds; null until the first copy has arrived
function readAccount(): string | null {
  try {
    return window.localStorage.getItem(ACCOUNT_KEY)
  } catch {
    return null
  }
}

function writeAccount(account: string) {
  try {
    window.localStorage.setItem(ACCOUNT_KEY, account)
  } catch {
    // without storage there is nothing to keep apart
  }
}

function withoutNulls<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null)) as T
}

function fromServer(server: ServerSettings): UserSettings {
  const local: Record<string, unknown> = {}
  for (const name of NAMES) {
    const value = server[SERVER_NAMES[name]]
    if (value !== null && value !== undefined) local[name] = value
  }
  const cutouts = Object.entries(server.cutout_defaults ?? {}).map(([shape, size]) => [shape, withoutNulls(size)])
  return { ...local, cutoutDefaults: Object.fromEntries(cutouts) as Partial<CutoutDefaults> }
}

function toServer(names: SettingName[]): Partial<ServerSettings> {
  const settings = getSettings()
  return Object.fromEntries(names.map(name => {
    const key = SERVER_NAMES[name]
    return [key, settings[name] ?? EMPTY_VALUES[key] ?? null]
  }))
}

async function send(options?: RequestInit): Promise<void> {
  for (;;) {
    const names = readUnsent() ?? []
    if (names.length === 0) break
    const edits = editCount
    const account = readAccount()
    // the server refuses them if someone else has signed in since
    await updateServerSettings({ ...toServer(names), ...(account ? { account } : {}) }, options)
    sentCount += 1
    // an edit made during the request may have changed one of these again
    if (edits === editCount) writeUnsent([])
  }
}

/** Sends what the server does not have yet. Resolves either way; the status says which. */
export async function flushSettings(options?: RequestInit): Promise<void> {
  if (timer) clearTimeout(timer)
  timer = null
  if (status === 'off') return
  if (sending) return sending
  if ((readUnsent() ?? []).length === 0) {
    // another tab may have sent them
    setStatus('saved')
    return
  }
  setStatus('saving')
  sending = send(options)
    .then(() => setStatus('saved'), () => setStatus('error'))
    .finally(() => { sending = null })
  return sending
}

function queue(names: SettingName[]) {
  editCount += 1
  writeUnsent([...new Set([...(readUnsent() ?? []), ...names])])
  setStatus('saving')
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { void flushSettings() }, SEND_DELAY_MS)
}

/** Takes the server's copy, keeping anything this browser has not sent yet. */
export async function pullSettings(): Promise<void> {
  const edits = editCount
  let server: ServerSettings
  let sent: number
  do {
    if (sending) await sending
    sent = sentCount
    server = await getServerSettings()
    // a copy read while something was being sent may be older than what was sent
  } while (sent !== sentCount)
  if (edits !== editCount || status === 'off') return
  const owner = readAccount()
  const isOurs = owner === null || owner === server.account
  const local = isOurs ? getSettings() : {}
  let unsent = isOurs ? readUnsent() : []
  if (unsent === null) {
    // settings saved before the server kept them move over once, to an empty server
    unsent = server.updated_at === null ? (Object.keys(local) as SettingName[]).filter(name => NAMES.includes(name)) : []
  }
  writeUnsent(unsent)
  writeAccount(server.account)
  const next: UserSettings = fromServer(server)
  for (const name of unsent) Object.assign(next, { [name]: local[name] })
  replaceLocalSettings(next)
  if (unsent.length > 0) await flushSettings()
  else setStatus('saved')
}

/** Sends what is left, then clears this browser's copy so the next person starts with their own. */
export async function forgetSettings(): Promise<void> {
  await Promise.race([flushSettings(), new Promise(resolve => setTimeout(resolve, LOGOUT_WAIT_MS))])
  stopSending()
  for (const key of [UNSENT_KEY, ACCOUNT_KEY]) {
    try {
      window.localStorage.removeItem(key)
    } catch {
      // without storage there is nothing to clear
    }
  }
  replaceLocalSettings({})
}

function stopSending() {
  setSettingsSender(null)
  if (timer) clearTimeout(timer)
  timer = null
  setStatus('off')
}

/** Starts syncing. The promise settles once the first copy has arrived or failed. */
export function startSettingsSync(): { ready: Promise<void>; stop: () => void } {
  setSettingsSender(queue)
  setStatus('saved')
  const pull = () => pullSettings().catch(() => {
    if ((readUnsent() ?? []).length > 0) setStatus('error')
  })
  const onVisibility = () => {
    // leaving: a request that outlives the page. returning: another device may have saved
    if (document.visibilityState === 'hidden') void flushSettings({ keepalive: true })
    else void pull()
  }
  const onOnline = () => { void flushSettings() }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('online', onOnline)
  return {
    ready: pull(),
    stop: () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      stopSending()
    },
  }
}
