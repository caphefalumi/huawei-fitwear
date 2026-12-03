import { router } from "expo-router"
import { StyleSheet, Text, View } from "react-native"

import { Button } from "@/components/ui"
import { Palette as C } from "@/theme"

export function CompleteProfileCard({ missing }: { missing: string[] }) {
  return (
    <View style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">
        Complete profile
      </Text>
      <Text style={styles.body}>Complete your profile to see your customized dashboard.</Text>
      {missing.length > 0 ? (
        <Text style={styles.body}>Still needed: {missing.join(", ")}</Text>
      ) : null}
      <Button
        label="Complete profile"
        onPress={() => router.push("/body-profile")}
        accessibilityLabel="Complete profile"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: 10,
    padding: 16,
    borderRadius: 16,
    backgroundColor: C.accentTint,
  },
  title: {
    fontSize: 16,
    fontWeight: "600",
    color: C.text,
  },
  body: {
    fontSize: 13,
    lineHeight: 18,
    color: C.text,
  },
})
