# STL Generation

## How it works

STL generation uses manifold3d (mesh booleans, 10-100x faster than OCCT B-rep). The gridfinity shell is constructed from first principles using `CrossSection` extrusions and `batch_boolean` operations. Polygon cutouts, finger holes, magnet holes and text labels are subtracted from the bin body in one pass. Filleted rectangle cutouts use a full-depth rounded-bottom cutter profile with a dynamic fillet radius clamped by both one-third of the rectangle width and half the pocket depth. The fillets round the floor into the two side walls along the rectangle's height, so the opening is the full rectangle; the editors draw that rectangle with dashed lines where the flat floor starts. Sphere (circle) cutouts always open to the drawn diameter: a pocket at least as deep as the radius is a hemisphere, which stops at the radius (use the cylinder for deeper holes), and a shallower pocket is the spherical cap of exactly that width and depth. Finger scoops keep the saved radius along straight walls and bevel inward only near the flat floor. The bevel removes at most 30% of the opening radius and is limited by pocket depth.

## Two depths in one pocket

`PlacedTool.depth_split` divides a pocket with a straight line. It is stored relative to the tool (an angle in the tool's own frame and a 0-1 position along the outline), so code that moves, rotates or resizes a placement does not have to touch it. `DepthDivider.from_split` turns it into a line in layout mm from the raw outline; `frontend/src/lib/depthSplit.ts` mirrors that for the editor. The step is taken out of a single full-depth cutter. Joining a shallow and a deep cutter leaves walls that almost line up and exports with cracks.

## Shaped pocket floors

`Tool.shape` holds the tool's underside, either as a grid of heights measured from a 3D model or as a side profile. Placements find it through `tool_id`, as they do `smoothed`, so a bin never holds a copy. A placement can turn it off with `shaped_floor`, and `depth_split` takes its place.

The pocket is still a straight cutter through the outline, so its walls and the outline's accuracy do not depend on the shape. `_shaped_floor_block` leaves a block standing in it, whose top is the pocket floor raised by the tool's underside. Nothing hangs over the tool, so it always lifts straight out. At each place the block takes the lowest underside within the clearance plus half a grid step, so the tool can shift by the clearance without catching. The full pocket depth is where the tool rests lowest; anything that reads a pocket's depth (cutouts, text, bevels) must ask for the depth at that place.

With a shaped floor the body is simplified by 0.003 mm before export. The many small faces next to the walls otherwise leave tiny cracks in the mesh once a bevel is added.

## Finger grips

A cutout whose `shape` is `pinch` or `lift` is a grip. Its `x` and `y` only say which part of the edge it belongs to: `resolve_grip` moves them to the nearest point of the raw outline every time, so a grip follows the outline without being updated. `width` runs along the edge and `height` is the room outward. The direction outward comes from the whole stretch of edge the grip covers, because one traced segment can point anywhere.

- A pinch cuts a pad on each side and never under the tool. Its depth is the pocket's at that place, and at least 10 mm.
- A lift reaches 8 mm under the edge and goes 8 mm deeper than the pocket at that place.

`depth_override` replaces the automatic depth. Both kinds are limited to the deepest pocket the bin allows and clipped to the bin interior, unlike the other cutouts. A bin with grips gets the same 0.003 mm simplification as one with a shaped floor.

Suggested spots are chosen by `services/grip_suggestions.py` for a bin made from tools, and by `frontend/src/lib/gripSuggestions.ts` in the editors. `backend/tests/fixtures/grip_suggestions.json` checks that they agree. Each tries both kinds of grip along the outline, drops every spot where no finger fits, and ranks the rest by balance, the tool's thickness, and the extra grid cells a spot needs. A suggestion is saved as an ordinary grip, so the generator does not know about them. The grip a tool starts with is saved on the placement (`bin_override`), not on the library tool: a hole on the library tool is copied into every bin that holds it, older ones included.

A bin's `finger_slots` are grips shared by a row of tools. A slot is saved as the placements it serves (`tool_ids`), the axis it runs along and its middle on the other axis (`at`). `resolve_slot` in `services/finger_slots.py` works out its length from the outlines every time, so it follows the tools. Any other tool it crosses counts too. It is as deep as the deepest pocket it crosses and at least 10 mm, or 8 mm deeper than that pocket when every tool reaches at least 8 mm past both sides of the slot. Without that, a short tool would tip into it. A slot is clipped and beveled like a grip. `frontend/src/lib/fingerSlots.ts` mirrors it, and also finds the place for a new slot and spaces the tools out. `backend/tests/fixtures/finger_slots.json` holds the shared cases.

`services/grips.py` and `frontend/src/lib/grips.ts` must agree, or the editor shows a grip the generator does not cut. `backend/tests/fixtures/grips.json` holds cases that both test suites check.

## Pocket bevels

`cutout_chamfer` cuts a 45-degree bevel. `_bevel_cutter` lofts through the pocket outline offset in 0.25mm steps, so the bevel has the same width along every edge. Do not go back to `scale_top` for outlines: it widens edges in proportion to their distance from the centre. Scaling is exact only for the centred, axis-aligned cutout shapes, which are rotated afterwards. The bevel is limited to 1mm less than the pocket depth (the shallower one, if there are two) and stops at the bin interior, so it cannot thin the wall.

## Generation concurrency

STL generation has no concurrency limit by default. Set
`STL_GENERATION_CONCURRENCY` to a positive integer to cap simultaneous jobs
within the backend process and reduce peak CPU and memory use. Cached results
do not consume a generation slot. When every slot is occupied, a request waits
up to 5 seconds; if no slot becomes available, the API returns `503 Service
Unavailable` with `Retry-After: 5`.

The limit is per process, not shared across processes or replicas. Tracefinity
currently runs as a single backend process, so a value of `1` serializes STL
generation for the standard deployment.

Cached generation keys include `STL_GEOMETRY_VERSION` from the generator. Bump
it when geometry rules change so existing bins and sessions regenerate their
previews and exports on the next generation request.

## Export retention

Generated exports are regenerable from the stored polygons and bin config, so
they are not kept indefinitely. A background sweep runs every 15 minutes and
deletes export files older than `STL_RETENTION_HOURS` (default 24). Set it to
`0` to keep exports forever.

The sweep only removes files directly inside each user's `outputs/` directory
with an export suffix: `.stl`, `.3mf`, `.zip`, and the `.hash` cache marker.
Photos, traces, tools, bins, projects, and session data are never touched.

Opening a bin page re-requests generation, which either refreshes the existing
files (cache hit, which also resets their retention clock) or rebuilds them
from saved state. The bin page's export buttons also recover on demand: a
download that finds its file purged regenerates the bin and retries. Trace
pages never request generation, so a purged session-flow export stays gone
until generation is requested again. A purged export endpoint returns `404`
with `<artefact> expired; regenerate the bin` when a prior generation is on
record, and `<artefact> not found` otherwise.

## Z-Axis Reference Heights

- **Base top**: 4.75mm (three tapered layers: 2.15 + 1.8 + 0.8). Infill starts here.
- **Wall top (floor face)**: `height_units * 7`. Infill stops here; cutouts pocket down from here.
- **Raised rim**: with `rim_units > 0`, a hollow perimeter collar extends the wall from the floor face up by `rim_units * 7`mm, leaving the interior open. The stacking lip rides on top of the collar.
- **Lip base**: `height_units * 7 + rim_units * 7` (= wall top when `rim_units == 0`).
- **Stacking lip top**: lip base + 4.4mm (d0=1.9 + d1=1.8 + d2=0.7). Do NOT use bounding box max Z.
- **Maximum pocket depth**: `height_units * 7 - 4.75 - 2`mm, preserving the base and a 2mm floor. The lip and raised rim do not reduce this. At 1u the physical maximum is 0.25mm and takes precedence over the usual 5mm minimum, including for per-cutout overrides and insert allowances.
- **Pocket extrude margin**: 0.01mm epsilon for boolean cleanliness.

## Gridfinity Constants

```
GRID_UNIT = 42.0mm
HALF_GRID_UNIT = 21.0mm
HEIGHT_UNIT = 7.0mm
BASE_HEIGHT = 4.75mm (three tapered layers: 2.15 + 1.8 + 0.8)
STACKING_LIP = 4.4mm (above wall top: 1.9 + 1.8 + 0.7)
CORNER_RADIUS = 3.75mm
MAGNET_DIAMETER = 6.0mm
MAGNET_DEPTH = 2.4mm
MAGNET_SPACING = 26mm (centre-to-centre, 4 per cell)
```

## Half-grid support

Bin dimensions accept 0.5-unit increments (e.g. 3.5x2.5 = 147x105mm). Half-unit trailing cells use 21mm base units. `half_grid_base` generates all base cells at 21mm for finer baseplate positioning. Magnets are placed only on full 42mm cells.

## Partial bins

Optional per-cell shell trimming controlled by `partial_bins`, `partial_bins_values`, `partial_bins_connect`, and `partial_bins_retain_wall` on `BinParams` / `GenerateRequest`. The shell is always built for the full grid first; partial-bin logic runs after lip features and before pocket/magnet/text cutters.

### Cell mask

- `partial_bins_values` is a row-major boolean array of length `ceil(grid_x) * ceil(grid_y)`, matching the UI matrix (row 0 = top). Fractional grid sizes use the same ceil counts as half-grid support.
- `_cell_enabled(ix, iy)` returns true when partial bins is off, or when the mask entry is true.
- At least one cell must stay enabled; the API rejects an all-false mask.

### Cut mode (`partial_bins_connect = false`)

Disabled cells are removed with full-height 42×42mm cutters (`_make_disabled_cell_cutters`) from below the bin top through the base. Adjacent enabled cells that share an edge stay one connected manifold volume; separated islands are exported individually (see below). Bed splitting uses the bounding span of **enabled** cells only (`_effective_grid_span`).

### Connect mode (`partial_bins_connect = true`)

Disabled cells keep base geometry but lose walls and lip above `BASE_HEIGHT`:

1. **Wall cutters** (`_make_connect_mode_cell_cutters`) subtract everything from `BASE_HEIGHT` up to the bin top in each disabled cell.
2. **Stability plates** (`_make_connect_mode_stability_plates`) add a 5.8mm floor bridge (`PARTIAL_BIN_CONNECT_PLATE_MM = 6.0 - 0.2`) at `z = BASE_HEIGHT` across each disabled region. Plates extend half a grid unit into neighbouring enabled cells for adhesion.

**Retain outer wall** (`partial_bins_retain_wall`, only valid with connect mode): wall cutters are inset from the bin perimeter by `LIP_D0 + LIP_D2` (~2.6mm) so the outer shell strip survives through disabled edge cells.

Magnet holes use `_cell_retains_base`: holes are placed in enabled cells **and** in disabled cells that still have connect-base geometry, so magnets can sit under bridged regions.

Bed splitting uses the **full** `grid_x` / `grid_y` footprint when connect mode is on, because the printed part spans the entire grid.

### Export and splitting

`export_split_parts` chooses the export path:

1. **Disconnected partial bins** (partial bins on, connect off, at least one disabled cell): `export_separated_parts` decomposes the finished manifold into one STL per connected volume, packaged as a ZIP alongside the merged STL.
2. **Bed-size split** (otherwise, when `bed_size > 0` and the diagonal-fit check fails): `split_bin` cuts along grid planes as for a normal oversized bin.

### Text labels

Labels are generated on a single floor chosen from the label centre: the floor of the
pocket the centre is in, at that tool's own depth, or `wall_top_z` on the bin surface and on
islands inside an outline. Where pockets overlap, the deepest one sets the floor.
When partial bins disable a cell, labels in that cell are skipped entirely.

## Base geometry (per cell, reverse-engineered from gridfinity-build123d)

Layer dimensions at key z-heights for a 1x1 cell (outer polygon half-widths):

| z (mm) | outer half-width | notes |
|--------|-----------------|-------|
| 0      | 17.8            | bottom of base, taper start |
| 0.8    | 18.6            | straight section start |
| 2.6    | 18.6            | straight section end |
| 4.75   | 20.75           | wall top of base |

For NxM bins multiply grid centres by `(ix - (N-1)/2) * 42`.

## Bin Auto-Sizing

```
inset = max(wall_thickness, 2.6 if stacking_lip else 0)
grid_units = ceil((tool_dimension + 2*inset + 2*clearance + 0.5) / 42)
```

`tool_dimension` covers the outlines, their finger grips and the finger slots. Other cutouts are left
out, so that bins made before grips keep their size.

Half-grid bins round up to the next 0.5 unit instead. Creation, browser
auto-size, and adding tools reserve the same wall/lip inset used by pocket
clipping. With the stacking lip enabled, an 80 mm tool at 0.1 mm clearance
needs 3 whole units (2.5 with half-grid): a 2-unit bin has only 78.3 mm of
usable interior and would shorten its cavity. Without the lip and with
1.6 mm walls, that tool fits in 2 units.

Each axis is limited to 25 grid units and the footprint to
`ceil(grid_x) * ceil(grid_y) <= 100`. The footprint limit bounds geometry
generation cost while still allowing long, narrow bins. Auto-size reports the
required dimensions rather than silently shrinking layouts that exceed either
limit.

## Bin Splitting

Large bins are split along grid boundaries using manifold3d `split_by_plane`. Diagonal fit check: `(W + H) / sqrt(2) <= bed_size`. Split parts exported as ZIP.

The full bin manifold is generated before splitting, so bed size controls the
exported piece size rather than the maximum logical bin size or generation
resource use.

With partial bins in cut mode, separated islands are exported via `decompose` instead of plane cuts when connect mode is off. With connect mode on, bed splitting measures against the full grid size. See **Partial bins** above.

## 3MF Export

Embossed text labels produce a separate body for multi-colour printing. Both bin body and text body are exported as separate objects in the 3MF. Uses trimesh for export. Only generated when embossed labels exist.
