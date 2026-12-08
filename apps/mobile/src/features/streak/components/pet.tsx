import { Image } from "expo-image"
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native"

import { Palette as C } from "@/theme"

import { MOOD_TEXT, type PetMood, type PetStage } from "../utils/streak"

export const PET_ART: Record<PetMood, number> = {
  ready: require("@/assets/images/pet/ready.svg"),
  happy: require("@/assets/images/pet/happy.svg"),
  veryHappy: require("@/assets/images/pet/very-happy.svg"),
  waiting: require("@/assets/images/pet/waiting.svg"),
  annoyed: require("@/assets/images/pet/annoyed.svg"),
  fuming: require("@/assets/images/pet/fuming.svg"),
  lonely: require("@/assets/images/pet/lonely.svg"),
  crying: require("@/assets/images/pet/crying.svg"),
}

/** The pet grows a rim at 7, 30 and 100 best-streak days, in the accent only. */
const STAGE_RING: Record<PetStage, { color: string; width: number } | null> = {
  baby: null,
  young: { color: C.accentSoft, width: 1 / 40 },
  grown: { color: C.accent, width: 1 / 40 },
  legend: { color: C.accent, width: 1 / 20 },
}

export function Pet({
  mood,
  stage,
  size,
  style,
}: {
  mood: PetMood
  stage: PetStage
  size: number
  style?: StyleProp<ViewStyle>
}) {
  const ring = STAGE_RING[stage]
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Streak pet, ${MOOD_TEXT[mood].title}`}
      style={[
        styles.frame,
        { width: size, height: size, borderRadius: size / 2 },
        ring
          ? { borderColor: ring.color, borderWidth: Math.max(2, Math.round(size * ring.width)) }
          : null,
        style,
      ]}
    >
      <Image
        accessible={false}
        source={PET_ART[mood]}
        style={{ width: size * 0.92, height: size * 0.92 }}
        contentFit="contain"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  frame: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.background,
    overflow: "hidden",
  },
})
