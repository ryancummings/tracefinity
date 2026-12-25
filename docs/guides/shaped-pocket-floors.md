# Shape the pocket floor to the tool

A normal pocket has one flat floor. A screwdriver then rests on its handle with the shaft hanging over a hole as deep as the handle needs. A shaped floor rises under the thin parts, so the whole tool is held up. The tool still lifts straight out: the floor follows its underside, and everything above it is open.

Tracefinity needs to know the tool's underside. Give it either a 3D model or a photo of the tool's side. The outline from your first photo stays as it is and still sets the walls.

| You have | Use |
|-|-|
| A model from the maker, a model site, your own CAD or an AI agent | [A 3D model](#from-a-3d-model) |
| Only the tool | [A side photo](#from-a-side-photo) |

A side photo knows the height along the tool, not across it. It suits tools whose underside is much the same from side to side, such as screwdrivers, spanners and pliers.

## From a side photo

### 1. Take the photo

1. Lay the tool on a table the same way it lies in its pocket.
2. Hold the phone at table height, level, facing the tool's long side.
3. Step back two metres or so and zoom in until the tool fills most of the width. From close up, the near parts look bigger than the far ones.
4. Use a plain background that differs from the tool. Keep both ends in the photo.

No sheet of paper is needed. The outline already gives the tool's length, and that sets the scale.

### 2. Check the profile

1. Open the tool from your library and click **Floor: flat**, then **Use a side photo**.
2. Drag the two yellow marks to the ends of the tool if they are not there already. Thin shafts are easily missed, and a wrong length makes every height wrong.
3. Drag the points until the green line follows the top and the blue line the underside. **Add point** puts one between two others. You can also type the heights.
4. Compare the small outline with the photo. Click **Swap ends** if the marked end is not the one at the left of the photo.
5. Measure the tool at its thickest place and enter **Measured thickness**. This corrects most of the error a photo leaves.
6. Click **Use this profile**. Nothing is saved before that, and the photo itself is not kept.

**Adjust profile** opens the profile again later.

## From a 3D model

1. Open the tool and click **Floor: flat**, then **Use a 3D model**. STL, OBJ, PLY, 3MF and GLB files work, up to a million triangles.
2. The model is turned, resized and laid on the outline. Check the picture from above: the coloured shape should fill the white outline.
3. If the model lies upside down, click **Turn over**, or choose another **Axis facing up**.
4. If a warning says the model was resized, measure the tool and enter **Measured thickness**.

A model that looks right can still have the wrong sizes, above all one that was made from photos. Measure the real tool in one or two places before you print.

### Without a photo

**Make a tool from a 3D model instead**, under the photo upload on the home page, makes a new tool from the model alone. Its silhouette becomes the outline, at the model's own size. Choose the unit it was drawn in and check the length and thickness shown.

## In the bin

Every bin with the tool uses the shaped floor. **Tool pocket depth** is now the deepest part of the pocket, where the tool rests lowest.

- To keep a flat floor in one bin, select the tool there and choose **Flat** under **Pocket floor**.
- **Add a second depth** takes the place of the shaped floor.
- A [contrast insert](contrast-insert.md) needs a flat floor, so shaped pockets get none.
- **Use flat floors** in the tool's own dialog removes the shape everywhere.

Print a [fit test](snug-fit.md) for the outline first. The fit test does not check the floor, so for an expensive print, try one small bin with the tool.
