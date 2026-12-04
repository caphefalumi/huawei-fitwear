import { useSegments } from "expo-router"
import { useEffect, useState } from "react"
import { AccessibilityInfo, StyleSheet, Text, View } from "react-native"
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { create } from "zustand"

import { Pressable } from "@/components/ui/pressable"
import { Palette as C } from "@/theme"
import { EASE_OUT } from "@/theme/easing"
import { Motion } from "@/theme/motion"

export const TOAST_DURATION_MS = 5000
const TAB_BAR_CLEARANCE = 72
const EDGE_GAP = 16

type Toast = {
  id: number
  message: string
  actionLabel?: string
  onAction?: () => void
}

type ToastState = {
  toast: Toast | null
  show: (toast: Omit<Toast, "id">) => number
  hide: (id?: number) => void
}

let nextId = 1

// Material snackbars fade and rise a short distance with no overshoot, and leave the way they
// came, a little faster than they arrived. Both use ease-out: an ease-in exit starts slow.
const RISE = 16
const EXIT_MS = 200

export const useToastStore = create<ToastState>((set, get) => ({
  toast: null,
  show: (toast) => {
    const id = nextId++
    set({ toast: { ...toast, id } })
    return id
  },
  hide: (id) => {
    if (id === undefined || get().toast?.id === id) set({ toast: null })
  },
}))

export const showToast = (toast: Omit<Toast, "id">) => useToastStore.getState().show(toast)
export const hideToast = (id?: number) => useToastStore.getState().hide(id)

export function ToastHost() {
  const toast = useToastStore((state) => state.toast)
  const hide = useToastStore((state) => state.hide)
  const insets = useSafeAreaInsets()
  const segments: string[] = useSegments()
  const clearance = segments[0] === "(tabs)" ? TAB_BAR_CLEARANCE : EDGE_GAP

  // A hidden toast stays rendered until it has faded out.
  const [shown, setShown] = useState(toast)
  if (toast && toast !== shown) setShown(toast)

  // Driven by a shared value, not `entering`/`exiting`: a toast mounted shortly after another
  // left could stay fully transparent on Android, which also hid its Undo.
  const progress = useSharedValue(0)
  const id = toast?.id
  useEffect(() => {
    if (id !== undefined) {
      progress.set(0)
      progress.set(withTiming(1, { duration: Motion.duration.base, easing: EASE_OUT }))
      return
    }
    progress.set(withTiming(0, { duration: EXIT_MS, easing: EASE_OUT }))
    const timer = setTimeout(() => setShown(null), EXIT_MS)
    return () => clearTimeout(timer)
  }, [id, progress])
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: (1 - progress.get()) * RISE }],
  }))

  useEffect(() => {
    if (!toast) return
    AccessibilityInfo.announceForAccessibility(toast.message)
    const timer = setTimeout(() => hide(toast.id), TOAST_DURATION_MS)
    return () => clearTimeout(timer)
  }, [toast, hide])

  return (
    <View pointerEvents="box-none" style={[styles.host, { bottom: insets.bottom + clearance }]}>
      {shown ? (
        <Animated.View
          key={shown.id}
          style={[styles.toast, animatedStyle]}
          pointerEvents={toast ? "auto" : "none"}
          accessibilityLiveRegion="polite"
          testID="toast"
        >
          <Text style={styles.message} numberOfLines={2}>
            {shown.message}
          </Text>
          {shown.actionLabel && shown.onAction ? (
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={shown.actionLabel}
              onPress={() => {
                hide(shown.id)
                shown.onAction?.()
              }}
            >
              <Text style={styles.action}>{shown.actionLabel}</Text>
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  host: {
    position: "absolute",
    left: 16,
    right: 16,
  },
  toast: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    backgroundColor: C.text,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  message: {
    flex: 1,
    fontSize: 13,
    color: C.onAccent,
  },
  action: {
    fontSize: 13,
    fontWeight: "700",
    color: C.accentSoft,
  },
})
