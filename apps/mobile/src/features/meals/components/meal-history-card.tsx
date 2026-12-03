import { useRef } from "react"
import { StyleSheet, Text, View } from "react-native"
import ReanimatedSwipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable"

import { Pressable } from "@/components/ui/pressable"
import { SWIPE_COMMIT, SwipeAction, swipeGlyphs } from "@/components/ui/swipe-action"
import { Palette as C } from "@/theme"

import { mealTypeLabel, type MealLog } from "../hooks/meals-hooks"
import { mealTitle } from "../utils/meal-journal"
import { MealPhoto } from "./meal-photo"

/** A logged meal: tap to open it, swipe left to Delete and right to Edit (both open the meal for edits). */
export function MealHistoryCard({
  meal,
  onPress,
  onDelete,
  onEdit,
}: {
  meal: MealLog
  onPress: () => void
  onDelete?: () => void
  onEdit?: () => void
}) {
  const swipeable = useRef<SwipeableMethods>(null)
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
      accessibilityActions={[
        ...(onEdit ? [{ name: "edit", label: "Edit meal" }] : []),
        ...(onDelete ? [{ name: "delete", label: "Delete meal" }] : []),
      ]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === "edit") onEdit?.()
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
      {onDelete || onEdit ? (
        <ReanimatedSwipeable
          ref={swipeable}
          overshootLeft={false}
          overshootRight={false}
          leftThreshold={SWIPE_COMMIT}
          rightThreshold={SWIPE_COMMIT}
          dragOffsetFromLeft={onEdit ? 12 : Number.MAX_SAFE_INTEGER}
          // Gesture Handler takes the right-hand offset as a negative distance.
          dragOffsetFromRight={onDelete ? -12 : -Number.MAX_SAFE_INTEGER}
          // Letting go past the commit distance carries the row off screen and deletes it;
          // the journal then offers Undo.
          onSwipeableWillOpen={(direction) => {
            if (direction !== SwipeDirection.RIGHT || !onEdit) return
            onEdit()
            swipeable.current?.close()
          }}
          onSwipeableOpen={(direction) => {
            if (direction === SwipeDirection.LEFT) onDelete?.()
          }}
          renderLeftActions={
            onEdit
              ? (_progress, translation) => (
                  <SwipeAction
                    translation={translation}
                    side="left"
                    color={C.textMuted}
                    icon={swipeGlyphs.edit}
                  />
                )
              : undefined
          }
          renderRightActions={
            onDelete
              ? (_progress, translation) => (
                  <SwipeAction
                    translation={translation}
                    side="right"
                    color={C.accent}
                    icon={swipeGlyphs.trash}
                  />
                )
              : undefined
          }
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
