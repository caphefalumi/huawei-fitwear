import { useEffect, useRef, useState, type ReactNode } from "react"
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Pressable as ScrimPressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native"
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler"
import { KeyboardAvoidingView } from "react-native-keyboard-controller"
import Animated, {
  cancelAnimation,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { scheduleOnRN } from "react-native-worklets"

import { CloseButton } from "@/components/ui/close-button"
import { Pressable } from "@/components/ui/pressable"
import { Palette as C } from "@/theme"
import { EASE_OUT } from "@/theme/easing"
import { Motion } from "@/theme/motion"

type SheetProps = {
  visible: boolean
  title: string
  onClose: () => void
  onDismiss?: () => void
  children: ReactNode
}

/** Where a flick would come to rest: Apple's exponential decay, as UIScrollView projects it. */
function project(velocity: number) {
  "worklet"
  const rate = 0.998
  return ((velocity / 1000) * rate) / (1 - rate)
}

/** Past the top the sheet follows less and less, instead of stopping dead. */
function rubberband(overshoot: number, dimension: number) {
  "worklet"
  const constant = 0.55
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot))
}

/** A flick or a drag that would carry the sheet this far down closes it. */
const DISMISS_FRACTION = 0.4
/** Closing is quicker than opening: the user has finished with it. */
const CLOSE = { duration: 250, dampingRatio: 1, overshootClamping: true }

/**
 * Bottom sheet over a scrim, matching the Figma "Input sheet" frames. It rises from the bottom
 * edge and can be dragged down by its header to close, as iOS and Android sheets can, and the
 * scrim follows its position. Under Reduce Motion it fades instead of sliding.
 */
export function Sheet({ visible, title, onClose, onDismiss, children }: SheetProps) {
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  const { height: windowHeight } = useWindowDimensions()
  const [presented, setPresented] = useState(visible)
  const dismissCallback = useRef(onDismiss)
  const closeCallback = useRef(onClose)
  const shown = useRef(visible)
  const content = useRef({ title, children })
  useEffect(() => {
    dismissCallback.current = onDismiss
    closeCallback.current = onClose
    shown.current = visible
    if (visible) content.current = { title, children }
  }, [onDismiss, onClose, visible, title, children])

  /** How far below its resting place the sheet is; it starts below the screen. */
  const offset = useSharedValue(reduced ? 0 : windowHeight)
  const height = useSharedValue(0)
  /** Opacity for Reduce Motion, where the sheet fades rather than slides. */
  const fade = useSharedValue(reduced ? 0 : 1)
  const start = useSharedValue(0)
  const releaseVelocity = useSharedValue(0)
  const waitingForLayout = useRef(false)

  useEffect(() => {
    const finish = () => {
      setPresented(false)
      dismissCallback.current?.()
    }
    if (visible) {
      setPresented(true)
      if (reduced) {
        offset.set(0)
        fade.set(withTiming(1, { duration: Motion.duration.base, easing: EASE_OUT }))
      } else if (height.get() > 0) {
        // Reopened while closing: it turns around from where it is.
        offset.set(withSpring(0, Motion.spring.settle))
      } else {
        waitingForLayout.current = true
      }
      return
    }
    const done = (finished?: boolean) => {
      "worklet"
      if (finished) scheduleOnRN(finish)
    }
    if (reduced) {
      fade.set(withTiming(0, { duration: Motion.duration.fast, easing: EASE_OUT }, done))
      return
    }
    // A drag that closed the sheet hands its speed on, so it leaves the finger without a seam.
    const velocity = releaseVelocity.get()
    releaseVelocity.set(0)
    offset.set(withSpring(height.get() || windowHeight, { ...CLOSE, velocity }, done))
  }, [visible, reduced, offset, fade, height, releaseVelocity, windowHeight])

  const requestClose = () => {
    closeCallback.current()
    // The owner may keep the sheet open, for example to ask about unsaved changes first; then
    // it springs back into place.
    requestAnimationFrame(() => {
      if (shown.current) offset.set(withSpring(0, Motion.spring.sheet))
    })
  }

  const drag = usePanGesture({
    // Dragging stays under Reduce Motion: the user is the one moving the sheet.
    enabled: visible,
    activeOffsetY: [-10, 10],
    onActivate: () => {
      cancelAnimation(offset)
      start.set(offset.get())
    },
    onUpdate: (event) => {
      const next = start.get() + event.translationY
      offset.set(next >= 0 ? next : rubberband(next, Math.max(1, height.get())))
    },
    onDeactivate: (event) => {
      const projected = offset.get() + project(event.velocityY)
      if (!event.canceled && projected > height.get() * DISMISS_FRACTION) {
        releaseVelocity.set(event.velocityY)
        scheduleOnRN(requestClose)
      } else {
        offset.set(withSpring(0, { ...Motion.spring.sheet, velocity: event.velocityY }))
      }
    },
  })

  const sheetStyle = useAnimatedStyle(() => ({
    opacity: fade.get(),
    transform: [{ translateY: offset.get() }],
  }))
  // One source of truth: the scrim is exactly as faded as the sheet is lowered, even mid-drag.
  const scrimStyle = useAnimatedStyle(() => ({
    opacity:
      fade.get() *
      interpolate(offset.get(), [0, Math.max(1, height.get())], [1, 0], Extrapolation.CLAMP),
  }))

  const displayed = visible ? { title, children } : content.current

  useEffect(() => {
    if (!visible) return
    if (Keyboard.isVisible()) Keyboard.dismiss()
    return () => Keyboard.dismiss()
  }, [visible])

  return (
    <Modal
      visible={visible || presented}
      transparent
      animationType="none"
      onRequestClose={() => {
        if (visible) onClose()
      }}
    >
      {/* A modal is its own window on Android, so gestures need their own root inside it. */}
      <GestureHandlerRootView style={styles.backdrop} pointerEvents={visible ? "auto" : "none"}>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]}
        />
        <KeyboardAvoidingView behavior="padding" automaticOffset style={styles.keyboardArea}>
          <ScrimPressable
            accessible={false}
            importantForAccessibility="no"
            style={styles.backdropFill}
            onPress={onClose}
          />
          <Animated.View
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
            onLayout={(event) => {
              const measured = event.nativeEvent.layout.height
              height.set(measured)
              if (!waitingForLayout.current) return
              waitingForLayout.current = false
              offset.set(measured)
              offset.set(withSpring(0, Motion.spring.settle))
            }}
            style={[styles.sheet, { paddingBottom: 20 + insets.bottom }, sheetStyle]}
          >
            <GestureDetector gesture={drag}>
              <View style={styles.dragArea}>
                <View style={styles.grabber} />
                <View style={styles.header}>
                  <Text accessibilityRole="header" style={styles.title}>
                    {displayed.title}
                  </Text>
                  <CloseButton label={`Close ${displayed.title}`} onPress={onClose} />
                </View>
              </View>
            </GestureDetector>
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              {displayed.children}
            </ScrollView>
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  )
}

export function SheetField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {children}
    </View>
  )
}

export function SheetActions({
  primaryLabel,
  secondaryLabel,
  onPrimary,
  onSecondary,
  primaryDisabled = false,
  secondaryDisabled = false,
  busy = false,
  primaryAccessibilityLabel,
}: {
  primaryLabel: string
  secondaryLabel: string
  onPrimary: () => void
  onSecondary: () => void
  primaryDisabled?: boolean
  secondaryDisabled?: boolean
  busy?: boolean
  primaryAccessibilityLabel?: string
}) {
  return (
    <View style={styles.actions}>
      <Pressable
        style={styles.primaryButton}
        disabled={primaryDisabled}
        accessibilityLabel={primaryAccessibilityLabel}
        accessibilityState={{ busy }}
        onPress={onPrimary}
      >
        <View style={styles.primaryContent}>
          {busy ? <ActivityIndicator color={C.onAccent} size="small" /> : null}
          <Text style={styles.primaryLabel}>{primaryLabel}</Text>
        </View>
      </Pressable>
      <Pressable style={styles.secondaryButton} disabled={secondaryDisabled} onPress={onSecondary}>
        <Text style={styles.secondaryLabel}>{secondaryLabel}</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
  },
  scrim: {
    backgroundColor: "rgba(37, 35, 33, 0.4)",
  },
  keyboardArea: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdropFill: {
    flex: 1,
  },
  sheet: {
    maxHeight: "86%",
    backgroundColor: C.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 24,
    paddingTop: 8,
    gap: 14,
  },
  /** The grabber and title: the part of the sheet that can be dragged. */
  dragArea: {
    gap: 10,
  },
  grabber: {
    alignSelf: "center",
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: C.border,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  title: {
    flex: 1,
    fontSize: 22,
    fontWeight: "600",
    color: C.text,
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  scrollContent: {
    gap: 14,
    paddingBottom: 4,
  },
  field: {
    backgroundColor: C.background,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 14,
    gap: 6,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: "500",
    color: C.textMuted,
  },
  actions: {
    gap: 10,
    paddingTop: 6,
  },
  primaryButton: {
    minHeight: 52,
    padding: 12,
    borderRadius: 16,
    backgroundColor: C.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryContent: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  primaryLabel: {
    fontSize: 15,
    fontWeight: "600",
    color: C.onAccent,
  },
  secondaryButton: {
    minHeight: 48,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: C.text,
  },
})
