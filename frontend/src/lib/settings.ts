import type { BinOverrides, CutoutShape, PaperSize } from '@/types'
import { FINGER_ROOM } from '@/lib/grips'

export type CutoutDefaults = Record<CutoutShape, { radius: number; width?: number; height?: number }>

export const FACTORY_CUTOUT_DEFAULTS: CutoutDefaults = {
  circle: { radius: 10 },
  cylinder: { radius: 10 },
  scoop: { radius: 15 },
  square: { radius: 10 },
  rectangle: { radius: 15, width: 30, height: 20 },
  filleted_rectangle: { radius: 15, width: 30, height: 20 },
  pinch: { radius: 15, width: FINGER_ROOM.normal.width, height: FINGER_ROOM.normal.height },
  lift: { radius: 15, width: FINGER_ROOM.normal.width, height: FINGER_ROOM.normal.height },
}

export interface UserSettings {
  // only the values that differ from the built-in ones
  binDefaults?: BinOverrides
  cutoutDefaults?: Partial<CutoutDefaults>
  textSize?: number
  // unset until chosen; the browser's region decides meanwhile
  paperSize?: PaperSize
  cutoutShape?: CutoutShape
  snapEnabled?: boolean
  snapGrid?: number
  toolSort?: 'date' | 'name'
  // unset counts as on
  autoGrips?: boolean
}

export type SettingName = keyof UserSettings

export const BED_SIZE_MIN_MM = 150
export const BED_SIZE_MAX_MM = 500
export const DEFAULT_TEXT_SIZE = 5

const EMPTY: UserSettings = {}
export const SETTINGS_KEY = 'tracefinity-settings'

const listeners = new Set<() => void>()
let onSaved: ((names: SettingName[]) => void) | null = null
let cache: { raw: string; value: UserSettings } | null = null

function parseSettings(raw: string): UserSettings {
  const { bedSize, ...saved } = JSON.parse(raw) as UserSettings & { bedSize?: number }
  // older versions kept the print bed beside the other bin defaults, and it won
  if (bedSize !== undefined) saved.binDefaults = { ...saved.binDefaults, bed_size: bedSize }
  return saved
}

/** The settings this browser holds. The same object until something changes. */
export function getSettings(): UserSettings {
  if (typeof window === 'undefined') return EMPTY
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return EMPTY
    if (cache?.raw !== raw) cache = { raw, value: parseSettings(raw) }
    return cache.value
  } catch {
    return EMPTY
  }
}

export function getCutoutDefaults(shape: CutoutShape) {
  const saved = getSettings().cutoutDefaults?.[shape]
  return { ...FACTORY_CUTOUT_DEFAULTS[shape], ...saved }
}

/** Replaces this browser's copy without sending it to the server. */
export function replaceLocalSettings(next: UserSettings): void {
  if (typeof window === 'undefined') return
  try {
    // JSON drops undefined, which is how a setting is cleared
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
  } catch {
    // localStorage can be unavailable in private browsing or restricted contexts.
  }
  listeners.forEach(listener => listener())
}

export function saveSettings(partial: Partial<UserSettings>): void {
  replaceLocalSettings({ ...getSettings(), ...partial })
  onSaved?.(Object.keys(partial) as SettingName[])
}

/** Called with the names of saved settings, so they can be sent to the server. */
export function setSettingsSender(sender: ((names: SettingName[]) => void) | null): void {
  onSaved = sender
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const PAPER_SIZE_OPTIONS: { value: PaperSize; label: string }[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
  { value: 'a3', label: 'A3' },
  { value: 'tabloid', label: 'Tabloid' },
]

// regions where US Letter, not A4, is the everyday sheet
const LETTER_REGIONS = new Set(['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'CR', 'GT', 'PA', 'DO', 'SV', 'NI', 'PR'])

/** Letter for the first browser language whose region uses it, else A4. */
export function localePaperSize(languages: readonly string[]): PaperSize {
  for (const tag of languages) {
    try {
      // maximize fills in the likely region, e.g. "en" -> "en-Latn-US"
      const region = new Intl.Locale(tag).maximize().region
      if (region) return LETTER_REGIONS.has(region) ? 'letter' : 'a4'
    } catch {
      // ignore malformed language tags
    }
  }
  return 'a4'
}

/** Paper size a new photo starts with: the saved choice, else the browser's region. */
export function getDefaultPaperSize(): PaperSize {
  const saved = getSettings().paperSize
  if (saved) return saved
  if (typeof navigator === 'undefined') return 'a4'
  return localePaperSize(navigator.languages?.length ? navigator.languages : [navigator.language])
}
