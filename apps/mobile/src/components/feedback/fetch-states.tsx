import { useEffect, useRef, useState, type ReactNode } from "react"
import { AccessibilityInfo, ActivityIndicator, StyleSheet, Text, View } from "react-native"
import Animated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated"

import { Pressable } from "@/components/ui/pressable"
import { Palette as C } from "@/theme"
import { Motion } from "@/theme/motion"

export function LoadingSkeleton({
  label = "Loading",
  rows = 3,
}: {
  label?: string
  rows?: number
}) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    setVisible(false)
    const timer = setTimeout(() => setVisible(true), 250)
    return () => clearTimeout(timer)
  }, [label, rows])
  const reduced = useReducedMotion()
  if (!visible) return null
  const lines = Array.from({ length: rows }, (_, index) => (
    <View
      key={index}
      style={[
        styles.skeletonLine,
        index === 0 && styles.skeletonHeading,
        { width: index === 1 ? "72%" : "100%" },
      ]}
    />
  ))
  // Under Reduce Motion the lines hold still.
  return reduced ? (
    <View accessibilityLabel={label} accessibilityLiveRegion="polite" style={styles.skeleton}>
      {lines}
    </View>
  ) : (
    <PulsingSkeleton label={label}>{lines}</PulsingSkeleton>
  )
}

/** Placeholder lines that breathe while content loads, as iOS and Material skeletons do. */
function PulsingSkeleton({ label, children }: { label: string; children: ReactNode }) {
  const pulse = useSharedValue(1)
  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(0.45, { duration: 900, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    )
  }, [pulse])
  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }))
  return (
    <Animated.View
      entering={FadeIn.duration(Motion.duration.fast)}
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      style={[styles.skeleton, pulseStyle]}
    >
      {children}
    </Animated.View>
  )
}

export function FetchErrorState({
  title = "Could not load this information",
  message,
  onRetry,
  retrying = false,
  onBack,
  retrySuccessMessage = "Updated successfully.",
  onRetrySuccess,
}: {
  title?: string
  message: string
  onRetry?: () => void | Promise<unknown>
  retrying?: boolean
  onBack?: () => void
  retrySuccessMessage?: string
  onRetrySuccess?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [recovered, setRecovered] = useState(false)
  const retryLock = useRef(false)
  const runRetry = async () => {
    if (!onRetry || retryLock.current || retrying) return
    retryLock.current = true
    setBusy(true)
    setRecovered(false)
    try {
      await onRetry()
      setRecovered(true)
      onRetrySuccess?.()
      void AccessibilityInfo.announceForAccessibility(retrySuccessMessage)
    } catch {
      // Keep the visible error; the caller retains the failed state.
    } finally {
      retryLock.current = false
      setBusy(false)
    }
  }
  if (recovered) {
    return (
      <Animated.View
        entering={FadeIn.duration(Motion.duration.base)}
        accessibilityRole="summary"
        accessibilityLiveRegion="polite"
        style={styles.success}
      >
        <Text style={styles.successTitle}>{retrySuccessMessage}</Text>
      </Animated.View>
    )
  }
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
      <Text accessibilityLabel="Warning" style={styles.icon}>
        !
      </Text>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text style={styles.message}>{message}</Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Try again"
          accessibilityState={{ disabled: busy || retrying, busy: busy || retrying }}
          disabled={busy || retrying}
          onPress={() => void runRetry()}
          pressScale={Motion.pressScale}
          style={styles.retry}
        >
          {busy || retrying ? (
            <ActivityIndicator color={C.onAccent} />
          ) : (
            <Text style={styles.retryText}>Try again</Text>
          )}
        </Pressable>
      ) : null}
      {onBack ? (
        <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}>
          <Text style={styles.backText}>Go back</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  skeleton: { gap: 12, paddingVertical: 12 },
  skeletonLine: { height: 14, borderRadius: 7, backgroundColor: C.card },
  skeletonHeading: { height: 22, width: "58%" },
  error: {
    alignItems: "flex-start",
    gap: 8,
    borderColor: C.border,
    borderWidth: 1,
    borderRadius: 12,
    backgroundColor: C.surface,
    padding: 16,
  },
  icon: {
    color: C.accent,
    borderColor: C.accent,
    borderWidth: 2,
    borderRadius: 99,
    width: 24,
    height: 24,
    textAlign: "center",
    fontWeight: "700",
  },
  title: { color: C.text, fontSize: 16, fontWeight: "600" },
  message: { color: C.textMuted, fontSize: 14, lineHeight: 20 },
  retry: {
    minWidth: 100,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.accent,
    borderRadius: 10,
    paddingHorizontal: 18,
    marginTop: 4,
  },
  retryText: { color: C.onAccent, fontSize: 15, fontWeight: "600" },
  back: { minHeight: 48, justifyContent: "center", paddingHorizontal: 8 },
  backText: { color: C.accent, fontSize: 15, fontWeight: "600" },
  success: {
    gap: 4,
    borderColor: C.border,
    borderWidth: 1,
    borderRadius: 12,
    backgroundColor: C.surface,
    padding: 16,
  },
  successTitle: { color: C.text, fontSize: 14, lineHeight: 20, fontWeight: "600" },
})
