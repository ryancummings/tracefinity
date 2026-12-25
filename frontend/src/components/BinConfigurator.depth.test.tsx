// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { BinConfigurator } from './BinConfigurator'
import { FACTORY_BIN_CONFIG } from '@/lib/binDefaults'

afterEach(cleanup)
beforeEach(() => { localStorage.clear(); localStorage.setItem('theme', 'dark') })

const numberField = (label: string) => within(screen.getByRole('group', { name: label })).getByRole('spinbutton')

describe('bin depth controls', () => {
  it.each([[2, 7, 7.25], [3, 14, 14.25]])('keeps the requested depth when enabling the lip at %iu', (height, depth, maximum) => {
    const onChange = vi.fn()
    render(<BinConfigurator config={{ ...FACTORY_BIN_CONFIG, height_units: height, cutout_depth: depth, stacking_lip: false }} onChange={onChange} />)
    expect(numberField('Cutout Depth').getAttribute('max')).toBe(String(maximum))
    fireEvent.click(screen.getByRole('switch', { name: 'Stacking lip' }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ stacking_lip: true, cutout_depth: depth }))
  })

  it('accepts the full quarter-millimetre maximum', () => {
    const onChange = vi.fn()
    render(<BinConfigurator config={{ ...FACTORY_BIN_CONFIG, height_units: 2, cutout_depth: 7 }} onChange={onChange} />)
    const depth = numberField('Cutout Depth')
    fireEvent.change(depth, { target: { value: '7.25' } })
    fireEvent.blur(depth)
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ cutout_depth: 7.25 }))
  })

  it('clamps a height reduction to the safe shallow depth and explains the limit', () => {
    const onChange = vi.fn()
    const { rerender } = render(<BinConfigurator config={FACTORY_BIN_CONFIG} onChange={onChange} />)
    const height = numberField('Height')
    fireEvent.change(height, { target: { value: '1' } })
    fireEvent.blur(height)
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ height_units: 1, cutout_depth: 0.25 }))
    rerender(<BinConfigurator config={onChange.mock.lastCall![0]} onChange={onChange} />)
    const depth = numberField('Cutout Depth')
    expect(depth.getAttribute('min')).toBe('0.25')
    expect(depth.getAttribute('max')).toBe('0.25')
    expect(screen.getByText(/A 1u bin leaves only 0.25mm/)).toBeTruthy()
    fireEvent.change(height, { target: { value: '2' } })
    fireEvent.blur(height)
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ height_units: 2, cutout_depth: 5 }))
  })
})

describe('settings against the defaults they start from', () => {
  const base = { ...FACTORY_BIN_CONFIG, cutout_clearance: 0.6 }

  it('marks only a changed setting and puts it back', () => {
    const onChange = vi.fn()
    render(<BinConfigurator config={{ ...base, cutout_clearance: 1.2 }} base={base} baseLabel="Your default" onChange={onChange} />)
    expect(screen.getByText(/Your default: 0.6 mm/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Use it' }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ cutout_clearance: 0.6 }))
  })

  it('does not call an auto-sized grid a change', () => {
    render(<BinConfigurator config={{ ...base, grid_x: 5 }} base={base} autoSize onChange={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Use it' })).toBeNull()
  })

  it('says what a closed group holds and remembers that it was opened', () => {
    const { unmount } = render(<BinConfigurator config={{ ...base, grid_x: 8 }} onChange={vi.fn()} />)
    const printing = screen.getByRole('button', { name: /Printing/ })
    expect(printing.textContent).toContain('Prints in pieces, 256 mm bed')
    fireEvent.click(printing)
    unmount()
    render(<BinConfigurator config={base} onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Printing/ }).getAttribute('aria-expanded')).toBe('true')
  })

  it('opens an explanation by tap', () => {
    render(<BinConfigurator config={base} onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'About Clearance' }))
    expect(screen.getByText(/The gap left between a tool and its pocket/)).toBeTruthy()
  })
})
