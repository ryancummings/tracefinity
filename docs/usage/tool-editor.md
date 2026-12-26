# Tool Editor

Open the editor by clicking a tool in your library. The toolbar controls what happens when you click or drag on the canvas.

## Editing modes

**Select**: drag vertices and cutouts to reposition them.

**Add point**: click on an edge to insert a new vertex. Disabled in smooth mode.

**Remove**: click a vertex to delete it. Disabled when the shape has 3 or fewer vertices, or in smooth mode.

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

## Smooth vs Accurate

The editor always opens in the **Accurate** view so the editable vertices are
visible. Toggle the canvas preview using the Accurate/Smooth buttons; this does
not change which outline bins and exports use.

**Accurate**: the raw traced polygon with all vertices. You can add, remove, and drag points.

**Smooth**: a simplified outline. A slider controls smoothing aggressiveness: range 0 to 1, step 0.05. Uses physically bounded Chaikin subdivision, which stays within the control polygon without bowing long straight runs. Vertex editing is unavailable in this preview.

Use the separate **Output: Smooth/Accurate** button to choose which outline is
used for bins and SVG exports. This preference is saved with the tool.

## Transforms

- Rotate 90 degrees clockwise or anticlockwise.
- Flip horizontally or vertically.
- Auto-rotate: finds the rotation angle that minimises the bounding box. Runs on the backend.
- Free-rotate by dragging the rotation handle near the centroid.
- Size: the width and height fields show the outline's bounding box in mm. Type a measured width or height and press Enter to scale the whole outline to match, keeping its proportions. A percentage scales it relative to its current size, then the field returns to 100. Leaving a field without pressing Enter discards what was typed. Cutouts move with the outline but keep their own size.

## Pocket floor

The **Floor** button in the header opens the shape of the tool's underside. With a 3D model or a photo of the tool's side, its pockets get a floor that holds up the thin parts too. See [Shape the pocket floor to the tool](../guides/shaped-pocket-floors.md).

## Grid snap

Toggle the Snap button to snap vertices to a 5mm grid. Off by default so outline corrections keep their traced precision. Grid lines are drawn at 10mm intervals for reference.

## Undo / Redo

Ctrl+Z to undo, Ctrl+Shift+Z to redo. Up to 50 steps of history.

## Zoom and pan

Scroll to zoom (0.5x to 20x). Pan by middle-click drag or hold Space and drag.

## Source image overlay

Toggle the source image behind the polygon outline. An opacity slider controls visibility.

## SVG export

Download the tool outline as an SVG file from the tool page header.
