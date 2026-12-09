import { Slot, Stack } from "expo-router"
import { Platform, View } from "react-native"
import { useReducedMotion } from "react-native-reanimated"

import { Palette as AuthColors } from "@/theme"

export default function AuthLayout() {
  const reduced = useReducedMotion()
  if (Platform.OS === "web") {
    return (
      <View style={{ flex: 1, backgroundColor: AuthColors.background }}>
        <Slot />
      </View>
    )
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        // Welcome, log in and sign up are steps forward, so they slide rather than cross-fade.
        animation: reduced ? "fade" : "slide_from_right",
        contentStyle: { backgroundColor: AuthColors.background },
      }}
    />
  )
}
