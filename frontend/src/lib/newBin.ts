// the bin that was just made, so its page can say what is missing the first time it opens
let newBinId: string | null = null

export function markNewBin(id: string): void {
  newBinId = id
}

/** Whether this bin was just made. True once. */
export function takeNewBin(id: string): boolean {
  const isNew = newBinId === id
  if (isNew) newBinId = null
  return isNew
}
