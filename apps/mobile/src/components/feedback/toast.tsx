import { useSegments } from "expo-router"
import { useEffect } from "react"
import { AccessibilityInfo, StyleSheet, Text, View } from "react-native"
import Animated, { Keyframe } from "react-native-reanimated"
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
const enterAnimation = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: RISE }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: EASE_OUT },
}).duration(Motion.duration.base)
const exitAnimation = new Keyframe({
  0: { opacity: 1, transform: [{ translateY: 0 }] },
  100: { opacity: 0, transform: [{ translateY: RISE }], easing: EASE_OUT },
}).duration(200)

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

  useEffect(() => {
    if (!toast) return
    AccessibilityInfo.announceForAccessibility(toast.message)
    const timer = setTimeout(() => hide(toast.id), TOAST_DURATION_MS)
    return () => clearTimeout(timer)
  }, [toast, hide])

  // The host stays mounted so the toast can animate out; keying by id swaps a replacement in.
  return (
    <View pointerEvents="box-none" style={[styles.host, { bottom: insets.bottom + clearance }]}>
      {toast ? (
        <Animated.View
          key={toast.id}
          entering={enterAnimation}
          exiting={exitAnimation}
          style={styles.toast}
          accessibilityLiveRegion="polite"
          testID="toast"
        >
          <Text style={styles.message} numberOfLines={2}>
            {toast.message}
          </Text>
          {toast.actionLabel && toast.onAction ? (
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={toast.actionLabel}
              onPress={() => {
                hide(toast.id)
                toast.onAction?.()
              }}
            >
              <Text style={styles.action}>{toast.actionLabel}</Text>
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
    // Absolute so a leaving toast never pushes its replacement around while both are on screen.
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
