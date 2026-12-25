'use client'

import { createContext, useContext, useId, useState } from 'react'
import { ChevronDown, Info } from 'lucide-react'
import type { BinConfig, BinDefaults } from '@/types'
import { BinCrossSection } from '@/components/BinCrossSection'
import { NumericInput } from '@/components/NumericInput'
import { calcMaxCutoutDepth, createPartialBinsValues } from '@/lib/binDefaults'
import { changedBinSettings, formatBinSetting, restoreBinSetting } from '@/lib/binSettings'
import { maxGridUnitsForOtherAxis } from '@/lib/constants'
import { BED_SIZE_MAX_MM, BED_SIZE_MIN_MM } from '@/lib/settings'
import { clearsBinAbove, formatMm, rimUnitsToClear, roomAboveFace, type BinContents } from '@/lib/stacking'
import { cn, sliderFill } from '@/lib/utils'
import { ClassValue } from 'clsx'

export { calcMaxCutoutDepth } from '@/lib/binDefaults'

interface Props {
  config: BinConfig
  onChange: (config: BinConfig) => void
  autoSize?: boolean
  onAutoSizeChange?: (v: boolean) => void
  // the layer below: settings that differ from it are marked, with a way back
  base?: BinConfig
  // what that layer is called, such as "Your default"
  baseLabel?: string
  // what stands out of this bin, for stacking
  contents?: BinContents
  // defaults have no footprint of their own to switch cells off in
  forDefaults?: boolean
}

/** Whether another bin can stand on this one, and the lip that lets it. */
function StackingNote({ config, contents: { stickOut, toolsWithoutHeight }, onRaise }: {
  config: BinConfig
  contents: BinContents
  onRaise: (units: number) => void
}) {
  const unchecked = toolsWithoutHeight.length
  const blocked = stickOut !== null && !clearsBinAbove(config, stickOut.mm)
  const raiseTo = stickOut ? rimUnitsToClear(stickOut.mm) : null
  if (!stickOut && unchecked === 0) return null
  return (
    <div className="mb-2 space-y-1 text-xs">
      {blocked && (
        <div role="status" className="rounded bg-warning-soft px-2.5 py-2 text-warning">
          <p>
            {stickOut.is_label ? `The raised label “${stickOut.name}”` : stickOut.name} stands {formatMm(stickOut.mm)} above the top face. A bin on top has {formatMm(roomAboveFace(config))} of room.
          </p>
          {raiseTo !== null
            ? <button type="button" onClick={() => onRaise(raiseTo)} className="btn-secondary mt-2 h-8 w-full px-2 text-xs">Set Raise Lip to {raiseTo}u</button>
            : <p className="mt-1">Raise Lip cannot clear this. Use a deeper pocket, or keep this bin on top.</p>}
        </div>
      )}
      {!blocked && unchecked === 0 && <p className="text-text-secondary">Another bin can stand on this one.</p>}
      {unchecked > 0 && (
        <p className="text-text-secondary">
          {unchecked === 1 ? `${toolsWithoutHeight[0]} has` : `${unchecked} tools have`} no thickness yet, so stacking is not checked. Select a tool in the layout to add it.
        </p>
      )}
    </div>
  )
}

interface Layer {
  changed: Set<keyof BinDefaults>
  base?: BinConfig
  baseLabel: string
  restore: (key: keyof BinDefaults) => void
}

const LayerContext = createContext<Layer>({ changed: new Set(), baseLabel: '', restore: () => {} })

/** A label with an optional explanation that opens in the flow, so it works by touch. */
function SettingLabel({ label, help, open, onToggle, helpId }: {
  label: string
  help?: string
  open: boolean
  onToggle: () => void
  helpId: string
}) {
  if (!help) return <span className="text-xs">{label}</span>
  return (
    <span className="flex min-w-0 items-center text-xs">
      {label}
      <button
        type="button"
        aria-label={`About ${label}`}
        aria-expanded={open}
        aria-controls={helpId}
        onClick={onToggle}
        className="touch-target -my-2 inline-flex min-h-8 min-w-8 cursor-pointer items-center justify-center rounded text-text-muted hover:text-text-primary aria-expanded:text-accent"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
    </span>
  )
}

function SettingNotes({ help, open, helpId, setting }: { help?: string; open: boolean; helpId: string; setting?: keyof BinDefaults }) {
  const { changed, base, baseLabel, restore } = useContext(LayerContext)
  return (
    <>
      {help && open && <p id={helpId} className="w-full pb-2 text-2xs text-text-secondary">{help}</p>}
      {setting && base && changed.has(setting) && (
        <p className="flex w-full items-center gap-2 text-2xs text-text-secondary">
          <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent" />
          {baseLabel}: {formatBinSetting(setting, base[setting])}
          <button
            type="button"
            onClick={() => restore(setting)}
            className="min-h-6 cursor-pointer rounded font-semibold text-accent hover:underline coarse:min-h-11 coarse:px-2"
          >
            Use it
          </button>
        </p>
      )}
    </>
  )
}

function Toggle({ checked, onChange, label, help, disabled, setting }: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  help?: string
  disabled?: boolean
  setting?: keyof BinDefaults
}) {
  const [open, setOpen] = useState(false)
  const helpId = useId()
  return (
    <div className={disabled ? 'text-text-muted' : ''}>
      <div className="flex min-h-9 items-center justify-between gap-3 coarse:min-h-11">
        <SettingLabel label={label} help={help} open={open} onToggle={() => setOpen(!open)} helpId={helpId} />
        <button
          type="button"
          role="switch"
          aria-label={label}
          aria-checked={checked}
          disabled={disabled}
          onClick={() => onChange(!checked)}
          className="group flex flex-shrink-0 cursor-pointer items-center rounded-full disabled:cursor-not-allowed disabled:opacity-50 coarse:min-h-11"
        >
          <span className={`relative inline-flex h-6 w-10 items-center rounded-full border transition-colors ${
            checked ? 'border-accent bg-accent' : 'border-text-muted bg-elevated'
          }`}>
            <span
              className={`inline-block h-4 w-4 rounded-full transition-transform duration-150 ${
                checked ? 'translate-x-[19px] bg-on-accent' : 'translate-x-[3px] bg-text-muted'
              }`}
            />
          </span>
        </button>
      </div>
      <SettingNotes help={help} open={open} helpId={helpId} setting={setting} />
    </div>
  )
}

function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  help,
  onChange,
  disabled,
  setting,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  help?: string
  onChange: (v: number) => void
  disabled?: boolean
  setting?: keyof BinDefaults
}) {
  const [open, setOpen] = useState(false)
  const helpId = useId()
  return (
    <div role="group" aria-label={label} className={`py-1 ${disabled ? 'text-text-muted' : ''}`}>
    <div className="flex flex-wrap items-center gap-x-2">
      <div className="min-w-0 flex-1">
        <SettingLabel label={label} help={help} open={open} onToggle={() => setOpen(!open)} helpId={helpId} />
      </div>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const v = step >= 1 ? parseInt(e.target.value) : parseFloat(e.target.value)
          onChange(v)
        }}
        className="order-last w-full min-w-0 disabled:cursor-not-allowed disabled:opacity-40"
        style={sliderFill(value, min, max)}
      />
      <div className="flex items-center gap-1.5">
        <NumericInput
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={onChange}
          className="field h-8 w-16 px-2 text-right text-xs font-semibold tabular-nums disabled:border-transparent disabled:bg-elevated disabled:text-text-muted coarse:h-11"
        />
        {unit && <span className="w-5 text-2xs text-text-muted">{unit}</span>}
      </div>
    </div>
      <SettingNotes help={help} open={open} helpId={helpId} setting={setting} />
    </div>
  )
}

const CLOSED_KEY = 'tracefinity.binSettings.closed'
const CLOSED_AT_FIRST = ['Contrast insert', 'Printing']

function loadClosedGroups(): string[] {
  if (typeof window === 'undefined') return CLOSED_AT_FIRST
  try {
    const raw = window.localStorage.getItem(CLOSED_KEY)
    return raw ? JSON.parse(raw) : CLOSED_AT_FIRST
  } catch {
    return CLOSED_AT_FIRST
  }
}

/** A collapsible group. Closed, it still says what it holds. */
function Group({ title, summary, warn, children }: { title: string; summary: string; warn?: boolean; children: React.ReactNode }) {
  const [closed, setClosed] = useState(() => loadClosedGroups().includes(title))

  const toggle = () => {
    const next = !closed
    setClosed(next)
    try {
      const others = loadClosedGroups().filter(name => name !== title)
      window.localStorage.setItem(CLOSED_KEY, JSON.stringify(next ? [...others, title] : others))
    } catch {
      // storage can be unavailable; the group still toggles for this visit
    }
  }

  return (
    <section className="border-t border-border py-1.5">
      <h3>
        <button type="button" onClick={toggle} aria-expanded={!closed} className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded text-left coarse:min-h-11">
          <span className="flex-shrink-0 text-sm font-semibold">{title}</span>
          <span className={`min-w-0 flex-1 truncate text-right text-2xs tabular-nums ${warn ? 'font-semibold text-warning' : 'text-text-muted'}`}>
            {closed && summary}
          </span>
          <ChevronDown className={`h-4 w-4 flex-shrink-0 text-text-muted transition-transform duration-150 ${closed ? '-rotate-90' : ''}`} />
        </button>
      </h3>
      {!closed && <div className="pb-1.5">{children}</div>}
    </section>
  )
}

function RadioMatrix({ sizeX, sizeY, values, onChange }: { sizeX: number; sizeY: number; values: boolean[]; onChange: (v: boolean[]) => void }) {
  let containerClasses: ClassValue = "gap-1 p-1 mx-1 rounded-md w-1/3";
  if (sizeX > 1) containerClasses = "gap-1 p-1 mx-1 rounded-sm w-1/2";
  if (sizeX > 2) containerClasses = "gap-1 p-1 mx-1 rounded-sm";
  if (sizeX > 4) containerClasses = "gap-px p-0 mx-0 rounded-sm";

  return (
      <div className={cn("grid bg-base p-2 mx-2 rounded-md", containerClasses)} style={{ gridTemplateColumns: `repeat(${sizeX}, 1fr)`, gridTemplateRows: `repeat(${sizeY}, 1fr)` }}>
          {values.map((value, index) => (
              <button
                  key={index}
                  aria-label={`Cell ${(index % sizeX) + 1}, ${Math.floor(index / sizeX) + 1}`}
                  aria-pressed={value}
                  onClick={() => {
                      if (value && values.filter(Boolean).length <= 1) return;
                      onChange(values.map((v, i) => (i === index ? !v : v)));
                  }}
                  className={cn("w-full border-2 aspect-square min-w-3 cursor-pointer", value ? "bg-accent border-accent" : "bg-elevated border-border-subtle", sizeX > 4 ? "rounded-sm" : "rounded-sm")}
              ></button>
          ))}
      </div>
  );
}

function HintBanner({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-2xs mt-1 leading-tight text-warning">
      {children}
    </div>
  )
}

export function BinConfigurator({ config, onChange, autoSize, onAutoSizeChange, base, baseLabel = 'Default', contents, forDefaults }: Props) {
  function update(partial: Partial<BinConfig>) {
    onChange({ ...config, ...partial })
  }

  const maxCutoutDepth = calcMaxCutoutDepth(config.height_units)
  const binWidth = config.grid_x * 42
  const binDepth = config.grid_y * 42
  const needsSplit = config.bed_size > 0 && (binWidth > config.bed_size || binDepth > config.bed_size)
  const exportsSeparateParts = config.partial_bins && !config.partial_bins_connect && config.partial_bins_values.some((enabled) => !enabled);

  const layer: Layer = {
    changed: new Set(base ? changedBinSettings(config, base, autoSize) : []),
    base,
    baseLabel,
    restore: key => {
      if (base) onChange(restoreBinSetting(config, base, key))
    },
  }
  const usesMagnets = config.magnets && !config.half_grid_base

  return (
    <LayerContext.Provider value={layer}>
      <Group title="Size" summary={`${config.grid_x} \u00d7 ${config.grid_y} \u00d7 ${config.height_units} units${autoSize ? ', auto' : ''}`}>
      {onAutoSizeChange && (
        <Toggle
          label="Auto-size grid"
          help="Automatically fit grid to placed tools and keep them centred. Turn off to set grid size and tool positions manually."
          checked={!!autoSize}
          onChange={onAutoSizeChange}
        />
      )}

      <SliderRow
        label="Grid Width"
        setting="grid_x"
        help="Bin width in gridfinity units (42mm each). Half-unit increments (21mm) supported."
        value={config.grid_x}
        min={1}
        max={maxGridUnitsForOtherAxis(config.grid_y)}
        step={0.5}
        unit="u"
        onChange={(v) =>
          update({
              grid_x: v,
              partial_bins_values: createPartialBinsValues(v, config.grid_y),
          })
        }
        disabled={autoSize}
      />

      <SliderRow
        label="Grid Depth"
        setting="grid_y"
        help="Bin depth in gridfinity units (42mm each). Half-unit increments (21mm) supported."
        value={config.grid_y}
        min={1}
        max={maxGridUnitsForOtherAxis(config.grid_x)}
        step={0.5}
        unit="u"
        onChange={(v) =>
          update({
              grid_y: v,
              partial_bins_values: createPartialBinsValues(config.grid_x, v),
          })
        }
        disabled={autoSize}
      />

      <SliderRow
        label="Height"
        setting="height_units"
        help="Bin height in gridfinity units. Each unit is 7mm, including the base. The stacking lip and raised rim add height above this."
        value={config.height_units}
        min={1}
        max={20}
        unit="u"
        onChange={(v) => {
          const newMax = calcMaxCutoutDepth(v)
          update({ height_units: v, cutout_depth: Math.min(Math.max(5, config.cutout_depth), newMax) })
        }}
      />

      </Group>

      <Group title="Pockets" summary={`${config.cutout_depth} mm deep, ${config.cutout_clearance} mm clearance`}>
      <BinCrossSection config={config} stickOut={contents?.stickOut} />
      <SliderRow
        label="Cutout Depth"
        setting="cutout_depth"
        help={`How deep every tool sinks into the bin. You can set one tool deeper or shallower by selecting it in the layout. Max ${maxCutoutDepth.toFixed(2)}mm at ${config.height_units}u height.`}
        value={Math.min(Math.max(5, config.cutout_depth), maxCutoutDepth)}
        min={Math.min(5, maxCutoutDepth)}
        max={maxCutoutDepth}
        step={0.25}
        unit="mm"
        onChange={(v) => update({ cutout_depth: v })}
      />

      {maxCutoutDepth < 5 && (
        <HintBanner>A 1u bin leaves only 0.25mm for a pocket. Increase Height for a deeper cutout.</HintBanner>
      )}

      <SliderRow
        label="Clearance"
        setting="cutout_clearance"
        help="The gap left between a tool and its pocket on every side. Raise it if tools stick, lower it if they rattle."
        value={config.cutout_clearance}
        min={0}
        max={5}
        step={0.1}
        unit="mm"
        onChange={(v) => update({ cutout_clearance: v })}
      />

      <SliderRow
        label="Cutout Chamfer"
        setting="cutout_chamfer"
        help="Slopes the top edge of each pocket so tools slide in easily. 0 leaves a sharp edge."
        value={config.cutout_chamfer}
        min={0}
        max={3}
        step={0.1}
        unit="mm"
        onChange={(v) => update({ cutout_chamfer: v })}
      />

      </Group>

      <Group title="Base and lip" summary={`${usesMagnets ? 'Magnets' : 'No magnets'}, ${config.stacking_lip ? 'lip' : 'no lip'}`}>
        <Toggle
          checked={config.half_grid_base}
          onChange={(v) => update({ half_grid_base: v, ...(v ? { magnets: false } : {}) })}
          label="Half-grid base"
        setting="half_grid_base"
          help="Use 21mm half-grid cells on the baseplate instead of standard 42mm. Gives finer positioning on the baseplate."
        />
        <Toggle
          checked={config.magnets && !config.half_grid_base}
          onChange={(v) => update({ magnets: v })}
          label="Magnet holes"
        setting="magnets"
          help="Holes in the base for magnets. Keeps bins locked to the baseplate."
          disabled={config.half_grid_base}
        />
        {config.half_grid_base && (
          <p className="text-2xs text-text-muted mt-0.5 leading-tight pl-0.5">
            Magnet holes are not compatible with half-grid base cells
          </p>
        )}
        {config.magnets && !config.half_grid_base && (
          <div className="pl-4">
            <SliderRow
              label="Diameter"
        setting="magnet_diameter"
              value={config.magnet_diameter}
              min={3}
              max={10}
              step={0.5}
              unit="mm"
              onChange={(v) => update({ magnet_diameter: v })}
            />
            <SliderRow
              label="Depth"
        setting="magnet_depth"
              value={config.magnet_depth}
              min={1}
              max={5}
              step={0.1}
              unit="mm"
              onChange={(v) => update({ magnet_depth: v })}
            />
            <Toggle
              checked={config.magnet_corners_only}
              onChange={(v) => update({ magnet_corners_only: v })}
              label="Corners only"
        setting="magnet_corners_only"
              help="Only place magnet holes at the 4 outer corners of the bin."
            />
          </div>
        )}
        <Toggle
          checked={config.stacking_lip}
          onChange={(v) => {
            const newMax = calcMaxCutoutDepth(config.height_units)
            update({
              stacking_lip: v,
              rim_units: v ? config.rim_units : 0,
              cutout_depth: Math.min(Math.max(5, config.cutout_depth), newMax),
            })
          }}
          label="Stacking lip"
        setting="stacking_lip"
          help="Raised rim at the top so bins can stack securely on top of each other."
        />
        {config.stacking_lip && (
          <div className="pl-4">
            <SliderRow
              label="Raise Lip"
        setting="rim_units"
              help="Raises the walls and lip by this many 7mm units, so tools can stick out of their pockets and another bin still stacks on top."
              value={config.rim_units}
              min={0}
              max={10}
              unit="u"
              onChange={(v) => update({ rim_units: v })}
            />
            {contents && <StackingNote config={config} contents={contents} onRaise={rim_units => update({ rim_units })} />}
          </div>
        )}
      </Group>

      <Group title="Contrast insert" summary={config.insert_enabled ? `${config.insert_height} mm` : 'Off'}>
        <Toggle
          checked={config.insert_enabled}
          onChange={(v) => update({ insert_enabled: v })}
          label="Contrast Insert"
        setting="insert_enabled"
          help="A thin piece in a second colour for the bottom of each pocket, so an empty pocket stands out. Pockets are cut deeper to make room."
        />
        {config.insert_enabled && (
          <>
            <SliderRow
              label="Insert Height"
        setting="insert_height"
              help="Thickness of the insert in mm."
              value={config.insert_height}
              min={0.5}
              max={10}
              step={0.1}
              unit="mm"
              onChange={(v) => update({ insert_height: v })}
            />
            <SliderRow
              label="Insert Fit"
        setting="insert_clearance"
              help="Clearance shaved off the insert edges so it drops into the pocket."
              value={config.insert_clearance}
              min={0}
              max={1}
              step={0.05}
              unit="mm"
              onChange={(v) => update({ insert_clearance: v })}
            />
          </>
        )}
      </Group>

      <Group title="Printing" warn={needsSplit} summary={`${needsSplit ? 'Prints in pieces, ' : ''}${config.bed_size} mm bed${config.partial_bins ? ', partial' : ''}`}>
        <SliderRow
          label="Bed Size"
        setting="bed_size"
          help="The width your printer can print. Larger bins are split into pieces that fit."
          value={config.bed_size}
          min={BED_SIZE_MIN_MM}
          max={BED_SIZE_MAX_MM}
          step={1}
          unit="mm"
          onChange={(v) => update({ bed_size: v })}
        />
        {needsSplit && (
          <HintBanner>
            {binWidth > config.bed_size && `Width ${binWidth}mm exceeds bed`}
            {binWidth > config.bed_size && binDepth > config.bed_size && ' & '}
            {binDepth > config.bed_size && `Depth ${binDepth}mm exceeds bed`}
            {' \u2014 will be split'}
          </HintBanner>
        )}

          {!forDefaults && <Toggle
              checked={config.partial_bins}
              onChange={(v) =>
                  update({
                      partial_bins: v,
                      ...(!v ? { partial_bins_connect: false, partial_bins_retain_wall: false } : {}),
                  })
              }
              label="Partial Bins"
              help="Print only parts of the bin that are needed to hold the tools."
          />}
          {!forDefaults && config.partial_bins && (
              <div className="pl-4">
                  <RadioMatrix sizeX={Math.ceil(config.grid_x)} sizeY={Math.ceil(config.grid_y)} values={config.partial_bins_values} onChange={(v) => update({ partial_bins_values: v })} />
                  <Toggle
                      checked={config.partial_bins_connect}
                      onChange={(v) =>
                          update({
                              partial_bins_connect: v,
                              ...(!v ? { partial_bins_retain_wall: false } : {}),
                          })
                      }
                      label="Connect base"
                      help="Remove walls in disabled cells, bridge them with a thin base plate, and keep one connected print."
                  />
                  {config.partial_bins_connect && (
                      <Toggle
                          checked={config.partial_bins_retain_wall}
                          onChange={(v) => update({ partial_bins_retain_wall: v })}
                          label="Retain outer wall"
                          help="Keep the bin perimeter wall through disabled cells while still connecting them on the base."
                      />
                  )}
                  {exportsSeparateParts && <HintBanner>Disconnected pieces {"\u2014"} export includes a ZIP with one STL per part</HintBanner>}
              </div>
          )}
      </Group>
    </LayerContext.Provider>
  )
}
