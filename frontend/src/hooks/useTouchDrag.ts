import { useEffect } from 'react'
import type { RefObject } from 'react'

const DRAG_THRESHOLD_PX = 4

function mouse(type: string, touch: Touch, buttons: number) {
  return new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: touch.clientX,
    clientY: touch.clientY,
    buttons,
  })
}

/**
 * Lets one finger drag whatever a mouse can drag in an editor canvas. Browsers
 * turn a tap into mouse events but not a drag, so the drag is replayed as one.
 * Taps are left to the browser, and the press starts only once the finger has
 * moved, so neither is handled twice. Turn it off for a mode that already
 * handles touch through pointer events.
 */
export function useTouchDrag(ref: RefObject<Element | null>, enabled = true) {
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return

    let start: Touch | null = null
    let dragging = false

    const end = (touch: Touch | null) => {
      if (dragging && touch) window.dispatchEvent(mouse('mouseup', touch, 0))
      start = null
      dragging = false
    }

    const onStart = (event: Event) => {
      const { touches } = event as TouchEvent
      // a second finger ends the drag where the first one left it
      if (touches.length > 1) return end(start)
      start = touches[0]
    }

    const onMove = (event: Event) => {
      const touch = (event as TouchEvent).touches[0]
      if (!start || !touch) return
      if (!dragging) {
        if (Math.hypot(touch.clientX - start.clientX, touch.clientY - start.clientY) < DRAG_THRESHOLD_PX) return
        dragging = true
        start.target.dispatchEvent(mouse('mousedown', start, 1))
      }
      event.preventDefault()
      window.dispatchEvent(mouse('mousemove', touch, 1))
    }

    const onEnd = (event: Event) => end((event as TouchEvent).changedTouches[0])

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
    }
  }, [ref, enabled])
}
