# Tracing

## How it works

After you mark the paper corners and select a paper size, the image is perspective-corrected using the corner positions, then processed by the tracer model to generate silhouette masks for each tool.

When only one tracer backend is configured, tracing starts automatically after corners are set. When multiple tracers are available (via the `TRACERS` env var, or, with no `TRACERS` and no API key, the three local models), a dropdown appears letting you choose which tracer to use before starting.

Paper detection uses a separate U2-Net Portable model that is always loaded alongside the configured tracer.

## Tools longer than the paper

A tool can reach past the edge of the paper, and the local and hosted saliency tracers follow it onto the table. This works best when:

- the table's colour is clearly different from the tool's. A steel tool on a grey bench may be cut off at the edge of the paper.
- all four edges of the paper can be seen, even if the tool covers a corner. Check the corner handles before you continue.
- the whole tool is in the photo.

Pale tools can pick up some of their own shadow, so check the outline along the shaded side. Only the paper sets the scale, and the part on the table is measured as if it lay level with the paper.

## Tracer backends

The tracer model is configurable via the `TRACERS` environment variable. Multiple can be specified (comma-separated); the first is used by default. Each browser then remembers the last tracer picked or used and starts on that one while it is still offered.

`TRACERS` is the complete list when set; API keys do not add to it. When it is unset and `GOOGLE_API_KEY` or `OPENROUTER_API_KEY` is set, only `gemini` is offered, so set `TRACERS=gemini,isnet` to keep a local model alongside.

| Backend | Env value | Speed | RAM (min) | Notes |
|-|-|-|-|-|
| IS-Net | `isnet` | ~0.8s/image | 2 GB | Default. Good quality. |
| BiRefNet Lite | `birefnet-lite` | ~3.6s/image | 7 GB | Best quality. |
| InSPyReNet | `inspyrenet` | ~2.8s/image | 6 GB | Mid-range. |

RAM figures are combined (tracer + U2-Net) peaks, measured in Linux containers. A tracer loads the first time it is used and stays loaded, so each tracer used adds its memory. On a host with less memory than a model needs, leave that model out of `TRACERS`.

Example:

```bash
docker run -p 3000:3000 -v ./data:/app/storage -e TRACERS=birefnet-lite ghcr.io/tracefinity/tracefinity
```

## Gemini image model

When a `GOOGLE_API_KEY` is set, a Gemini image model is used for tracing. The model is configurable via `GEMINI_IMAGE_MODEL`:

- `gemini-3.1-flash-image-preview` (default locally)
- `gemini-3-pro-image-preview` (default in Docker)
- `gemini-2.5-flash-image` (faster, needs alignment)

## Manual mask upload

If automatic tracing produces poor results, you can upload your own mask. The full workflow:

1. Download the perspective-corrected image using the Download Image button.
2. Copy the built-in prompt to your clipboard (the Copy Prompt button).
3. Upload the corrected image and prompt to an external tool (e.g. [Gemini](https://gemini.google.com)) to generate a mask.
4. Upload the resulting mask back into Tracefinity using the Upload Mask button.

Masks should be black (tools) on white (background), with sharp edges and no gradients.

## Mask preview

After tracing, mask previews are shown for each detected tool. Use these to check quality before selecting which tools to keep.

## Tool height

A tool that stands above the paper traces too big, and a camera that is not straight overhead also sees one of its sides. Under **Tool Height**, enter how far the top edge of the tool is above the paper, in mm. A dashed yellow outline shows the corrected shape, and its size is listed under the height. The blue outline stays on the photo as traced, so edits still line up with what you see. The correction is applied when you save the tool.

- For a round handle or shaft lying flat, enter half its thickness: its widest edge is halfway up.
- Leave thin tools at "flat". Heights are kept through splitting, merging and undo, and cleared by Re-trace all.
- One height applies to the whole outline. A tool with a thick handle and a thin blade is corrected for the height you enter, so enter the one that matters for the fit.

The correction needs to know how far the camera was from the paper. It is worked out from the focal length in the photo's EXIF data and shown under **Camera distance**. iPhone photos record a focal length that already includes digital zoom, so zoomed photos work. Type over the distance if it is wrong, for example because another camera app or an editor cropped the photo without updating its data. Photos without lens data, such as [camera captures](photo-stations.md) and screenshots, need the distance entered before a tool with a height can be saved. An error of 10% in the distance changes a 40 mm thick, 150 mm long tool shot from 1.5 m by about 0.4 mm.

## When tracing goes wrong

The tracer handles most tool shapes well, but may struggle with:

- **Very thin tools** (needles, drill bits): outlines may be incomplete or broken.
- **Reflective or transparent tools**: the mask may include reflections or miss transparent sections.
- **Overlapping tools**: tools touching or overlapping may be merged into a single outline.

If a trace is not right, you can edit the vertices manually in the tool editor, or upload a corrected mask.
