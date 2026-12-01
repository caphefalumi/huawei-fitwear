/**
 * Shared motion values, so every screen moves with the same timing.
 *
 * Durations follow Material 3 and Apple HIG guidance: small feedback under 200 ms, element
 * enter/exit around 250 ms. Springs are critically damped enough that nothing wobbles twice.
 */
export const Motion = {
  duration: {
    fast: 150,
    base: 250,
    slow: 400,
  },
  /** Delay between items in a staggered entrance. */
  stagger: 50,
  /** Press-in scale for buttons and tappable cards (iOS and Material both shrink ~3%). */
  pressScale: 0.97,
  spring: {
    /** Quick, no-overshoot settle for press feedback. */
    press: { damping: 22, stiffness: 420, mass: 0.6 },
    /** Gentle settle with a little overshoot for things that arrive (toasts, badges). */
    enter: { damping: 16, stiffness: 180 },
  },
} as const
