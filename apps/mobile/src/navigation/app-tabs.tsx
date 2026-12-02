import { Image } from "expo-image"
import { router, Tabs } from "expo-router"
import type { ComponentProps } from "react"
import { useEffect, useState } from "react"
import { StyleSheet, View, type LayoutChangeEvent } from "react-native"
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"

import { Pressable } from "@/components/ui/pressable"
import { Palette as C } from "@/theme"
import { EASE_IN_OUT, EASE_OUT } from "@/theme/easing"

type TabBarRenderer = NonNullable<ComponentProps<typeof Tabs>["tabBar"]>
type TabBarProps = Parameters<TabBarRenderer>[0]

const LEFT_TABS = [
  { name: "home", label: "Home", icon: require("@/assets/images/home/tab-house.svg") },
  { name: "meals", label: "Meals", icon: require("@/assets/images/home/tab-utensils.svg") },
]

const RIGHT_TABS = [
  { name: "workout", label: "Workout", icon: require("@/assets/images/home/tab-dumbbell.svg") },
  { name: "profile", label: "Profile", icon: require("@/assets/images/home/tab-user-round.svg") },
]

type TabDef = (typeof LEFT_TABS)[number]

const BUBBLE_DURATION = 250
const CONTENT_DURATION = 200
const LABEL_HEIGHT = 15
const LABEL_GAP = 4
/** The capture button is small, so it needs a deeper press than a card to read as one. */
const CAPTURE_PRESS_SCALE = 0.94
const BUBBLE_INSET_X = 8
const BUBBLE_HEIGHT = 44

function TabButton({
  tab,
  active,
  onPress,
  onLayout,
}: {
  tab: TabDef
  active: boolean
  onPress: () => void
  onLayout: (e: LayoutChangeEvent) => void
}) {
  const color = active ? C.accent : C.textMuted
  const reduced = useReducedMotion()
  const progress = useSharedValue(active ? 1 : 0)

  useEffect(() => {
    const target = active ? 1 : 0
    progress.set(
      reduced ? target : withTiming(target, { duration: CONTENT_DURATION, easing: EASE_OUT }),
    )
  }, [active, progress, reduced])

  // The label keeps its space and the icon slides down into it, so switching tabs moves only
  // transforms and opacity, never the layout.
  const contentStyle = useAnimatedStyle(() => ({
    opacity: 0.55 + 0.45 * progress.get(),
    transform: [
      { translateY: ((1 - progress.get()) * (LABEL_HEIGHT + LABEL_GAP)) / 2 },
      { scale: 0.96 + 0.04 * progress.get() },
    ],
  }))

  const labelStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ scale: 0.9 + 0.1 * progress.get() }],
  }))

  return (
    <Pressable
      style={styles.tab}
      onPress={onPress}
      onLayout={onLayout}
      accessibilityRole="tab"
      accessibilityLabel={tab.label}
      accessibilityState={{ selected: active }}
      testID={`tab-${tab.name}`}
    >
      <Animated.View style={[styles.tabInner, contentStyle]}>
        <Image source={tab.icon} style={styles.icon} contentFit="contain" tintColor={color} />
        <Animated.Text style={[styles.label, { color }, labelStyle]}>{tab.label}</Animated.Text>
      </Animated.View>
    </Pressable>
  )
}

function AppTabBar({ state, emitter, navigateToTab, insets }: TabBarProps) {
  const activeName = state.routes[state.index]?.name
  const reduced = useReducedMotion()
  const [layouts, setLayouts] = useState<Record<string, { x: number; width: number }>>({})
  const bubbleX = useSharedValue(0)
  const bubbleW = useSharedValue(0)
  const placed = useSharedValue(false)

  const target = activeName ? layouts[activeName] : undefined
  const targetX = target ? target.x + BUBBLE_INSET_X : null
  const targetW = target ? target.width - BUBBLE_INSET_X * 2 : null

  // The pill moves across the bar, so it eases in and out. It appears in place the first time,
  // and jumps under Reduce Motion. Width is safe to animate: the pill is absolute and empty.
  useEffect(() => {
    if (targetX === null || targetW === null) return
    if (reduced || !placed.get()) {
      bubbleX.set(targetX)
      bubbleW.set(targetW)
      placed.set(true)
      return
    }
    const timing = { duration: BUBBLE_DURATION, easing: EASE_IN_OUT }
    bubbleX.set(withTiming(targetX, timing))
    bubbleW.set(withTiming(targetW, timing))
  }, [targetX, targetW, bubbleX, bubbleW, placed, reduced])

  const bubbleStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: bubbleX.get() }],
    width: bubbleW.get(),
  }))

  function renderTab(tab: TabDef) {
    const route = state.routes.find((item) => item.name === tab.name)
    const active = activeName === tab.name

    function handlePress() {
      if (!route) return
      const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true })
      if (!active && !event.defaultPrevented) navigateToTab(route.key)
    }

    function handleLayout(e: LayoutChangeEvent) {
      const { x, width } = e.nativeEvent.layout
      setLayouts((prev) => {
        const prevLayout = prev[tab.name]
        if (prevLayout?.x === x && prevLayout?.width === width) return prev
        return { ...prev, [tab.name]: { x, width } }
      })
    }

    return (
      <TabButton
        key={tab.name}
        tab={tab}
        active={active}
        onPress={handlePress}
        onLayout={handleLayout}
      />
    )
  }

  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom }]}>
      <Animated.View
        pointerEvents="none"
        style={[styles.bubble, bubbleStyle, { opacity: targetX === null ? 0 : 1 }]}
      />
      {LEFT_TABS.map(renderTab)}
      <View style={styles.centerSlot}>
        <View style={styles.captureWrap}>
          <Pressable
            style={styles.capture}
            accessibilityLabel="Capture meal"
            pressScale={CAPTURE_PRESS_SCALE}
            onPress={() => router.push("/capture")}
          >
            <View style={styles.plusHorizontal} />
            <View style={styles.plusVertical} />
          </Pressable>
        </View>
      </View>
      {RIGHT_TABS.map(renderTab)}
    </View>
  )
}

export default function AppTabs() {
  return (
    <Tabs tabBar={(props) => <AppTabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="home" />
      <Tabs.Screen name="meals" />
      <Tabs.Screen name="workout" />
      <Tabs.Screen name="profile" />
    </Tabs>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: C.surface,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  tab: {
    flex: 1,
    height: 58,
    alignItems: "center",
    justifyContent: "center",
  },
  tabInner: {
    alignItems: "center",
    justifyContent: "center",
  },
  icon: {
    width: 22,
    height: 22,
  },
  label: {
    height: LABEL_HEIGHT,
    marginTop: LABEL_GAP,
    fontSize: 11,
    fontWeight: "500",
  },
  bubble: {
    position: "absolute",
    top: (58 - BUBBLE_HEIGHT) / 2,
    left: 0,
    height: BUBBLE_HEIGHT,
    borderRadius: 100,
    backgroundColor: "rgba(157,35,50,0.12)",
  },
  centerSlot: {
    width: 72,
    height: 58,
    alignItems: "center",
  },
  captureWrap: {
    width: 60,
    height: 60,
    marginTop: -24,
    alignItems: "center",
    justifyContent: "center",
  },
  capture: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: C.accent,
    borderWidth: 4,
    borderColor: C.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  plusHorizontal: {
    position: "absolute",
    width: 22,
    height: 3,
    borderRadius: 2,
    backgroundColor: C.onAccent,
  },
  plusVertical: {
    position: "absolute",
    width: 3,
    height: 22,
    borderRadius: 2,
    backgroundColor: C.onAccent,
  },
})
