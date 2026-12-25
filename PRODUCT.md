# Product

<!-- impeccable:product-schema 1 -->

Product facts for interface work. [CONSTITUTION.md](CONSTITUTION.md) decides
scope; this file summarises who the interface serves. Entries marked
"inferred" come from the repository, not from an interview.

## Platform

web

## Users

- People organising a workshop, van or drawer who own a 3D printer and use
  Gridfinity. They photograph tools at the bench, usually on a phone, then
  arrange and export bins (inferred).
- Mostly single-user, self-hosted installs. Hosted, multi-account installs also
  exist.

## Product Purpose

Turn a photo of real tools on a sheet of paper into fitted, printable
Gridfinity bins. Success is a printed bin the tool drops into the first time.

## Positioning

The sheet of paper gives the scale, so an ordinary photo produces outlines in
real millimetres.

## Operating Context

- Photo, paper corners, trace, library, project, bin, print.
- Capture happens at a bench on a phone. Arranging and exporting often happen at
  a desk (inferred).
- Bins are measured in 42 mm grid units and 7 mm height units.

## Capabilities and Constraints

- The core workflow runs locally with no account, API key or network
  connection. The interface must not load fonts, scripts or images from a third
  party.
- Traces and anything else that affects the print stay inspectable and
  correctable.
- The preview has to agree with the exported geometry.
- Light and dark themes are both supported.

## Brand Commitments

- Name: Tracefinity. Mark: `frontend/public/favicon.svg`, a square with a traced
  outline.
- British English in interface copy.

## Evidence on Hand

- Guides with real photos: `docs/guides/`.
- No testimonials, customer names or benchmarks. Do not invent any.

## Product Principles

1. The tool's outline is the content. Everything else frames it.
2. Say sizes in millimetres and grid units, next to the thing they measure.
3. Every screen works one-handed on a phone.
4. Failures are visible, specific and recoverable.

## Accessibility & Inclusion

WCAG 2.2 AA contrast in both themes. State is never shown by colour alone.
Touch targets are at least 44 px on coarse pointers. Reduced motion is
respected.
