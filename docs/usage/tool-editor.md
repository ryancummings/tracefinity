# Tool Editor

Open the editor by clicking a tool in your library. The toolbar controls what happens when you click or drag on the canvas.

## Editing modes

**Select**: drag points, grips and cutouts to reposition them.

**Add point**: click on an edge to insert a new point.

**Remove**: click a point to delete it. Disabled when the shape has 3 or fewer points.

**Fill in**: only appears when the tool has interior rings (donut shapes). Click a ring to fill it solid.

## Grips and cutouts

The **Grip or cutout** menu adds finger grips and plain pockets. New sizes come from the Settings page.

| Type | Default size | Shape |
|-|-|-|
| Pinch | 26 x 18mm | Finger room on both sides of the tool |
| Lift an end | 26 x 18mm | Finger room at one spot, deeper than the tool and partly under it |
| Round, flat floor | 20mm across | Flat-bottomed circular pocket |
| Round, dished | 20mm across | Spherical pocket |
| Square | 20mm side | Square pocket |
| Rectangle | 30 x 20mm | Rectangular pocket |
| Filleted rectangle | 30 x 20mm | Rectangular pocket whose floor curves up at the two sides along its height (the 20mm sides at the default size) |

A grip goes on the edge nearest to where you click and stays on it when you change the outline. It sets its own depth. See [Add finger grips so tools lift out](../guides/finger-holes.md). Finger scoops placed in earlier versions still work but are no longer in the menu.

Once placed:

- Drag to move. A grip slides along the edge.
- Select one to change its kind, size and depth. A blank depth follows the bin's pocket.
- Corner handles resize the plain shapes. Rectangles also have a rotation handle.
- Click Delete to remove the selected one.
- With Mirror on, changes apply to both sides. A pinch across the mirror line already covers both sides and gets no twin.

The bin editor adds the same shapes to one bin. Choose the shape, then **Add cutout**. A grip goes on the nearest tool. A plain pocket belongs to the selected tool, or to the one you tap if there are several. Select it to drag it or change its settings. These changes belong to that bin; source tool cutouts still update other bins. Select a tool in the bin editor to open its settings panel and set its pocket depth. The panel shows the maximum depth allowed by the current bin height and floor. The tool uses the bin's Cutout Depth until you enter a different value; an individual cutout can override that depth again.

## Smoothing

The **Smoothing** button shows the current setting and opens its panel. The setting is saved with the tool and applies to every bin with it and to SVG exports. The bin editor has the same setting in the tool's panel.

| Setting | What it does |
|-|-|
| Off | Follows the trace to within 0.3 mm and keeps corners sharp |
| Light | Evens out wobbles up to 0.3 mm |
| Medium | Evens out wobbles up to 0.9 mm. New tools start here |
| Strong | Evens out wobbles up to 1.5 mm |

Light, Medium and Strong also round sharp corners slightly.

The canvas always draws the outline that will be cut, in green. While smoothing is on, a thin pale line shows the trace the points lie on. You can add, remove, erase and drag points at any setting. A small move of one point can have no effect on the green line, because smoothing evens it out.

**Points to drag**, in the same panel, reduces the outline to fewer points so it is easier to edit by hand. It splits the outline into straight edges and curves, then keeps two points for a straight edge, one for a corner and a few evenly spaced along a curve. The points can move slightly, because each edge is fitted through the wobble of the trace.

**Tidy up points** does this in one step and aims to stay within 0.4 mm of the trace. Drag the slider left for fewer points still. The panel says how far the outline moved. Slide back to **All** to restore the points. Once you move, add or remove a point, or leave the page, the points that are left become the full set; Ctrl+Z still steps back through edits. The slider is off while Mirror is on.

## Transforms

- Rotate 90 degrees clockwise or anticlockwise.
- Flip horizontally or vertically.
- Auto-rotate: finds the rotation angle that minimises the bounding box. Runs on the backend.
- Free-rotate by dragging the rotation handle near the centroid.
- Size: the width and height fields show the outline's bounding box in mm. Type a measured width or height and press Enter to scale the whole outline to match, keeping its proportions. A percentage scales it relative to its current size, then the field returns to 100. Leaving a field without pressing Enter discards what was typed. Cutouts move with the outline but keep their own size.

## Pocket floor

The **Floor** button in the header opens the shape of the tool's underside. With a 3D model or a photo of the tool's side, its pockets get a floor that holds up the thin parts too. See [Shape the pocket floor to the tool](../guides/shaped-pocket-floors.md).

## Grid snap

Toggle the Snap button to snap points to a 5mm grid. Off by default so outline corrections keep their traced precision. Grid lines are drawn at 10mm intervals for reference.

## Undo / Redo

Ctrl+Z to undo, Ctrl+Shift+Z to redo. Up to 50 steps of history.

## Zoom and pan

Scroll to zoom (0.5x to 20x). Pan by middle-click drag or hold Space and drag.

## Source image overlay

Toggle the source image behind the polygon outline. An opacity slider controls visibility.

## SVG export

Download the tool outline as an SVG file from the tool page header.
