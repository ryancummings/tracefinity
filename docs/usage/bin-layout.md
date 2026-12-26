# Bin Layout Editor

The bin layout editor is where you arrange tools inside a gridfinity bin and configure it for printing.

## Layout

The editor has three areas: settings on the left, a 2D canvas in the centre, and a 3D preview on the right. A strip of tools from your library sits above the canvas and preview.

On a phone or a narrow window the same areas become four tabs along the bottom: **Layout**, **Add tools**, **Settings** and **3D view**. Drag a tool, cutout or label with one finger to move it.

## Adding tools

The tool library strip shows all available tools (filtered to the current project if you arrived from one). Click a tool to add it to the bin. It is automatically centred, and the grid expands if needed.

## Selecting and moving tools

Click a placed tool to select it. Drag to reposition. The toolbar updates to show options for the selected tool.

Snap is off by default (5mm grid when enabled). Toggle it with the **Snap** button in the floating toolbar.

## Rotating tools

When a tool is selected, a rotation handle appears. Drag it to rotate freely.

## Per-tool cutout depth

Select a tool to see **Tool pocket depth** in the settings pane. It starts at the bin's default cutout depth. Enter a value to override it for that tool only. **Use bin default** clears the override.

### Two depths in one pocket

A tool with a thick head and a thin handle can have a pocket that is deep at one end and shallow at the other. Select the tool and click **Add a second depth**. The blue part of the pocket gets the second depth; the rest keeps the tool pocket depth.

- Drag the blue line, or use **Divider position**, to choose where the depth changes.
- **Divider angle** turns the line. **Swap sides** gives the second depth to the other part.
- **Use one depth** removes the divider.

The divider moves and turns with the tool. Clearance is added to the deeper part at the step, as at any other pocket wall. Finger grips follow the depth of the part they are on. Other cutouts that inherit their depth use the tool pocket depth on both sides. A contrast insert comes out as two pieces, one for each floor.

### Pocket floor

A tool with a 3D model or side profile gets a floor that follows its underside. **Pocket floor** sets this for one tool in one bin: **Follow tool** or **Flat**. The tool pocket depth is then the deepest part of the pocket. A second depth takes the place of the shaped floor, and a contrast insert leaves shaped pockets out. See [Shape the pocket floor to the tool](../guides/shaped-pocket-floors.md).

## Text labels

1. Click the **Text** tool in the floating toolbar.
2. Click anywhere on the canvas to place a label. A text input appears.
3. Type the label text and press Enter to confirm (Escape to cancel).
4. Double-click an existing label to edit its text.

When a label is selected, the toolbar shows:

- **Text** field to edit the content.
- **Size** to set the font size in mm.
- **Depth** to set how deep the text is cut or raised, in mm.
- **Emboss / Recess** toggle. Emboss raises the text above the surface; recess cuts it in.

Labels can be dragged to reposition and have a rotation handle.

## Auto-size grid

Enabled by default for new bins. The grid automatically expands or contracts to fit all placed tools with clearance, and the tools are kept centred as a group. Whenever the bounding box of their outlines is more than 0.5 mm off the bin's centre along either axis, every tool moves by the same amount to centre it, whether or not the grid changed. This waits until a drag ends, so moving or rotating a tool off-centre shifts the whole layout back when you let go. Text labels are not moved. Turn auto-size off in the sidebar to set grid dimensions manually and place tools off-centre. The selected mode and dimensions are saved with the bin and restored when you reopen it.

An amber dashed outline marks a tool that reaches beyond the printable area. It may be clipped in the generated pocket; you can still preview and export the bin.

An amber outline on a finger grip means a finger does not fit there. Select the grip to see what is in the way: the wall, a tool, or its own size. Grips are clipped at the wall, and an auto-sized bin makes room for them.

An amber outline on any other cutout means it cuts into the bin wall. These cutouts are not clipped at the wall the way tool pockets are, so one placed close to the edge can thin the wall or open it. Select the cutout to see how much wall is left. An open finger notch may be what you want, so this does not stop you exporting.

## Recentre

Click **Recentre** in the toolbar to move all placed tools to the centre of the bin.

## 3D preview

The right panel shows a live 3D preview that regenerates whenever the layout or configuration changes. Controls:

- **Drag** to orbit, **scroll** to zoom, **right-drag** to pan.
- Camera preset buttons: Home, Top, Front, Right, Fit.
- Render mode toggle: solid or edges (wireframe).

## Split visualisation

When the bin exceeds the configured bed size, the STL is automatically split. The sidebar shows a "Split into N pieces" banner. The 3D preview shows each piece in a different colour, spaced apart.

## Insert display

When **Contrast Insert** is enabled in the sidebar, the insert appears in the 3D preview as an orange piece alongside the main bin.

## Bin configuration

The sidebar controls all bin parameters:

| Setting | Description |
|-|-|
| Grid Width / Depth | Bin size in gridfinity units (42mm each). 1-25 per axis, up to a 100-cell footprint. |
| Height | Bin height in units (7mm each, including the base; lip and raised rim add height). |
| Cutout Depth | How deep tool pockets are cut. |
| Clearance | Extra space around tool outlines. |
| Cutout Chamfer | Bevel on the top edge of each pocket. 0 = sharp. |
| Magnet holes | Holes in the base for magnets. Configurable diameter and depth. |
| Corners only | Place magnet holes at the four outer corners only. |
| Stacking lip | Raised rim for stacking bins. |
| Contrast Insert | Generates a separate insert STL for two-colour printing. |
| Insert Height | Thickness of the insert piece. |
| Bed Size | Print bed dimension. Bins exceeding this are split automatically. |
| Partial Bins | Disable individual grid cells in the bin. |

Settings are in groups you can open and close; a closed group still shows its main values. **Save as defaults** stores the settings you changed for new bins, and **Reset this bin** puts this bin back to its defaults. See [Default bin settings](bin-configuration.md#default-bin-settings).

## Keyboard shortcuts

| Key | Action |
|-|-|
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo, also on the buttons in the top bar |
| Escape | Deselect / cancel text input |
| Enter | Confirm text input |
