import * as Haptics from "expo-haptics"
import { Image } from "expo-image"
import { router } from "expo-router"
import { useState } from "react"
import { Platform, StyleSheet, Text, View } from "react-native"

import { FetchErrorState, LoadingSkeleton } from "@/components/feedback/fetch-states"
import { showToast } from "@/components/feedback/toast"
import { BackHeader, PageHeading, Screen } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { useStreak } from "@/features/streak"
import { captureException, posthog } from "@/lib/analytics/posthog"
import { Palette as C } from "@/theme"
import { Motion } from "@/theme/motion"

import {
  APP_ICONS,
  currentIcon,
  isUnlocked,
  nativeIconName,
  type AppIcon,
  type AppIconName,
} from "../utils/app-icons"

const PREVIEWS: Record<AppIconName, number> = {
  Light: require("@/assets/images/app-icons/icon-light.png"),
  Dark: require("@/assets/images/app-icons/icon-dark.png"),
  Red: require("@/assets/images/app-icons/icon-red.png"),
  Happy: require("@/assets/images/app-icons/icon-happy.png"),
  VeryHappy: require("@/assets/images/app-icons/icon-veryhappy.png"),
  Legend: require("@/assets/images/app-icons/icon-legend.png"),
}
const lock = require("@/assets/images/streak/lock.svg")
const check = require("@/assets/images/streak/check.svg")

/** The native module is missing on web and in Expo Go, so it is loaded only where it exists. */
function iconModule(): typeof import("expo-alternate-app-icons") | null {
  if (Platform.OS === "web") return null
  try {
    const module: typeof import("expo-alternate-app-icons") = require("expo-alternate-app-icons")
    return module.supportsAlternateIcons ? module : null
  } catch {
    return null
  }
}

export function AppIconScreen() {
  const icons = iconModule()
  const streak = useStreak()
  const [selected, setSelected] = useState<AppIconName>(() =>
    currentIcon(icons?.getAppIconName() ?? null),
  )
  const [busy, setBusy] = useState(false)

  async function choose(icon: AppIcon) {
    if (!icons || busy || icon.name === selected) return
    if (!isUnlocked(icon, streak.best)) {
      showToast({ message: `Reach a ${icon.unlockAt}-day streak to unlock ${icon.label}.` })
      return
    }
    setBusy(true)
    try {
      await icons.setAlternateAppIcon(nativeIconName(icon.name))
      setSelected(currentIcon(icons.getAppIconName()))
      // Same moment the check moves to the new tile.
      void Haptics.selectionAsync().catch(() => {})
      posthog?.capture("app_icon_changed", { icon: icon.name })
    } catch (error) {
      captureException(error)
      showToast({ message: "Could not change the app icon. Try again." })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <BackHeader label="Settings" onPress={() => router.back()} />
      <PageHeading
        title="App icon"
        subtitle="Pick how VoocHealth looks on your home screen. Keep your streak going to unlock more."
      />
      {icons ? null : (
        <Text style={styles.note}>Changing the icon is available in the Android and iOS apps.</Text>
      )}
      {streak.loading ? <LoadingSkeleton label="Loading icons" rows={2} /> : null}
      {streak.unavailable ? (
        <FetchErrorState
          title="Could not check your streak"
          message="Icons unlock with your best streak, which did not load. Try again."
          retrySuccessMessage="Your icons are up to date."
          onRetry={streak.refresh}
        />
      ) : null}
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="App icon"
        style={[styles.grid, (streak.loading || streak.unavailable) && styles.hidden]}
      >
        {APP_ICONS.map((icon) => {
          const unlocked = isUnlocked(icon, streak.best)
          const active = icon.name === selected
          return (
            <Pressable
              key={icon.name}
              pressScale={Motion.pressScale}
              style={styles.cell}
              disabled={!icons || busy}
              accessibilityRole="radio"
              accessibilityState={{ selected: active, disabled: !icons || busy }}
              accessibilityLabel={
                unlocked ? icon.label : `${icon.label}, locked until a ${icon.unlockAt}-day streak`
              }
              onPress={() => void choose(icon)}
            >
              <View style={[styles.frame, active && styles.frameActive]}>
                <Image
                  accessible={false}
                  source={PREVIEWS[icon.name]}
                  style={[styles.icon, !unlocked && styles.locked]}
                  contentFit="cover"
                />
                {active ? (
                  <View style={styles.badge}>
                    <Image
                      accessible={false}
                      source={check}
                      style={styles.badgeIcon}
                      tintColor={C.onAccent}
                    />
                  </View>
                ) : null}
                {!unlocked ? (
                  <View style={styles.lockOverlay}>
                    <Image
                      accessible={false}
                      source={lock}
                      style={styles.lockIcon}
                      tintColor={C.text}
                    />
                  </View>
                ) : null}
              </View>
              <Text style={styles.label} numberOfLines={2}>
                {icon.label}
              </Text>
              {!unlocked ? <Text style={styles.unlock}>{icon.unlockAt}-day streak</Text> : null}
            </Pressable>
          )
        })}
      </View>
      {Platform.OS === "ios" && icons ? (
        <Text style={styles.note}>iOS confirms each change with a short message.</Text>
      ) : null}
    </Screen>
  )
}

const ICON = 84

const styles = StyleSheet.create({
  hidden: { display: "none" },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 20 },
  cell: { width: "31%", alignItems: "center", gap: 6 },
  frame: {
    padding: 3,
    borderRadius: ICON * 0.24,
    borderCurve: "continuous",
    borderWidth: 2,
    borderColor: "transparent",
  },
  frameActive: { borderColor: C.accent },
  icon: {
    width: ICON,
    height: ICON,
    borderRadius: ICON * 0.22,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.border,
  },
  locked: { opacity: 0.35 },
  lockOverlay: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  lockIcon: { width: 24, height: 24 },
  badge: {
    position: "absolute",
    right: -6,
    top: -6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: C.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeIcon: { width: 14, height: 14 },
  label: { fontSize: 13, fontWeight: "500", color: C.text, textAlign: "center" },
  unlock: { fontSize: 12, color: C.textMuted },
  note: { fontSize: 13, color: C.textMuted },
})
