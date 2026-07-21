# FadeGuard — Vision Haircut Region Tracker (Web Demo)

## Live demo

https://upwork-demo-w938-computer-vison-emb.vercel.app


A browser-only proof of the Milestone 2 computer-vision pipeline for the FadeGuard automated
haircut project: detect head landmarks from a live webcam with MediaPipe FaceLandmarker
(client-side WASM, no server round-trip), derive a head-anchored "hairline" boundary from
those landmarks, smooth it with an exponential moving average plus edge hysteresis to stop
flicker, classify a draggable "clipper" marker as inside/outside that boundary, and surface the
exact binary ON/OFF signal that will eventually be written to the Arduino serial link.

## What it demonstrates

- **Live webcam tracking** — a mirrored camera feed rendered to canvas, with MediaPipe
  FaceLandmarker running entirely in the browser to locate forehead/chin landmarks each frame.
- **Head-anchored hairline boundary** — recomputed from the landmark stream every frame, so it
  follows the head as it moves, rotates, or changes distance from the camera.
- **Smoothing + hysteresis** — an EMA filter on the boundary position plus a dead-band around
  the clipper/boundary comparison, so tiny landmark jitter can't cause rapid ON/OFF flicker.
- **Draggable clipper + ON/OFF status** — drag the marker below the boundary for **ON**
  (`0x01`), above it for **OFF** (`0x00`); every state change is appended to a simulated serial
  log, exactly mirroring what the Arduino link will eventually receive.
- **Confidence gating** — status is forced **OFF** whenever tracking confidence drops below
  threshold or no face is detected, with the live confidence value always visible.
- **Seeded fallback (no camera required)** — if the webcam is denied or the MediaPipe model
  fails to load, the app automatically switches to a seeded demo: a procedurally drawn face with
  baked/simulated landmarks driving the exact same smoothing → hysteresis → status → serial-log
  pipeline. A "Simulate Turning Away" control lets you exercise the confidence-gating behavior
  (FR8) without needing to physically leave the camera. This is also what reviewers without a
  webcam will see, and it's what the automated test suite exercises end-to-end.

Note on scope: this PRD is pure computer vision with no LLM/AI feature, so there is no BYOK
settings screen here — that pattern only applies when a feature actually calls a language model.

## Running locally

```bash
pnpm install
pnpm dev
```

Then open http://localhost:3000 and allow camera access, or click "View Seeded Demo (No
Camera)" to see the fallback pipeline immediately.

### Tests

```bash
pnpm exec playwright install --with-deps chromium   # once
pnpm test
```

The behavioral tests run headless with no real camera attached, so they cover the seeded-demo
path end to end: boundary tracking/recompute, smoothing, drag-to-classify ON/OFF with serial
logging, confidence-gated forced OFF, hysteresis at the boundary edge, and the automatic
no-camera fallback itself.
