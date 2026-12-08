import * as Haptics from "expo-haptics"
import { useMemo } from "react"
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native"
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated"
import Svg, { Path } from "react-native-svg"

import { Pressable } from "@/components/ui/pressable"
import { EASE_OUT } from "@/theme/easing"
import { Motion } from "@/theme/motion"

import { MOOD_TEXT, STAGE_TEXT, type PetMood, type PetStage } from "../utils/streak"
import { EYE_LINE_Y, petLayers, VIEW_BOX, type Shape } from "./vooc-art"

/** Below this the effects and the medal would be specks, so the head is cropped closer. */
const COMPACT_BELOW = 64

type Props = {
  mood: PetMood
  stage: PetStage
  size: number
  /**
   * Breathes, blinks and moves its mood's effects, and hops when tapped. For the streak screen,
   * where the pet is the subject; a pet on a screen seen many times a day stays still.
   */
  alive?: boolean
  style?: StyleProp<ViewStyle>
}

export function Pet({ mood, stage, size, alive = false, style }: Props) {
  const reduced = useReducedMotion()
  const moving = alive && !reduced
  const view = size < COMPACT_BELOW ? "compact" : "full"
  const layers = useMemo(() => petLayers(mood, stage, view), [mood, stage, view])
  const label = `${STAGE_TEXT[stage]}, ${MOOD_TEXT[mood].title.toLowerCase()}`

  if (!moving)
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        style={[{ width: size, height: size }, style]}
      >
        <Art shapes={[...layers.head, ...layers.eyes, ...layers.face, ...layers.fx]} view={view} />
      </View>
    )
  return <LivePet mood={mood} size={size} view={view} layers={layers} label={label} style={style} />
}

function LivePet({
  mood,
  size,
  view,
  layers,
  label,
  style,
}: {
  mood: PetMood
  size: number
  view: keyof typeof VIEW_BOX
  layers: ReturnType<typeof petLayers>
  label: string
  style?: StyleProp<ViewStyle>
}) {
  const lift = useSharedValue(0)
  const hopStyle = useAnimatedStyle(() => ({ transform: [{ translateY: lift.get() }] }))
  const fx = FX_MOTION[mood]

  // The press squashes it (the shared press scale); letting go makes it jump and land.
  function hop() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {})
    lift.set(
      withSequence(
        withTiming(-size * 0.09, { duration: 150, easing: EASE_OUT }),
        withSpring(0, { duration: 450, dampingRatio: 0.5 }),
      ),
    )
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Makes your voọc hop"
      pressScale={Motion.pressScale}
      onPress={hop}
      style={[{ width: size, height: size }, style]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, hopStyle]}>
        <Animated.View style={[StyleSheet.absoluteFill, BREATHE]}>
          <Art shapes={layers.head} view={view} />
          {layers.eyes.length ? (
            <Animated.View
              style={[StyleSheet.absoluteFill, BLINK, { transformOrigin: eyeOrigin(view) }]}
            >
              <Art shapes={layers.eyes} view={view} />
            </Animated.View>
          ) : null}
          <Art shapes={layers.face} view={view} />
          {layers.fx.length ? (
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                fx && {
                  animationName: fx.keyframes(size),
                  animationDuration: fx.duration,
                  animationIterationCount: "infinite",
                  animationDirection: fx.alternate ? "alternate" : "normal",
                  animationTimingFunction: "ease-in-out",
                },
              ]}
            >
              <Art shapes={layers.fx} view={view} />
            </Animated.View>
          ) : null}
        </Animated.View>
      </Animated.View>
    </Pressable>
  )
}

function Art({ shapes, view }: { shapes: Shape[]; view: keyof typeof VIEW_BOX }) {
  return (
    // The accessible parent speaks for the drawing, so the shapes need no labels of their own.
    <Svg style={StyleSheet.absoluteFill} viewBox={VIEW_BOX[view].join(" ")}>
      {shapes.map((shape, index) => (
        <Path
          key={index}
          d={shape.d}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          strokeLinecap={shape.round ? "round" : undefined}
          strokeLinejoin={shape.round ? "round" : undefined}
        />
      ))}
    </Svg>
  )
}

// Motion lives in CSS keyframes, so it runs on the UI thread and React never re-renders for it.

/** A slow breath, rising from the bottom of the head. */
const BREATHE = {
  transformOrigin: "50% 88%",
  animationName: { from: { transform: [{ scale: 1 }] }, to: { transform: [{ scale: 1.025 }] } },
  animationDuration: 1800,
  animationIterationCount: "infinite",
  animationDirection: "alternate",
  animationTimingFunction: "ease-in-out",
} as const

/** Where the eyes sit in the drawing, so a blink closes them around their middle. */
function eyeOrigin(view: keyof typeof VIEW_BOX) {
  const [, top, , height] = VIEW_BOX[view]
  return `50% ${(((EYE_LINE_Y - top) / height) * 100).toFixed(1)}%`
}

/** A blink every five seconds. */
const BLINK = {
  animationName: {
    "0%": { transform: [{ scaleY: 1 }] },
    "93%": { transform: [{ scaleY: 1 }] },
    "95.5%": { transform: [{ scaleY: 0.1 }] },
    "98%": { transform: [{ scaleY: 1 }] },
    "100%": { transform: [{ scaleY: 1 }] },
  },
  animationDuration: 5000,
  animationIterationCount: "infinite",
  animationTimingFunction: "linear",
} as const

type FxMotion = {
  keyframes: (size: number) => Record<string, ViewStyle>
  duration: number
  alternate: boolean
}

const twinkle: FxMotion["keyframes"] = () => ({
  from: { opacity: 1, transform: [{ scale: 1 }] },
  to: { opacity: 0.45, transform: [{ scale: 0.96 }] },
})

/** How each mood's effects move: stars twinkle, dots pulse, steam puffs and tears run. */
const FX_MOTION: Partial<Record<PetMood, FxMotion>> = {
  happy: { keyframes: twinkle, duration: 1400, alternate: true },
  veryHappy: { keyframes: twinkle, duration: 900, alternate: true },
  waiting: {
    keyframes: () => ({ from: { opacity: 0.25 }, to: { opacity: 1 } }),
    duration: 800,
    alternate: true,
  },
  annoyed: {
    keyframes: () => ({
      from: { transform: [{ scale: 1 }] },
      to: { transform: [{ scale: 1.04 }] },
    }),
    duration: 500,
    alternate: true,
  },
  fuming: {
    keyframes: (size) => ({
      from: { opacity: 0.6, transform: [{ translateY: 0 }] },
      to: { opacity: 1, transform: [{ translateY: -size * 0.02 }] },
    }),
    duration: 450,
    alternate: true,
  },
  lonely: {
    keyframes: (size) => ({
      "0%": { opacity: 1, transform: [{ translateY: 0 }] },
      "70%": { opacity: 0, transform: [{ translateY: size * 0.05 }] },
      "100%": { opacity: 0, transform: [{ translateY: 0 }] },
    }),
    duration: 2400,
    alternate: false,
  },
  crying: {
    keyframes: (size) => ({
      from: { transform: [{ translateY: 0 }] },
      to: { transform: [{ translateY: size * 0.015 }] },
    }),
    duration: 600,
    alternate: true,
  },
}
