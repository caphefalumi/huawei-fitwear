import { StyleSheet, Text, View } from "react-native"
import ReanimatedSwipeable, {
  SwipeDirection,
} from "react-native-gesture-handler/ReanimatedSwipeable"

import { Pressable } from "@/components/ui/pressable"
import { SWIPE_COMMIT, SwipeAction, swipeGlyphs } from "@/components/ui/swipe-action"
import { Palette as C } from "@/theme"

import { mealTypeLabel, type MealLog } from "../hooks/meals-hooks"
import { mealTitle } from "../utils/meal-journal"
import { MealPhoto } from "./meal-photo"

/** A logged meal: tap to open it, swipe left to reveal Delete when `onDelete` is set. */
export function MealHistoryCard({
  meal,
  onPress,
  onDelete,
}: {
  meal: MealLog
  onPress: () => void
  onDelete?: () => void
}) {
  // The swipe runs on the UI thread (gesture handler + Reanimated), so it tracks the finger
  // without waiting on JS and settles with a velocity-aware spring, like iOS Mail rows.
  const title = mealTitle(meal)
  const type = mealTypeLabel(meal.mealType)

  const card = (
    <Pressable
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${type} at ${meal.time}, ${meal.kcal} kilocalories`}
      accessibilityHint="Opens the meal"
      accessibilityActions={onDelete ? [{ name: "delete", label: "Delete meal" }] : undefined}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === "delete") onDelete?.()
      }}
      onPress={onPress}
    >
      <MealPhoto
        mealId={meal.id}
        mealName={title}
        imageUrl={meal.imageUrl}
        photoUnavailableOffline={meal.photoUnavailableOffline}
        style={styles.photo}
        compact
        interactive={false}
      />
      <View style={styles.copy}>
        <Text style={styles.title} numberOfLines={2}>
          {title}
        </Text>
        <Text style={styles.meta}>
          {meal.time} - {type}
        </Text>
      </View>
      <View style={styles.energy}>
        <Text style={styles.kcal}>{meal.kcal}</Text>
        <Text style={styles.kcalUnit}>kcal</Text>
      </View>
    </Pressable>
  )

  return (
    <View style={styles.wrap} testID={`meal-card-${meal.id}`}>
      {onDelete ? (
        <ReanimatedSwipeable
          overshootRight={false}
          rightThreshold={SWIPE_COMMIT}
          // Gesture Handler takes the right-hand offset as a negative distance.
          dragOffsetFromRight={-12}
          // Letting go past the commit distance carries the row off screen and deletes it;
          // the journal then offers Undo.
          onSwipeableOpen={(direction) => {
            if (direction === SwipeDirection.LEFT) onDelete()
          }}
          renderRightActions={(_progress, translation) => (
            <SwipeAction
              translation={translation}
              side="right"
              color={C.accent}
              icon={swipeGlyphs.trash}
              label="Delete"
            />
          )}
        >
          {card}
        </ReanimatedSwipeable>
      ) : (
        card
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 18,
    overflow: "hidden",
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 92,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  photo: {
    width: 64,
    height: 64,
    borderRadius: 14,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: C.card,
  },
  copy: {
    flex: 1,
    gap: 6,
  },
  title: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "600",
    color: C.text,
  },
  meta: {
    fontSize: 12,
    color: C.textMuted,
  },
  energy: {
    alignItems: "flex-end",
    minWidth: 48,
  },
  kcal: {
    fontSize: 17,
    fontWeight: "600",
    color: C.text,
  },
  kcalUnit: {
    fontSize: 11,
    color: C.textMuted,
  },
})
