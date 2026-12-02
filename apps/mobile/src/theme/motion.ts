/**
 * Shared motion values, so every screen moves with the same timing.
 *
 * UI motion stays under 300 ms; press feedback is 100-150 ms. Entering and leaving use a strong
 * ease-out, movement across the screen an ease-in-out, and nothing uses ease-in, which starts
 * slow at the moment the user is watching. Only a finger-driven release springs.
 */
export const Motion = {
  duration: {
    /** Press-in and press-out feedback. */
    press: 120,
    fast: 150,
    base: 250,
    slow: 400,
  },
  /** Delay between items in a staggered entrance. */
  stagger: 50,
  /** Press-in scale for buttons and tappable cards (iOS and Material both shrink ~3%). */
  pressScale: 0.97,
  /** Cubic-bezier control points, shared by Reanimated easings and CSS transitions. */
  curve: {
    /** Entering, leaving and press feedback. */
    out: [0.23, 1, 0.32, 1],
    /** Moving or morphing on screen, such as a selection indicator. */
    inOut: [0.77, 0, 0.175, 1],
    /** The iOS sheet curve: a steep start and a soft landing. */
    sheet: [0.32, 0.72, 0, 1],
  },
  spring: {
    /** A sheet released by the finger, carrying the release velocity. */
    sheet: { duration: 300, dampingRatio: 0.8 },
    /** Settling with no overshoot, when no finger threw it. */
    settle: { duration: 300, dampingRatio: 1 },
  },
} as const

type Curve = readonly [number, number, number, number]

/** The curve as a CSS `cubic-bezier()`, for Reanimated CSS transitions. */
export const cssCurve = (curve: Curve) => `cubic-bezier(${curve.join(", ")})`
