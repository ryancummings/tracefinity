# API Endpoints

## Authentication

Identity depends on `AUTH_MODE` (see [auth.md](auth.md)). In `native` mode
(default), the `tracefinity_auth` cookie authenticates API and `/storage`
requests; unauthenticated requests receive `401`. In `proxy` mode a trusted
reverse proxy sets `X-User-Id` with the matching `X-Proxy-Secret`; requests
without the header receive `401`. In `open` mode requests fall back to the
`default` namespace. Requests carrying `X-User-Id` when it is not trusted
receive `403 Forbidden`.

### Auth endpoints (native mode)

- `GET /api/auth/status` - `{mode, setup_required, authenticated}`; available in every mode
- `POST /api/auth/setup` - create the first administrator; `409` once setup is done
- `POST /api/auth/login` - password login; 2FA accounts get `{pending: true, pending_token}` instead of a cookie
- `POST /api/auth/login/2fa` - redeem a pending token with a TOTP or backup code
- `POST /api/auth/logout` - revoke the auth token and clear the cookie
- `GET /api/auth/me` - the authenticated account
- `POST /api/auth/password` - self-service password change (requires the current password)
- `POST /api/auth/2fa/enroll` - start TOTP enrolment; returns the secret and otpauth URI
- `POST /api/auth/2fa/confirm` - confirm with a first valid code; enables 2FA and returns backup codes
- `POST /api/auth/2fa/backup-codes` - regenerate backup codes (password + current code)
- `POST /api/auth/2fa/disable` - disable 2FA (password + current code)

Two-step login errors carry a machine-readable code so a client can tell them
apart without matching on wording: `detail` is
`{"code": ..., "message": ...}` instead of a plain string.
`pending_login_invalid` means the pending token is spent and the login must
restart; `two_factor_code_invalid` means only the code was wrong and the
pending token is still good.

### Admin endpoints (native mode)

- `GET /api/admin/users` - list accounts
- `POST /api/admin/users` - create an account; supports credential import (see [auth.md](auth.md))
- `POST /api/admin/users/{id}/disable` - disable and revoke the account's tokens immediately
- `POST /api/admin/users/{id}/enable` - re-enable
- `POST /api/admin/users/{id}/reset-password` - set a new password, revoking tokens
- `POST /api/admin/users/{id}/clear-2fa` - recovery for a lost authenticator; administrator session only
- `GET /api/admin/tokens` - list administrator API tokens; administrator session only
- `POST /api/admin/tokens` - issue one, returning the raw value once; administrator session only
- `DELETE /api/admin/tokens/{id}` - revoke one; administrator session only

Administrator API tokens authenticate the user-management endpoints above with
`Authorization: Bearer <token>`, without a password or second factor. They do
not reach `clear-2fa`, the token endpoints themselves, `storage-stats`, or
anything outside `/api/admin/users`.

Within those endpoints a token cannot create an administrator (`is_admin: true`
is `403`) or write to an account that is one, so create, disable, enable and
reset-password apply to ordinary accounts only. Listing is unrestricted. An
administrator session keeps all of it. See [auth.md](auth.md).

## Sessions (trace workflow)
- `POST /api/upload` - upload image, auto-detect corners
- `POST /api/sessions/{id}/corners` - set corners, apply perspective correction; returns advisory photo warnings (camera too close, paper cut off, extreme perspective)
- `POST /api/sessions/{id}/trace` - AI trace tool outlines
- `POST /api/sessions/{id}/trace-mask` - trace from uploaded mask
- `PUT /api/sessions/{id}/polygons` - save polygon edits; `height_mm` on a polygon is how far its outer edge stands above the paper
- `POST /api/sessions/{id}/height-preview` - camera distance, and height-corrected copies of the given `polygons` with their sizes in mm; saves nothing
- `PUT /api/sessions/{id}/camera-distance` - set `distance_mm` for the height correction; `null` goes back to the photo's lens data
- `POST /api/sessions/{id}/trace-region` - trace one object inside a box (`x`, `y`, `width`, `height` in corrected-image pixels); uses the tracer's saliency model on the crop, falling back to OpenCV GrabCut
- `POST /api/sessions/{id}/polygons/split` - cut one polygon along a stroke (`cut` points); the largest piece keeps the original id and label
- `POST /api/sessions/{id}/polygons/merge` - union polygons into the first, bridging small gaps
- `POST /api/sessions/{id}/generate` - generate STL/3MF from traced polygons
- `POST /api/sessions/{id}/save-tools` - convert traced polygons to library tools, corrected for `height_mm`; `400` when a height is set and the camera distance is unknown
- `GET /api/sessions` - list sessions
- `GET /api/sessions/{id}` - get session state
- `PATCH /api/sessions/{id}` - update session metadata
- `DELETE /api/sessions/{id}` - delete session

The region-trace, split, and merge endpoints return new polygons without saving them; the editor applies them through its undo history and saves with `PUT /polygons`. New outlines from region trace and split get `tool N` labels from `label_start` and go through optional naming.

Trace and mask-trace responses include the final visible `Polygon.label` values for the trace result. When `TOOL_LABEL_PROVIDER=ollama`, the backend attempts optional naming before persisting the session; naming failures keep the generic `tool N` labels.

## Photo stations
- `GET /api/photo-stations` - list stations, most recently updated first
- `GET /api/photo-stations/{id}` - get station
- `POST /api/photo-stations` - save a session's corners and paper size as a station
- `PATCH /api/photo-stations/{id}` - update name, paper size or corners
- `DELETE /api/photo-stations/{id}` - delete station and its photo
- `GET /api/sessions/{id}/station-suggestions` - stations within 2% of the session photo's size, best match first, with warnings
- `POST /api/sessions/{id}/reuse-corners` - apply a station's corners and paper size to the session
- `POST /api/sessions/{id}/redetect-corners` - detect the paper corners again and drop the applied station

`POST /api/upload` also takes the form fields `station_id`, which applies that station's corners, paper size and capture area, and `capture_crop`, a JSON `{x, y, width, height}` in fractions of the image that crops the upload. `POST /api/sessions/{id}/corners` takes `save_station_name` to save the confirmed corners as a new station.

Unless `PHOTO_STATIONS` is on, these routes return `404`, as does a request that sets one of these fields. See [Camera capture and photo stations](usage/photo-stations.md).

## Settings

- `GET /api/settings` - what new work starts with: `bin_defaults`, `cutout_defaults`, `text_size`, `paper_size`, `cutout_shape`, `snap_enabled`, `snap_grid`, `tool_sort`, `auto_grips` (`false` keeps grips out of new bins), and the `account` they belong to
- `PATCH /api/settings` - replace the fields sent and keep the rest. Send `account` to have the change refused with `409` when another account is signed in. `bin_defaults` holds only the settings that differ from the built-in values

## Tools (library)
- `GET /api/tools` - list tools
- `GET /api/tools/{id}` - get tool
- `PUT /api/tools/{id}` - update tool (name, points, finger_holes (see [Finger grips](stl-generation.md#finger-grips) for the `pinch` and `lift` shapes), `source_image_transform`, `height_mm`: full thickness as it lies, 0-300 or null)
- `POST /api/tools/from-model` - make a tool from a 3D model (form: `model`, optional `name`, `up`, `unit`, `height_mm`). Its silhouette is the outline
- `POST /api/tools/{id}/model` - shape the tool's pocket floors to a 3D model laid on its outline (form: `model`, optional `up`, `height_mm`). STL, OBJ, PLY, 3MF or GLB. The reply has `up`, `match`, `scale` and `warnings`
- `POST /api/tools/{id}/side-photo` - read a height profile from a photo of the tool's side (form: `image`, optional `height_mm`, `reverse`, `tracer`). Saves nothing. The reply holds the profile and the upright photo it refers to
- `PUT /api/tools/{id}/side-profile` - shape the pocket floors to a profile: `points` of `at` (0 to 1 along the tool), `bottom` and `top` in mm above the table, and an optional `angle`
- `GET /api/tools/{id}/shape` - the shape as a side section and a picture of the underside
- `DELETE /api/tools/{id}/shape` - go back to flat floors
- `POST /api/tools/{id}/auto-rotate` - compute optimal rotation angle (degrees) to minimise bounding box
- `DELETE /api/tools/{id}` - delete tool

## Bins
- `GET /api/bins` - list bins
- `GET /api/bins/{id}` - get bin (syncs placed tools with library versions)
- `POST /api/bins` - create bin (optionally with tool_ids for auto-sizing). `bin_config` may hold any subset of settings; the rest come from the project's `default_bin_config`, then the saved settings, then the built-in values
- `PUT /api/bins/{id}` - update bin
- `finger_slots` on a bin: slots shared by a row of tools (see [Finger grips](stl-generation.md#finger-grips)). Leave it out of `PUT /api/bins/{id}` to keep the saved ones.
- Bin detail includes `auto_size`. New bins and records without a saved mode start with `true`; records saved with the earlier `auto_size_grid` field keep that value. Send the chosen mode in `PUT /api/bins/{id}` to retain it across visits; `bin_config.grid_x` and `grid_y` hold the dimensions.
- `DELETE /api/bins/{id}` - delete bin + output files
- `POST /api/bins/{id}/generate` - generate STL/3MF from bin

Both generation endpoints may return `503 Service Unavailable` with
`Retry-After: 5` when `STL_GENERATION_CONCURRENCY` is configured and every
generation slot remains occupied for 5 seconds. Cached generation responses
bypass this queue.

## Bin projects
- `GET /api/bin-projects` - list project summaries with tool/bin/placement counts
- `POST /api/bin-projects` - create a project, optionally seeded with tool ids
- `GET /api/bin-projects/{id}` - get project detail with derived placed/unplaced tool ids
- `PATCH /api/bin-projects/{id}` - update project metadata and status
- `DELETE /api/bin-projects/{id}` - delete project metadata; tools and bins are retained
- `POST /api/bin-projects/{id}/tools` - add tools to a project
- `DELETE /api/bin-projects/{id}/tools/{tool_id}` - remove a tool from a project
- `POST /api/bin-projects/{id}/bins` - link existing bins to a project
- `DELETE /api/bin-projects/{id}/bins/{bin_id}` - detach a bin from a project
- `POST /api/bin-projects/{id}/create-bin` - create a new bin from selected project tools, with the same stacking of defaults as `POST /api/bins`
- `GET /api/bin-projects/{id}/health` - report project/tool/bin link mismatches
- `POST /api/bin-projects/{id}/repair` - repair safe project/tool/bin link mismatches
- `POST /api/bin-projects/{id}/sketches` - add a drawer plan (optional `name`, `target_grid_x`, `target_grid_y`, `target_height_mm`, `base_height_mm`)
- `PATCH /api/bin-projects/{id}/sketches/{sketch_id}` - update a plan's name, drawer grid, height limit or `bin_layout`
- `DELETE /api/bin-projects/{id}/sketches/{sketch_id}` - delete a plan; bins and tools are untouched

A project holds any number of drawer plans in `sketches`, each `{id, name, target_grid_x, target_grid_y, target_height_mm, base_height_mm, bin_layout, created_at, updated_at}` with its own grid of 1-40 units. Records written before multiple plans existed are migrated on load: their project-level grid and layout become a single sketch. `bin_layout` is a list of `{id, bin_id, x, y, rotation, color, on}` placements on the project drawer grid. `x`/`y` are gridfinity units from the top-left in 0.5 steps, `rotation` is 0, 90, 180 or 270, and `color` is an optional `#rrggbb` highlight. `on` is the id of the placement a bin is stacked on, or null on the drawer floor; one bin can stand on another, and a stack cannot loop. When a bin leaves the plan, those above it come down. `target_height_mm` is the drawer's inside height (10-1000, null for no limit) and `base_height_mm` is what the baseplate takes under the bins (0-100). Every placement must reference a bin linked to the project; the same bin may be placed several times, so placement ids must be unique (the server generates one when omitted). Placements are dropped automatically when a bin is detached or deleted. `GET /api/bins` reports `grid_x`, `grid_y`, `height_units`, `stacking_lip`, `rim_units`, `half_grid_base`, `stick_out`, `tools_without_height` and `preview_tools` so a drawer plan can draw bin footprints, their contents and the snap step each bin allows. `stick_out` is `{name, mm, is_label}` for the tool or raised label that stands highest above the bin's top face, negative when everything sits below it.

## API Keys and tracer status
- `GET /api/api-keys` - returns current provider and available tracers

Response fields:
- `google` (bool): true when the server can trace without a user-supplied key (cloud env key, local, or remote).
- `provider` (string|null): one of `gemini` | `local` | `remote`.
- `provider_label` (string|null): human label for the primary tracer, e.g. `Replicate`.
- `tracers` (array): `{id, label}` entries. Remote tracers include `{"id":"replicate","label":"Replicate"}` and `{"id":"fal","label":"fal.ai"}` when the respective tokens are configured.
- `photo_stations` (bool): true when `PHOTO_STATIONS` is on.

## MCP
- `POST /api/mcp` - MCP over streamable HTTP, stateless, JSON replies. `404` unless `MCP_ENABLED` is on. Its tools call the routes on this page as the caller. See [Agent access](usage/agents.md).

## Meta
- `GET /api/version` - running app version. Release images report the release tag (e.g. `0.6.0`), dev images `dev-<sha>`, local runs `dev`. Returns 404 when `SHOW_APP_VERSION=false`.

## File serving
- `GET /api/files/{session_id}/bin.stl` - session STL
- `GET /api/files/{session_id}/bin.3mf` - session 3MF
- `GET /api/files/{session_id}/bin_parts.zip` - session ZIP, written when the bin is split or has a contrast insert: the parts, or else the whole bin, plus the insert STL
- `GET /api/files/bins/{bin_id}/bin.stl` - bin STL
- `GET /api/files/bins/{bin_id}/bin.3mf` - bin 3MF
- `GET /api/files/bins/{bin_id}/bin_fit_test.stl` - thin frame around each tool pocket, for checking the fit; made from the saved bin on request
- `GET /api/files/bins/{bin_id}/bin_parts.zip` - bin ZIP, written when the bin is split or has a contrast insert: the parts, or else the whole bin, plus the insert STL

Exports are subject to the retention sweep (`STL_RETENTION_HOURS`, see
[stl-generation.md](stl-generation.md)); a purged file returns `404` until the
bin is regenerated.
