import { useQueryClient } from "@tanstack/react-query"
import { useNetworkState } from "expo-network"
import { StyleSheet, Text, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { useAuth } from "@/features/auth"
import { usePendingUploads } from "@/lib/offline/outbox"
import { Palette as C } from "@/theme"

/** When the newest of the saved account data was read from the server. */
function savedAt(times: number[]) {
  const newest = Math.max(0, ...times)
  if (!newest) return null
  const date = new Date(newest)
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  const today = date.toDateString() === new Date().toDateString()
  return today
    ? time
    : `${date.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`
}

export function NetworkStatusBanner() {
  const state = useNetworkState()
  const { offline } = useAuth()
  const insets = useSafeAreaInsets()
  const pending = usePendingUploads()
  const client = useQueryClient()
  const disconnected = state.isInternetReachable === false || state.isConnected === false
  if (!offline && !disconnected) return null
  const updated = savedAt(
    client
      .getQueryCache()
      .getAll()
      .filter(({ queryKey }) => ["meals", "workouts", "health"].includes(String(queryKey[0])))
      .map((query) => query.state.dataUpdatedAt),
  )
  const message = [
    disconnected ? "No internet connection." : "Can't reach VoocHealth.",
    updated ? `Showing information saved ${updated}.` : "Saved information may be out of date.",
    pending ? `${pending} ${pending === 1 ? "change" : "changes"} waiting to upload.` : null,
  ]
    .filter(Boolean)
    .join(" ")

  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[
        styles.banner,
        {
          paddingTop: Math.max(insets.top, 8) + 8,
          paddingBottom: 10,
        },
      ]}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.icon}
      >
        <Text style={styles.iconMark}>!</Text>
      </View>
      <Text style={styles.message}>{message}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    backgroundColor: C.card,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  icon: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: C.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  iconMark: {
    color: C.accent,
    fontWeight: "700",
    fontSize: 13,
    lineHeight: 16,
  },
  message: {
    flex: 1,
    color: C.text,
    fontSize: 14,
    lineHeight: 20,
  },
})
