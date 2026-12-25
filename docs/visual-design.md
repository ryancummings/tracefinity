# Visual design

How the interface looks and is laid out. [DESIGN.md](../DESIGN.md) covers
engineering decisions and [PRODUCT.md](../PRODUCT.md) says who the interface is
for. Values live in `frontend/src/app/globals.css` (tokens and component
classes) and `frontend/tailwind.config.js` (names for them); this page explains
how to use them.

## Idea

The model is two-layer tool foam: a charcoal slab with a bright layer under it
that shows wherever a tool has been cut out. A traced tool always appears as
its own photo sitting in a green pocket on charcoal, on cards, lists and bins
(`ToolPocket` and `BinFoam`). Everything around the pockets stays plain.

## Colour

| Token | Use |
|-|-|
| `pocket`, `foam` | Tool cutouts and the slab they sit in. Dark in both themes. |
| `accent` | Primary buttons, selection, focus, slider fill |
| `danger`, `warning`, `success`, `info` | State only, each with `-soft` and `-line` partners |
| `base`, `surface`, `elevated`, `inset` | Page, panels, quiet fills, wells |
| `canvas-*` | Outlines and handles drawn over a photo or a grid |

- Use a token, never a palette class such as `text-red-400` or a hex value in a
  component. Both themes then follow.
- Keep body text at 4.5:1 or better in both themes. `text-muted` is the
  lightest text colour allowed.
- Never show a state by colour alone. Pair it with words or an icon.
- Opacity modifiers such as `bg-border/50` do nothing on these tokens, because
  they are CSS variables.

## Type

Atkinson Hyperlegible Next, bundled with the app so it works offline. Its
digits are easy to tell apart, which matters in a tool full of millimetres. Use
`tabular-nums` for sizes. The smallest size is 12px (`text-2xs`). The 1rem size
is `text-md`; `text-base` would clash with the `base` colour.

## Components

- `btn-primary` for the one main action in view, `btn-secondary` for the rest,
  `btn-icon` for icon-only actions. Every icon button needs an `aria-label`.
- `chip` with `aria-pressed` for filters, `field` for inputs, `panel` for a
  grouped area, `card` for something that opens.
- Do not put cards inside cards. Separate groups with space or a rule.
- Range sliders need `style={sliderFill(value, min, max)}` to draw their fill.
- Sizes are written `171 × 74 mm` and `3 × 6 units`.

## Layout

- Editors fill the window: a top bar with the way back, name, save state and
  main action, then settings on the left and the canvas beside them.
- On a phone the canvas or photo comes first and controls go below it. The bin
  editor uses bottom tabs. The main action never scrolls out of reach.
- With a touch pointer, targets are at least 44px and inputs use 16px text, so
  iOS does not zoom. `coarse:` is the Tailwind variant for this.
- `useTouchDrag` lets one finger drag anything a mouse can in an SVG canvas.

## Motion

Transitions take 150 to 250 ms and only explain a change of state. Reduced
motion turns them off.
