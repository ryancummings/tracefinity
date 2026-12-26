# Feature Inventory

Reference for AI agents. Check here before suggesting new features or claiming something is missing.

## Tracing and Image Processing

- Image upload (drag-drop or file picker, JPG/PNG/WebP/HEIC)
- Camera capture in the browser with an optional capture area (`PHOTO_STATIONS`, off by default)
- Photo stations: save a setup's corners, paper size and capture area, reuse them on matching photos, redetect corners, rename, edit and delete from the dashboard (`PHOTO_STATIONS`)
- Save and New back to the camera, and Skip to Save from a station capture straight to Save (`PHOTO_STATIONS`)
- Paper corner detection with draggable handles, including a sheet that a long tool cuts in two
- Paper size presets (A4, Letter, A3, Tabloid), with a default paper size in Settings (until chosen, it follows the browser's region: Letter where Letter is the everyday sheet, such as the US, Canada, Mexico and the Philippines, and A4 elsewhere)
- Photo quality warnings before tracing (camera too close via EXIF focal length, paper cut off at the frame edge, extreme perspective)
- AI tracing (multiple tracer backends: IS-Net, BiRefNet, InSPyReNet)
- Remote tracing via Replicate (`REPLICATE_API_TOKEN`, model `men1scus/birefnet` by default; `REPLICATE_RESOLUTION` optional)
- Remote tracing via fal.ai (`FAL_KEY`, model `fal-ai/birefnet/v2` by default; `FAL_OPERATING_RESOLUTION` default `1024x1024`). Uses `sync_mode` so results are not stored in fal request history; Replicate predictions auto-purge after ~1h.
- Manual mask upload
- Corrected image download
- Prompt copy to clipboard
- Mask preview
- Session persistence (save in-progress tracing)
- Step navigation (corners/trace/edit)
- Tool selection with include/exclude checkboxes
- Session renaming

## Polygon Editing

- Vertex add/remove/drag
- Point eraser: drag a round brush over an outline to delete the points under it; the points either side join with a straight line, which straightens a wobbly traced edge. Brush size is a slider or `[` / `]`; one drag is one undo step. Outlines keep at least three points; a hole the brush wipes out is removed. Available while tracing and in the saved-tool editor (not while Mirror is on)
- Tool names shown on the photo during tracing; click a name to rename it in place
- Split an outline by dragging a cut across it (Shift for a straight cut)
- Merge outlines by clicking them in turn (small gaps are bridged)
- Draw a missing outline by hand (Enter or click the first point to finish; Shift snaps to 45 degrees; Backspace removes the last point)
- Box trace: drag a box around an object the tracer missed to trace just that object
- Tool height: enter how far a thick tool stands above the paper and its outline is corrected to its real size, using the camera distance from the photo's lens data or one you enter
- Re-trace all re-runs the tracer on the whole photo and replaces every outline
- Grid snap (5mm increments, toggle on/off)
- Smoothing: Off, Light, Medium or Strong. The canvas draws the outline that will be cut
- Tidy up points: finds straight edges, corners and curves in an outline and keeps only the points that describe them. A slider goes further, and the panel says how far the outline moved
- 90-degree rotation (clockwise/counter-clockwise)
- Flip/mirror (horizontal and vertical)
- Auto-rotate (minimise bounding box)
- Uniform scaling (typed width, height or percentage; cutouts keep their size)
- Interior rings / fill-in mode for donut shapes
- Undo/redo (Ctrl+Z / Ctrl+Shift+Z)
- Source image overlay with opacity control
- Zoom/pan (spacebar to pan)
- SVG export of tool outline
- Pocket floor shaped to the tool's underside, from a 3D model (STL, OBJ, PLY, 3MF, GLB) laid on the outline or from a photo of its side with an editable profile
- Tools made from a 3D model alone, its silhouette as the outline

## Cutouts (Finger Grips and Pockets)

- Finger grips: Pinch (room on both sides) and Lift an end (room under one spot), 26x18mm default
- A tool going into a bin starts with a grip where one fits without a bigger bin; can be turned off in Settings
- One tap adds a grip at the best spot; Try another spot goes through the alternatives
- A grip snaps to the nearest edge, follows outline changes, and takes its depth from the pocket
- Finger room presets (snug, normal, gloves), with a warning when a wall or a tool leaves no room for a finger
- Auto-size makes room for grips; grips stop at the bin wall
- Finger slot: one slot across a row of tools, with the tools spaced out so fingers fit between them; Line the tools up arranges a row first
- Circle mode (spherical pocket, 10mm default; opens to the drawn diameter and reaches at most its radius deep)
- Cylinder mode (flat-bottomed circular, 10mm default)
- Square mode (20mm default)
- Rectangle mode (30x20mm default)
- Drag to move, corner handles to resize
- Rotation handle on rectangular cutouts
- Per-hole depth override, with a button per tool pocket the cutout reaches into to match that pocket's depth (its own tool's by inheriting, so it follows later changes; another tool's by copying)
- Per-tool choice of shaped or flat pocket floor in the bin editor, for tools with a shape
- Per-tool pocket depth in the bin editor, with a Max button for the deepest the bin allows
- Delete individual holes

## Bin Configuration

- Grid sizing (width/depth in gridfinity units, 1-25 per axis and 100 cells total, with 0.5-unit increments for 21mm half-grid)
- Bin height in units (7mm each, including the base; lip and raised rim add height)
- Cutout depth (5mm to the height-dependent maximum; 0.25mm at 1u)
- Clearance (0-5mm extra space around tools)
- Cutout chamfer toggle
- Magnet holes (enable/disable, diameter and depth)
- Magnets at corners only option
- Stacking lip toggle
- Raise lip (extend wall/lip above the floor face in 7mm units so a stacked bin clears a protruding tool)
- Half-grid base (21mm cells for finer baseplate positioning)
- Insert mode (contrast insert with configurable height)
- Bed size for auto-splitting large bins
- Partial bins (disable individual grid cells to reduce print volume)
- Auto-size grid to fit placed tools
- Save/reset default bin configuration (global and per-project)

## Bin Layout and Placement

- Drag-and-drop tools from library into bin
- New tools start in free space beside the ones already placed, with a wall between pockets; a fixed-size bin with no room says so
- Click to select placed tools
- Drag to reposition (with/without snap)
- Text labels with emboss/recess options
- Label editing (text, font size, emboss depth)
- Per-tool cutout depth override
- Two depths in one pocket, either side of a movable divider
- Warning when a cutout cuts into the bin wall
- Tool and cutout settings pane on the right collapses to a small tab; the choice is remembered across selections and visits
- Auto-centre placed tools as a group while auto-size is on
- Centre view (fit all to viewport)

## Export

- STL download (single or multi-part)
- 3MF export (for slicers supporting it)
- ZIP export for split bins and contrast inserts (the parts as separate STLs, or the whole bin, plus the insert STL)
- Insert STL (separate contrast insert model)
- Fit test STL (thin frame around each pocket, to check the fit before printing the bin)
- SVG export (from tool editor)
- Split preview when bin exceeds bed size

## Projects

- Create named projects
- Project status (active, ready_to_print, printed, archived)
- Add/remove tools from projects
- Link/detach bins
- Create bin from project (with preset config)
- Project health check (validate assignments)
- Project repair (auto-fix orphaned items)
- Bulk tool import
- Bin import (with/without tool reassignment)
- Filter tool library by project membership

## Drawer Planning

- Several drawer plans per project, each with its own name and grid
- Optional drawer grid size per plan (width/depth in gridfinity units)
- 2D top-down drawer sketch with bin footprints, tool outlines and bin height indicators
- 3D drawer view rendering the generated bin models, with the same camera presets and edge display as the bin preview
- Drag and drop bins from the project bin list onto the grid
- Drag to move, rotate in 90 degree steps, duplicate, remove placements
- Same bin can be placed multiple times
- Snapping follows each bin's base: full units, or half units for half-grid bins
- Per-bin highlight colours
- Auto arrange (largest bins first) and space usage stats
- Stacks of bins, with a side view and a drawer height limit
- Warnings when bins overlap, leave the drawer, are too high, or a tool would hit the bin above

## Tool Library

- Search by name
- Sort by date or alphabetical
- Inline rename
- Delete tools
- Thumbnails with hover preview
- Assignment indicators (which project)
- Placement status ("placed" vs "needs bin")
- Click-through to project view

## 3D Preview

- Interactive real-time 3D viewer (react-three-fiber)
- Split visualisation for multi-part bins
- Insert display when enabled
- Pan/zoom/rotate

## Settings and UI

- Dark/light mode toggle
- Guided tour / onboarding
- Library tabs for tools and bins, with search, sort and filters
- Section collapse (remembered state)
- Phone layouts for every screen, with one-finger dragging in the editors
- Help tooltips with keyboard shortcut hints
- Settings stored on the server and shared by every browser
- Default bin settings, with per-project overrides
- Scale side view of a bin's height and pocket depth

## Keyboard Shortcuts

- Ctrl+Z: undo (tool, trace and bin editors)
- Ctrl+Shift+Z: redo
- Escape: close modals/dropdowns
- Enter: confirm text input
- Spacebar: pan canvas (hold)
