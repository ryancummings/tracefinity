import { describe, expect, it } from 'vitest'
import type { BinConfig, BinDefaults } from '@/types'
import { buildBinConfig, FACTORY_BIN_CONFIG, settleBinConfig, stackBinSettings } from './binDefaults'
import {
  BIN_SETTING_LABELS, changedBinSettings, defaultsLikeBin, resetBinSettings, restoreBinSetting,
} from './binSettings'
import { MAX_GRID_CELLS } from './constants'

const BASE = stackBinSettings({ rim_units: 1, insert_enabled: true })

// one edit per control, as the panel makes it
const EDITS: Partial<BinDefaults>[] = [
  { grid_x: 5 }, { grid_y: 5 }, { height_units: 2 }, { height_units: 8 }, { cutout_depth: 10 },
  { cutout_clearance: 2 }, { cutout_chamfer: 1 }, { half_grid_base: true, magnets: false }, { magnets: false },
  { magnet_diameter: 8 }, { magnet_depth: 3 }, { magnet_corners_only: true }, { stacking_lip: false },
  { rim_units: 3 }, { insert_enabled: false }, { insert_height: 2 }, { insert_clearance: 0.4 }, { bed_size: 180 },
]

function edited(...edits: Partial<BinDefaults>[]): BinConfig {
  return settleBinConfig(Object.assign({}, BASE, ...edits))
}

describe('going back to the defaults', () => {
  it('has an edit for every setting in the panel', () => {
    expect(new Set(EDITS.flatMap(Object.keys))).toEqual(new Set(Object.keys(BIN_SETTING_LABELS)))
  })

  it('resets every pair of edits completely', () => {
    for (const first of EDITS) {
      for (const second of EDITS) expect(resetBinSettings(edited(first, second), BASE)).toEqual(BASE)
    }
  })

  it('undoes each marked setting with one click, and all of them one by one', () => {
    for (const first of EDITS) {
      for (const second of EDITS) {
        let config = edited(first, second)
        for (let key = changedBinSettings(config, BASE)[0]; key; key = changedBinSettings(config, BASE)[0]) {
          config = restoreBinSetting(config, BASE, key)
          expect(changedBinSettings(config, BASE), `${key} after ${JSON.stringify([first, second])}`).not.toContain(key)
        }
      }
    }
  })

  it('brings back magnet holes and the raised lip with the switch that cleared them', () => {
    expect(restoreBinSetting(edited({ half_grid_base: true, magnets: false }), BASE, 'half_grid_base').magnets).toBe(true)
    expect(restoreBinSetting(edited({ stacking_lip: false }), BASE, 'stacking_lip').rim_units).toBe(1)
  })

  it('shrinks the other side when a default width needs the room', () => {
    const base = stackBinSettings({ grid_x: 10 })
    const next = restoreBinSetting(buildBinConfig({ grid_x: 5, grid_y: 20 }), base, 'grid_x')
    expect([next.grid_x, next.grid_y]).toEqual([10, 10])
    expect(next.partial_bins_values).toHaveLength(MAX_GRID_CELLS)
  })

  it('starts a new cell pattern when the footprint turns', () => {
    const config = { ...buildBinConfig({ grid_x: 1, grid_y: 4 }), partial_bins: true, partial_bins_values: [false, true, true, true] }
    expect(resetBinSettings(config, stackBinSettings({ grid_x: 4, grid_y: 1 })).partial_bins_values).toEqual([true, true, true, true])
  })

  it('keeps the size and labels of an auto-sized bin', () => {
    const label = { id: 'l' } as BinConfig['text_labels'][number]
    const next = resetBinSettings({ ...edited({ grid_x: 5, bed_size: 180 }), text_labels: [label] }, BASE, true)
    expect(next).toMatchObject({ grid_x: 5, bed_size: 256, text_labels: [label] })
  })
})

describe('saving a bin as defaults', () => {
  it('leaves nothing changed, for every pair of edits', () => {
    const user = stackBinSettings({ height_units: 3 })
    const project = { half_grid_base: true, height_units: 2, stacking_lip: false }
    for (const first of EDITS) {
      for (const second of EDITS) {
        const config = edited(first, second)
        for (const [below, current] of [[FACTORY_BIN_CONFIG, { rim_units: 2 }], [user, project]] as const) {
          const saved = defaultsLikeBin(config, below, current)
          const { text_labels: _labels, ...layer } = below
          expect(changedBinSettings(config, stackBinSettings(layer, saved))).toEqual([])
        }
      }
    }
  })

  it('drops a project setting that matches the defaults below it again', () => {
    expect(defaultsLikeBin(FACTORY_BIN_CONFIG, FACTORY_BIN_CONFIG, { height_units: 6 })).toEqual({})
  })
})
