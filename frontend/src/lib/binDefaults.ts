import type { BinConfig, BinDefaults, BinOverrides } from '@/types'
import { getSettings, saveSettings } from './settings'

export function createPartialBinsValues(gridX: number, gridY: number): boolean[] {
  return Array(Math.ceil(gridX) * Math.ceil(gridY)).fill(true);
}

export const FACTORY_BIN_CONFIG: BinConfig = {
  grid_x: 2,
  grid_y: 2,
  height_units: 4,
  magnets: true,
  magnet_diameter: 6.0,
  magnet_depth: 2.4,
  magnet_corners_only: false,
  stacking_lip: true,
  rim_units: 0,
  wall_thickness: 1.6,
  cutout_depth: 20,
  cutout_clearance: 1.0,
  cutout_chamfer: 0,
  insert_enabled: false,
  insert_height: 1.0,
  insert_clearance: 0.2,
  half_grid_base: false,
  partial_bins: false,
  partial_bins_values: createPartialBinsValues(2, 2),
  partial_bins_connect: false,
  partial_bins_retain_wall: false,
  bed_size: 256,
  text_labels: [],
}

export function buildBinConfig(overrides: Partial<BinDefaults> | null = null): BinConfig {
  const merged = {
      ...FACTORY_BIN_CONFIG,
      ...(overrides || {}),
      text_labels: [] as BinConfig["text_labels"],
  };
  const expectedLength = Math.ceil(merged.grid_x) * Math.ceil(merged.grid_y);
  if (!merged.partial_bins_values || merged.partial_bins_values.length !== expectedLength) {
      merged.partial_bins_values = createPartialBinsValues(merged.grid_x, merged.grid_y);
  }
  return merged;
}

export const GF_HEIGHT_UNIT = 7.0
export const GF_BASE_HEIGHT = 4.75
export const MIN_CUTOUT_DEPTH = 5
// Match generate_bin: the lip and raised rim sit above the pocket surface.
export function calcMaxCutoutDepth(heightUnits: number): number {
  return heightUnits * GF_HEIGHT_UNIT - GF_BASE_HEIGHT - 2
}

export function binDefaultsFromConfig(config: Partial<BinConfig>): BinDefaults {
  const { text_labels: _textLabels, ...defaults } = buildBinConfig(config)
  return defaults
}

/** Built-in values with each layer applied in order; later layers win. */
export function stackBinSettings(...layers: (BinOverrides | null | undefined)[]): BinConfig {
  return settleBinConfig(buildBinConfig(Object.assign({}, ...layers) as BinOverrides))
}

/** Settles settings that depend on each other, as the editor's own controls do. */
export function settleBinConfig(config: BinConfig): BinConfig {
  const max = calcMaxCutoutDepth(config.height_units)
  return {
    ...config,
    cutout_depth: Math.min(Math.max(MIN_CUTOUT_DEPTH, config.cutout_depth), max),
    magnets: config.magnets && !config.half_grid_base,
    rim_units: config.stacking_lip ? config.rim_units : 0,
  }
}

function same(a: unknown, b: unknown): boolean {
  return Array.isArray(a) ? JSON.stringify(a) === JSON.stringify(b) : a === b
}

// a cell pattern fits one bin's footprint, so it is never a default
const ONE_BIN_ONLY: (keyof BinDefaults)[] = [
  'partial_bins', 'partial_bins_values', 'partial_bins_connect', 'partial_bins_retain_wall',
]

/** What a layer has to hold to turn `base` into `config`. */
export function binOverrides(config: BinConfig, base: BinConfig): BinOverrides {
  const keys = (Object.keys(FACTORY_BIN_CONFIG) as (keyof BinConfig)[])
    .filter((key): key is keyof BinDefaults => key !== 'text_labels')
    .filter(key => !ONE_BIN_ONLY.includes(key) && !same(config[key], base[key]))
  return Object.fromEntries(keys.map(key => [key, config[key]]))
}

export function getDefaultBinConfig(): BinConfig {
  return stackBinSettings(getSettings().binDefaults)
}

export function getDefaultBinDefaults(): BinDefaults {
  return binDefaultsFromConfig(getDefaultBinConfig())
}

export function saveDefaultBinConfig(config: BinConfig): BinDefaults {
  saveSettings({ binDefaults: binOverrides(config, FACTORY_BIN_CONFIG) })
  return binDefaultsFromConfig(config)
}

export function resetDefaultBinConfig(): BinConfig {
  saveSettings({ binDefaults: undefined })
  return buildBinConfig()
}
