export const CANVAS_WIDTH = 640;
export const CANVAS_HEIGHT = 480;

/** Fraction of face height projected above the forehead landmark to approximate the hairline. */
export const HAIRLINE_OFFSET_RATIO = 0.16;

/** Below this smoothed detection-presence confidence, status is forced OFF regardless of the clipper position. */
export const CONFIDENCE_THRESHOLD = 0.5;

/** Dead-band (px) around the hairline the clipper must clear before the ON/OFF classification flips. */
export const HYSTERESIS_PX = 6;

/** Exponential moving average factor applied to the hairline position. */
export const SMOOTHING_ALPHA = 0.12;

/** Exponential moving average factor applied to the confidence signal (reacts faster than the boundary). */
export const CONFIDENCE_ALPHA = 0.15;

/** How often React-visible state (line position, confidence, status) is committed; the canvas redraws every animation frame regardless. */
export const STATE_UPDATE_INTERVAL_MS = 66;

export const SERIAL_BYTES = { ON: "0x01", OFF: "0x00" } as const;

/** Baked seed data driving the no-camera fallback (FR10) and the simulated "look away" control (FR8). */
export const SEED = {
  foreheadY: 0.32,
  chinY: 0.86,
  faceCenterX: 0.5,
  faceHalfWidth: 0.16,
  confidence: 0.93,
};

export type SerialStatus = "ON" | "OFF";

export function emaSmooth(previous: number, next: number, alpha: number = SMOOTHING_ALPHA): number {
  return previous + alpha * (next - previous);
}

export function classifyWithHysteresis(
  clipperY: number,
  lineY: number,
  previous: SerialStatus,
  hysteresisPx: number = HYSTERESIS_PX
): SerialStatus {
  const delta = clipperY - lineY;
  if (delta > hysteresisPx) return "ON";
  if (delta < -hysteresisPx) return "OFF";
  return previous;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Deterministic seeded "head movement" used only in demo mode: a stepped offset
 * so the exponential smoothing pipeline has something visible to smooth out,
 * exercising the same code path that live per-frame landmark noise would.
 */
export function demoDriftOffsetPx(elapsedMs: number): number {
  const pattern = [-10, 0, 10, 0];
  const safeElapsed = Math.max(elapsedMs, 0);
  const index = Math.floor(safeElapsed / 400) % pattern.length;
  return pattern[index];
}
