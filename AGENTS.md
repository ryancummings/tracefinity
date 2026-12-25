# Tracefinity

Before changing code or documentation, read [CONTRIBUTING.md](CONTRIBUTING.md).
For feature requests, substantial product changes, or issue/PR scope decisions,
also read [CONSTITUTION.md](CONSTITUTION.md) and use the `scope-triage` skill.
Read [DESIGN.md](DESIGN.md) before making architectural changes.

Before writing public issues, PRs, comments, commit messages or release notes,
follow [the public writing rules](CONTRIBUTING.md#public-writing).

Tracefinity turns photos or scans of physical objects into fitted,
Gridfinity-compatible storage. The backend is Python/FastAPI with OpenCV and
manifold3d; the frontend is Next.js/React/TypeScript with react-three-fiber.

Project setup and commands live in [README.md](README.md). Consult the relevant
document under [docs/](docs/) before changing a subsystem. In particular,
[docs/gotchas.md](docs/gotchas.md) records coordinate-system, image-lifecycle,
geometry, and deployment traps that are easy to reintroduce.

Follow the verification requirements in `CONTRIBUTING.md` and preserve unrelated
worktree changes.

## Merging in this fork

A maintainer's pull request to `ryancummings/tracefinity` merges with
`factory ship tracefinity <PR>`, the maintainer's shared command. It runs
`scripts/gate` (lint, types, a secret scan, and the unit, browser and accuracy
tests), then an independent review, and merges when the `gate` and `agent-review`
commit statuses pass on the head commit. Never record either status by hand.

- `scripts/gate --no-status` runs the same checks without recording a result.
  Commit first: it tests the commit in a worktree of its own. The Lint, Tests and
  E2E workflows run only by hand here.
- Image Scan still runs on GitHub when image or dependency files change, and a
  merge waits for it. It is the only check that builds the image.
- Merge an upstream sync with a merge commit, not a squash.
- A merge publishes the `:dev` image. It does not update any server.
