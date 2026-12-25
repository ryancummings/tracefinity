# Bin Configuration

Gridfinity is a modular storage system where bins snap into a baseplate grid. Each grid unit is 42mm x 42mm. Tracefinity generates bins that conform to the Gridfinity spec.

## Configuration options

| Setting | Range | Default | Notes |
|-|-|-|-|
| Grid width | 1-25 u | 2 | Each unit is 42mm; the grid footprint is limited to 100 cells |
| Grid depth | 1-25 u | 2 | The available maximum adjusts with the width |
| Height | 1-20 u | 4 | Each unit is 7mm, including the 4.75mm base; lip and raised rim add height above this |
| Cutout depth | 5mm-max (0.25mm at 1u) | 20mm | Max is height × 7mm − 4.75mm base − 2mm floor |
| Clearance | 0-5mm | 1.0mm | Gap around tool outlines |
| Cutout chamfer | 0-3mm | 0mm | Bevel on top edge of pockets, the same width all round. It stops where the bin wall or stacking lip begins |
| Magnet diameter | 3-10mm | 6mm | Standard Gridfinity magnets are 6x2mm |
| Magnet depth | 1-5mm | 2.4mm | Slightly deeper than magnet for press-fit |
| Insert height | 0.5-10mm | 1.0mm | Only shown when insert is enabled |
| Insert fit | 0-1mm | 0.2mm | Clearance shaved off insert edges so it drops into the pocket |
| Bed size | 150-500mm | 256mm | For auto-splitting oversized bins |

A 2u bin allows up to 7.25mm cutout depth; a 3u bin allows up to 14.25mm,
with or without the stacking lip. A 1u bin is limited to a shallow 0.25mm
pocket to preserve the base and 2mm floor. Increase the bin height for deeper
pockets. Insert thickness is added to the requested depth, then capped at the
same physical maximum.

The side view above the settings is drawn to scale from top to bottom: the bin's full height on the left, the pocket's depth on the right, and how much bin is left underneath.

## Toggles

**Magnet holes**: recesses in the bin base for magnets. On by default.

**Corners only**: magnet holes only at the four outer corners instead of all grid positions.

**Stacking lip**: raised rim so bins stack securely. On by default. Adds approximately 4.4mm to total height without reducing maximum cutout depth.

**Raise lip**: extends the wall and stacking lip upward by this many units (7mm each) above the floor face, leaving the interior open. Use it for shallow bins where a tool protrudes above the floor: the raised lip lets a stacked bin clear the protruding tool. 0 = standard (lip sits at the floor face). Shown only when the stacking lip is on. Give your tools a thickness and the settings say how much is needed.

**Contrast insert**: generates a separate STL to print in a different colour. The pocket is deepened automatically to accommodate the insert thickness.

**Partial Bins**: disables individual grid cells, removing them from the shell.

**Connect Base**: disabled cells keep the base plate connected instead of being fully removed.

**Retain outer wall**: keeps the outer bin wall around the full perimeter when connect base is on.

## Auto grid sizing

On by default and saved per bin. When enabled, grid width and depth automatically adjust to fit all placed tools, the tools are [kept centred](bin-layout.md#auto-size-grid), and the grid width/depth sliders are disabled. Toggle it off to set grid size and tool positions manually; the sliders become active again and stay active when you reopen the bin.

Bins can be up to 25 units on either axis with a 100-cell grid footprint. Long, narrow bins are supported and are split according to the configured bed size. If an auto-sized layout exceeds either safety limit, Tracefinity keeps saving the tool placement but pauses preview and export until the tools are reduced or rearranged.

## Default bin settings

A new bin starts from three layers, and the later ones win:

1. **Built in**: 2x2 grid, 4u height, magnets on, stacking lip on.
2. **Your defaults**: set under **Settings**, or from any bin with **Save as defaults**.
3. **Project defaults**: set on the project page, or from one of its bins with **Save to project**. A project only keeps the settings you change there, so the rest still follow your defaults.

They are stored on the server, so every browser and phone you use starts from the same values. If a browser is offline, changes are kept and sent when it reconnects.

In a bin, the top of the settings pane says how many settings differ from its defaults. Each changed setting shows the default beside it, with **Use it** to put it back. **Reset this bin** puts all of them back and leaves the saved defaults alone. Changing defaults never changes a bin you already made.

## Partial Bins

The partial bins option allows you to disable individual parts of the Gridfinity box to save filament. By using a matrix that matches the grid width * grid depth, specific parts of the box can be enabled or disabled.

## Bed splitting

If the bin dimensions exceed your configured bed size or the bin model is separated by the partial bins configuration, Tracefinity automatically splits it into printable pieces. You get:

- Individual STLs for each piece (also available as a ZIP).
- The full merged STL for large-format printers.
- A split preview in the 3D viewer.
