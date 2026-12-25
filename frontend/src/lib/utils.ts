import type React from 'react'
import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Fills a range input's track up to its thumb. The track is styled in globals.css. */
export function sliderFill(value: number, min: number, max: number) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0
  return { '--slider-pct': `${pct}%` } as React.CSSProperties
}
