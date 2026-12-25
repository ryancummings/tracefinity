import type { BinConfig, BinDefaults, BinOverrides } from '@/types'
import { binOverrides, calcMaxCutoutDepth, createPartialBinsValues, settleBinConfig, stackBinSettings } from './binDefaults'
import { maxGridUnitsForOtherAxis } from './constants'

type SettingKey = keyof BinDefaults

/** Names and units as the settings panel shows them. */
export const BIN_SETTING_LABELS: Partial<Record<SettingKey, { label: string; unit?: string }>> = {
  grid_x: { label: 'Grid Width', unit: 'u' },
  grid_y: { label: 'Grid Depth', unit: 'u' },
  height_units: { label: 'Height', unit: 'u' },
  cutout_depth: { label: 'Cutout Depth', unit: 'mm' },
  cutout_clearance: { label: 'Clearance', unit: 'mm' },
  cutout_chamfer: { label: 'Cutout Chamfer', unit: 'mm' },
  half_grid_base: { label: 'Half-grid base' },
  magnets: { label: 'Magnet holes' },
  magnet_diameter: { label: 'Magnet diameter', unit: 'mm' },
  magnet_depth: { label: 'Magnet depth', unit: 'mm' },
  magnet_corners_only: { label: 'Magnets in corners only' },
  stacking_lip: { label: 'Stacking lip' },
  rim_units: { label: 'Raise Lip', unit: 'u' },
  insert_enabled: { label: 'Contrast Insert' },
  insert_height: { label: 'Insert Height', unit: 'mm' },
  insert_clearance: { label: 'Insert Fit', unit: 'mm' },
  bed_size: { label: 'Bed Size', unit: 'mm' },
}

export function formatBinSetting(key: SettingKey, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  const unit = BIN_SETTING_LABELS[key]?.unit
  return unit ? `${value} ${unit}` : String(value)
}

export function describeBinSettings(settings: BinOverrides): string {
  return (Object.keys(settings) as SettingKey[])
    .filter(key => BIN_SETTING_LABELS[key])
    .map(key => `${BIN_SETTING_LABELS[key]!.label} ${formatBinSetting(key, settings[key])}`)
    .join(', ')
}

// a setting whose switch is off has no effect, so it is not a change worth showing
function hasEffect(key: SettingKey, config: BinConfig, base: BinConfig): boolean {
  if (key === 'magnets') return !config.half_grid_base
  if (key.startsWith('magnet_')) return config.magnets && !config.half_grid_base
  if (key === 'rim_units') return config.stacking_lip
  // the default may not fit a lower bin; at the limit there is nothing to change back
  if (key === 'cutout_depth') {
    const max = calcMaxCutoutDepth(config.height_units)
    return Math.min(config.cutout_depth, max) !== Math.min(base.cutout_depth, max)
  }
  if (key === 'insert_height' || key === 'insert_clearance') return config.insert_enabled
  return true
}

/** Settings of one bin that differ from the defaults it would start with now. */
export function changedBinSettings(config: BinConfig, base: BinConfig, autoSize = false): SettingKey[] {
  // a depth past the bin's limit is cut at the limit, so it only differs on paper
  return (Object.keys(binOverrides(settleBinConfig(config), base)) as SettingKey[]).filter(key => (
    BIN_SETTING_LABELS[key] !== undefined
    && !(autoSize && (key === 'grid_x' || key === 'grid_y'))
    && hasEffect(key, config, base)
  ))
}

export function pickBinSettings(config: BinConfig, keys: SettingKey[]): BinOverrides {
  return Object.fromEntries(keys.map(key => [key, config[key]]))
}

// switching these on clears the setting beside them, so going back brings both
const CLEARS: Partial<Record<SettingKey, SettingKey>> = {
  half_grid_base: 'magnets',
  stacking_lip: 'rim_units',
}

function withSettings(config: BinConfig, settings: BinOverrides): BinConfig {
  const next = { ...config, ...settings }
  if (next.grid_x !== config.grid_x || next.grid_y !== config.grid_y) {
    next.partial_bins_values = createPartialBinsValues(next.grid_x, next.grid_y)
  }
  return settleBinConfig(next)
}

/** Puts one setting back to its default. */
export function restoreBinSetting(config: BinConfig, base: BinConfig, key: SettingKey): BinConfig {
  const cleared = CLEARS[key]
  const settings = pickBinSettings(base, cleared ? [key, cleared] : [key])
  // the default may leave less room for the other side than it has now
  if (key === 'grid_x') settings.grid_y = Math.min(config.grid_y, maxGridUnitsForOtherAxis(base.grid_x))
  if (key === 'grid_y') settings.grid_x = Math.min(config.grid_x, maxGridUnitsForOtherAxis(base.grid_y))
  return withSettings(config, settings)
}

/** Puts every setting back, also those hidden behind a switch that is off now. */
export function resetBinSettings(config: BinConfig, base: BinConfig, autoSize = false): BinConfig {
  const keys = (Object.keys(BIN_SETTING_LABELS) as SettingKey[])
    .filter(key => !(autoSize && (key === 'grid_x' || key === 'grid_y')))
  return withSettings(config, pickBinSettings(base, keys))
}

/**
 * What a layer of defaults has to hold so that new bins start like this one.
 * `below` is what the layer builds on, `current` what it holds now.
 */
export function defaultsLikeBin(config: BinConfig, below: BinConfig, current: BinOverrides | null | undefined, autoSize = false): BinOverrides {
  const { text_labels: _textLabels, ...belowDefaults } = below
  const adopt = (from: BinConfig) => pickBinSettings(config, changedBinSettings(config, from, autoSize))
  const first = adopt(stackBinSettings(belowDefaults, current))
  // taking over a switch can bring back a setting it was hiding
  const second = adopt(stackBinSettings(belowDefaults, current, first))
  return binOverrides(stackBinSettings(belowDefaults, current, { ...first, ...second }), below)
}
