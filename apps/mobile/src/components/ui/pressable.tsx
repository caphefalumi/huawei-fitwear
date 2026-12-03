import { useState } from "react"
import {
  Pressable as RNPressable,
  StyleSheet,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native"
import Animated, { cubicBezier, useReducedMotion } from "react-native-reanimated"

import { Motion } from "@/theme/motion"

// Tests that stub Reanimated partially have no createAnimatedComponent; those stubs also report
// Reduce Motion, so the scaling pressable is never rendered there.
const AnimatedPressable =
  typeof Animated?.createAnimatedComponent === "function"
    ? Animated.createAnimatedComponent(RNPressable)
    : (RNPressable as never)

type Props = PressableProps & {
  /**
   * Shrink to this scale while held — the press feedback iOS and Material use for buttons and
   * cards. Leave unset for rows and icons, which dim instead.
   */
  pressScale?: number
}

/** Pressable with shared press feedback and a web-only hover state. */
export function Pressable({ pressScale, ...props }: Props) {
  // Under Reduce Motion a scaling press falls back to the dim.
  const reduced = useReducedMotion()
  return pressScale && !reduced ? (
    <ScalePressable {...props} pressScale={pressScale} />
  ) : (
    <DimPressable {...props} />
  )
}

function a11y({ accessibilityRole = "button", accessibilityState, disabled }: PressableProps) {
  return {
    accessibilityRole,
    accessibilityState: {
      ...accessibilityState,
      disabled: disabled ?? accessibilityState?.disabled,
    },
  }
}

function DimPressable(props: PressableProps) {
  const { style, disabled, onPress } = props
  const interactive = !disabled && !!onPress

  return (
    <RNPressable
      {...props}
      {...a11y(props)}
      style={(state) => [
        styles.target,
        typeof style === "function" ? style(state) : style,
        interactive && (state as { hovered?: boolean }).hovered && styles.hovered,
        interactive && state.pressed && styles.pressed,
      ]}
    />
  )
}

function ScalePressable({ pressScale, ...props }: PressableProps & { pressScale: number }) {
  const { style, disabled, onPress, onPressIn, onPressOut, onHoverIn, onHoverOut } = props
  const interactive = !disabled && !!onPress
  const [pressed, setPressed] = useState(false)
  const [hovered, setHovered] = useState(false)

  // Animated components take a plain style, so press and hover are tracked here.
  const resolved: StyleProp<ViewStyle> =
    typeof style === "function" ? style({ pressed, hovered } as never) : style

  return (
    <AnimatedPressable
      {...props}
      {...a11y(props)}
      onPressIn={(event) => {
        setPressed(true)
        onPressIn?.(event)
      }}
      onPressOut={(event) => {
        setPressed(false)
        onPressOut?.(event)
      }}
      onHoverIn={(event) => {
        setHovered(true)
        onHoverIn?.(event)
      }}
      onHoverOut={(event) => {
        setHovered(false)
        onHoverOut?.(event)
      }}
      style={[
        styles.target,
        resolved,
        interactive && hovered && styles.hovered,
        {
          // A press is a discrete change, so it eases rather than springs, inside the 100-150 ms budget.
          transitionProperty: "transform",
          transitionDuration: Motion.duration.press,
          transitionTimingFunction: cubicBezier(...Motion.curve.out),
          transform: [{ scale: interactive && pressed ? pressScale : 1 }],
        },
      ]}
    />
  )
}

const styles = StyleSheet.create({
  target: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: "center",
  },
  hovered: {
    opacity: 0.85,
  },
  pressed: {
    opacity: 0.7,
  },
})
