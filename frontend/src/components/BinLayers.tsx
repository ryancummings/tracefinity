'use client'

import Link from 'next/link'
import type { BinConfig, BinOverrides } from '@/types'
import { changedBinSettings, describeBinSettings, pickBinSettings } from '@/lib/binSettings'
import { settleBinConfig } from '@/lib/binDefaults'

interface Props {
  config: BinConfig
  base: BinConfig
  autoSize: boolean
  project: { id: string; name: string } | null
  // whether the project sets any defaults of its own
  fromProject: boolean
  onChange: (config: BinConfig) => void
  onSaveDefaults: (changes: BinOverrides) => void
}

/** How a bin differs from the defaults it started with, and which way to settle it. */
export function BinLayers({ config, base, autoSize, project, fromProject, onChange, onSaveDefaults }: Props) {
  const changed = changedBinSettings(config, base, autoSize)
  const changes = pickBinSettings(config, changed)

  return (
    <div className="pb-2.5">
      <p className="text-xs text-text-secondary">
        {changed.length === 0 ? 'Using ' : `${changed.length} changed from `}
        <Link href={project && fromProject ? `/projects/${project.id}` : '/settings#bins'} className="font-semibold text-accent hover:underline">
          {project && fromProject ? `${project.name} defaults` : 'your defaults'}
        </Link>
      </p>
      {changed.length > 0 && (
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={() => onSaveDefaults(changes)} title={`New bins will start with ${describeBinSettings(changes)}`} className="btn-secondary h-8 flex-1 px-2 text-xs">
            {project ? 'Save to project' : 'Save as defaults'}
          </button>
          <button
            type="button"
            onClick={() => onChange(settleBinConfig({ ...config, ...pickBinSettings(base, changed) }))}
            title="Put this bin's changed settings back to the defaults"
            className="btn-secondary h-8 flex-1 px-2 text-xs"
          >
            Reset this bin
          </button>
        </div>
      )}
    </div>
  )
}
