import { Image } from "expo-image"
import * as SplashScreen from "expo-splash-screen"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import Animated, { Keyframe } from "react-native-reanimated"
import { scheduleOnRN } from "react-native-worklets"

import { Palette } from "@/theme"
import { EASE_OUT } from "@/theme/easing"

/** A short crossfade into the app: the launch repeats daily, so it must not hold the user up. */
const DURATION = 250

export function AnimatedSplashOverlay() {
  const [animate, setAnimate] = useState(false)
  const [visible, setVisible] = useState(true)

  if (!visible) return null

  const splashKeyframe = new Keyframe({
    0: { opacity: 1 },
    100: { opacity: 0, easing: EASE_OUT },
  })

  const image = (
    <Image style={styles.splashImage} source={require("../../assets/images/voochealth-logo.png")} />
  )

  return animate ? (
    <Animated.View
      entering={splashKeyframe.duration(DURATION).withCallback((finished) => {
        "worklet"
        if (finished) {
          scheduleOnRN(setVisible, false)
        }
      })}
      style={styles.splashOverlay}
    >
      {image}
    </Animated.View>
  ) : (
    <View
      onLayout={() => {
        SplashScreen.hideAsync().finally(() => {
          setAnimate(true)
        })
      }}
      style={styles.splashOverlay}
    >
      {image}
    </View>
  )
}

const styles = StyleSheet.create({
  splashImage: {
    width: 128,
    height: 128,
  },
  splashOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: Palette.background,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1000,
  },
})
