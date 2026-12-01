import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react"
import { ActivityIndicator, StyleSheet, Text, View } from "react-native"
import Animated, { FadeInDown, FadeOutUp, useReducedMotion } from "react-native-reanimated"

import { captureException } from "@/lib/analytics/posthog"
import { Motion } from "@/theme/motion"

const MealScanScene = lazy(() => import("./meal-scan-scene"))

const ON_DARK = "#FFFFFF"
const STAGE = 210
/** How long each step of the status copy stays up. */
export const SCAN_STEP_MS = 1800
/**
 * What the wait is spent on, in order. It stops on the last step rather than looping, so a slow
 * analysis never seems to start over.
 */
export const SCAN_STEPS = [
  "Finding the foods…",
  "Estimating portions…",
  "Counting calories…",
  "Balancing the macros…",
]

/** Shows the spinner instead when the device can't draw the 3D scene. */
class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    captureException(error)
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/**
 * The wait while a meal photo is analyzed: a plate being scanned in 3D, with status copy that
 * walks through the steps, as meal-scan apps do. Under Reduce Motion it is a plain spinner.
 */
export function MealScanAnimation() {
  const reduced = useReducedMotion()
  const [step, setStep] = useState(0)

  useEffect(() => {
    const timer = setInterval(
      () => setStep((current) => Math.min(current + 1, SCAN_STEPS.length - 1)),
      SCAN_STEP_MS,
    )
    return () => clearInterval(timer)
  }, [])

  const spinner = <ActivityIndicator size="large" color={ON_DARK} />

  return (
    // Screen readers hear one steady label, not every step of the copy.
    <View accessible accessibilityLabel="Analyzing your meal" style={styles.root}>
      <View
        style={styles.stage}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        {reduced ? (
          spinner
        ) : (
          <SceneBoundary fallback={spinner}>
            <Suspense fallback={spinner}>
              <View style={styles.canvas}>
                <MealScanScene />
              </View>
            </Suspense>
          </SceneBoundary>
        )}
      </View>
      <Text style={styles.title}>Analyzing your meal</Text>
      <View style={styles.stepSlot}>
        {reduced ? (
          <Text style={styles.step} testID="meal-scan-step">
            {SCAN_STEPS[step]}
          </Text>
        ) : (
          <Animated.Text
            key={step}
            entering={FadeInDown.duration(Motion.duration.base)}
            exiting={FadeOutUp.duration(Motion.duration.fast)}
            style={styles.step}
            testID="meal-scan-step"
          >
            {SCAN_STEPS[step]}
          </Animated.Text>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { alignItems: "center", gap: 6 },
  stage: { width: STAGE, height: STAGE, alignItems: "center", justifyContent: "center" },
  canvas: { width: STAGE, height: STAGE },
  title: { fontSize: 17, fontWeight: "600", textAlign: "center", color: ON_DARK },
  // A fixed height keeps the title still while the steps slide past.
  stepSlot: { height: 20, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  step: { fontSize: 13, color: "rgba(255,255,255,0.75)", textAlign: "center" },
})
