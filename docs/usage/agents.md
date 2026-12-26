# Agent access

Tracefinity can serve the [Model Context Protocol](https://modelcontextprotocol.io)
(MCP), so an AI agent can take a photo through to a printable bin: set the
paper, trace, fix outlines, save tools, lay out a bin and generate its files.

It is off by default. Turn it on with `MCP_ENABLED=true` and restart. The
endpoint is `/api/mcp` on the same address as the app, over streamable HTTP.

## Connect

With Claude Code, on a machine that can open Tracefinity:

```bash
claude mcp add --scope user --transport http tracefinity http://YOUR-SERVER:3000/api/mcp
```

Other clients need the same URL and the streamable HTTP transport.

Apps that connect from their maker's cloud cannot reach a server on a home
network or VPN. Claude's custom connectors work that way, in the phone apps
too. Do not publish an `open` mode server to the internet to get round this:
everything on it, not only MCP, would be open to anyone.

## Who can use it

MCP follows `AUTH_MODE`, with the same identity as the rest of the API:

| Mode | Who gets in |
|-|-|
| `open` | Anyone who can reach the app, which can already do all of this and more through the web API |
| `native` | A client that sends a login cookie: `--header "Cookie: tracefinity_auth=VALUE"`. It lasts as long as that login, and signing out ends it |
| `proxy` | A client whose requests the proxy signs in |

Requests from web pages are refused unless their origin is in `CORS_ORIGINS`,
so a site open in a browser on your network cannot use it.

## What an agent can do

| Step | Tools |
|-|-|
| Photo | `list_photos`, `get_photo`, `view_photo`, `set_paper` |
| Outlines | `list_tracers`, `trace_photo`, `trace_region`, `merge_outlines`, `split_outline`, `update_outline` |
| Library | `save_tools`, `list_tools`, `view_tool`, `update_tool` |
| Pocket floors | `shape_tool`, `set_side_profile`, `clear_tool_shape` |
| Bins | `list_bins`, `list_projects`, `get_bin`, `view_bin`, `create_bin`, `update_bin`, `place_tool`, `generate_bin` |

No tool deletes a photo, library tool or bin. An agent can still change them:
rename or rescale a tool, replace its finger grips and cutouts, rearrange a bin, or replace outlines. Tracing a photo
again discards its outlines, so `trace_photo` refuses unless told to replace
them. There is no undo for an agent's changes.

An agent that also has a shell on your network can call the web API directly,
deletes included. The limits above apply to the MCP tools alone.

- **Photos** go in through the app or `POST /api/upload`, not through MCP.
  Uploading from your phone and asking the agent to take the newest photo works.
- **3D models** go in as OBJ or ASCII STL text through `shape_tool`, so an agent can
  model a tool itself and have the pocket follow its underside. Larger files, and
  side photos, go through the web API. Give the agent caliper sizes: a model made
  from a photo alone rarely has the right thickness. `view_tool` shows how the
  model lies on the outline.
- **Files** come back as paths on the server, for the agent or you to download.
- **Images** from `view_photo` and `view_tool` go to the agent, and so to the company running
  its model. Tracing itself still runs wherever your tracer does.
- **Open pages** do not see an agent's changes and can save over them. Reload a
  photo, tool or bin page after an agent has worked on it.
