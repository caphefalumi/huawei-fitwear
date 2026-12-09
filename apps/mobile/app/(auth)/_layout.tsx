import { Slot, Stack } from "expo-router"
import { Platform, View } from "react-native"

import { Palette as AuthColors } from "@/theme"

export default function AuthLayout() {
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
        contentStyle: { backgroundColor: AuthColors.background },
      }}
    />
  )
}
