import { Easing } from "react-native-reanimated"

import { Motion } from "./motion"

/** Strong ease-out: entering, leaving and press feedback. */
export const EASE_OUT = Easing.bezier(...Motion.curve.out)
/** Strong ease-in-out: moving or morphing on screen. */
export const EASE_IN_OUT = Easing.bezier(...Motion.curve.inOut)
/** The iOS sheet curve. */
export const EASE_SHEET = Easing.bezier(...Motion.curve.sheet)
