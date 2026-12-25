import type { BinConfig, BinDefaults, BinOverrides } from '@/types'
import { binOverrides, settleBinConfig } from './binDefaults'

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
  if (key === 'rim_units') return config.stacking_lip || base.stacking_lip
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
