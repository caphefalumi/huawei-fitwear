import { Easing } from "react-native-reanimated"

import { Motion } from "./motion"

export const EASE_OUT = Easing.bezier(...Motion.curve.out)
export const EASE_IN_OUT = Easing.bezier(...Motion.curve.inOut)
export const EASE_SHEET = Easing.bezier(...Motion.curve.sheet)
