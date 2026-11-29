# ScopeLace brand

- `mark.svg` / `mark-light.svg`: the app icon (favicon, extension icons). A
  **scope** ring with four sight marks around two threads woven across, one
  passing over the other, joining four endpoints: the **lace** of endpoints
  tied together by the tokens and IDs they share. The cyan point is the one to
  look at. Clear down to 16 px.
- `logo.svg` / `logo-light.svg`: mark and wordmark **SCOPE**​**LACE**, for the
  README and slides.
- Colours: ink `#e8eef7` on `#0a101c` (dark), `#0f1b2d` on white (light);
  accent **Signal cyan** `#48d9f5` (dark) / `#0a7f99` (light), the app's
  default accent (Settings → Appearance can change it).
- Line: *Open-Source AI Security Research Workbench*. Short: **Map · Test · Prove.**
- The geometry lives once in `apps/dashboard/src/components/mark-geometry.ts`.
  In the app the mark is `Mark` in `layout.tsx` (ink in `currentColor`, the
  point in the accent); `AnimatedMark` in `auth-gate.tsx` draws it in (ring,
  sight marks, threads, endpoints, then the point lands). The sign-in page shows
  the mark as a cloud of points (`ParticleMark` in `particle-mark.tsx`): it
  assembles, scans while the password is checked, shakes on a wrong one and
  flashes on a right one.
- The extension's PNG icons are rendered from `mark.svg` at 16, 48 and 128 px.


## Exports

`exports/` holds ready-made PNGs rendered from `mark.svg`, `logo.svg` and
`logo-light.svg`: the mark (512 and 1024 px), the wordmark on transparent
(dark and light), icons (16 to 180 px; 16, 48 and 128 are the browser
extension's), a 400 px profile picture, the GitHub social preview
(1280×640) and LinkedIn images (banner 1584×396, company cover 1128×191).
