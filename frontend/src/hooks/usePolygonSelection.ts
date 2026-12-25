import { useCallback, useMemo, useState } from 'react'

// Everything traced or drawn is chosen until it is taken out, so a photo saves
// all its tools by default. Remembering what was left out, rather than what was
// chosen, also keeps new outlines from a split, merge or re-trace in the set.
export function usePolygonSelection(
  polygons: readonly { id: string }[],
): [Set<string>, (next: Set<string>) => void] {
  const [leftOut, setLeftOut] = useState<Set<string>>(new Set())

  // the same set while the outlines are only being edited, so consumers holding
  // it in an effect dependency do not re-run on every drag
  const ids = polygons.map(p => p.id).join('\n')
  const selected = useMemo(
    () => new Set(ids ? ids.split('\n').filter(id => !leftOut.has(id)) : []),
    [ids, leftOut],
  )

  const setSelected = useCallback((next: Set<string>) => {
    setLeftOut(new Set(ids ? ids.split('\n').filter(id => !next.has(id)) : []))
  }, [ids])

  return [selected, setSelected]
}
