import { useRef } from "react"
import { StyleSheet, Text, View } from "react-native"
import ReanimatedSwipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable"

import { Pressable } from "@/components/ui/pressable"
import { SWIPE_COMMIT, SwipeAction, swipeGlyphs } from "@/components/ui/swipe-action"
import { Palette as C } from "@/theme"

import type { MealItem } from "../hooks/meals-hooks"
import { Glyph } from "./meals-ui"

export function MealRow({
  item,
  last,
  onPress,
  onEdit,
  onDelete,
  showConfidence,
}: {
  item: MealItem
  last: boolean
  onPress: () => void
  onEdit: () => void
  onDelete: () => void
  showConfidence?: boolean
}) {
  // Gmail-style swipe: left deletes, right edits. Letting go past SWIPE_COMMIT commits: a
  // delete carries the row off screen, an edit springs the row back.
  const swipeable = useRef<SwipeableMethods>(null)

  const content = (
    <>
      <Glyph glyph={item.glyph} />
      <View style={styles.rowText}>
        <View style={styles.rowTop}>
          <Text style={styles.itemName}>{item.name}</Text>
          <Text style={styles.itemKcal}>{item.kcal} kcal</Text>
        </View>
        <Text style={styles.itemDetail}>
          {showConfidence && item.aiConfidence !== undefined
            ? `${item.detail} · ${Math.round(item.aiConfidence * 100)}% confidence`
            : item.detail}
        </Text>
        <Text style={styles.itemMacros}>
          Protein {item.macros.protein}g · Carbs {item.macros.carbs}g · Fat {item.macros.fat}g
        </Text>
      </View>
    </>
  )

  return (
    <View style={[styles.rowWrap, !last && styles.rowDivider]}>
      <ReanimatedSwipeable
        ref={swipeable}
        overshootLeft={false}
        overshootRight={false}
        leftThreshold={SWIPE_COMMIT}
        rightThreshold={SWIPE_COMMIT}
        dragOffsetFromLeft={12}
        // Gesture Handler takes the right-hand offset as a negative distance.
        dragOffsetFromRight={-12}
        onSwipeableWillOpen={(direction) => {
          if (direction !== SwipeDirection.RIGHT) return
          onEdit()
          swipeable.current?.close()
        }}
        onSwipeableOpen={(direction) => {
          if (direction === SwipeDirection.LEFT) onDelete()
        }}
        renderLeftActions={(_progress, translation) => (
          <SwipeAction
            translation={translation}
            side="left"
            color={C.text}
            icon={swipeGlyphs.edit}
            label="Edit"
          />
        )}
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
        <View style={styles.rowSurface}>
          <Pressable
            style={styles.row}
            accessibilityLabel={`${item.name}, ${item.detail}, ${item.kcal} kilocalories, protein ${item.macros.protein} grams, carbs ${item.macros.carbs} grams, fat ${item.macros.fat} grams`}
            accessibilityHint="Opens food options"
            accessibilityActions={[
              { name: "edit", label: `Edit ${item.name}` },
              { name: "delete", label: `Delete ${item.name}` },
            ]}
            onAccessibilityAction={({ nativeEvent }) => {
              if (nativeEvent.actionName === "edit") onEdit()
              if (nativeEvent.actionName === "delete") onDelete()
            }}
            onPress={onPress}
          >
            {content}
          </Pressable>
        </View>
      </ReanimatedSwipeable>
    </View>
  )
}

const styles = StyleSheet.create({
  rowWrap: {
    overflow: "hidden",
  },
  rowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  rowSurface: {
    backgroundColor: C.surface,
  },
  row: {
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTop: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    alignItems: "center",
    justifyContent: "space-between",
  },
  itemName: {
    fontSize: 13,
    flexShrink: 1,
    fontWeight: "600",
    color: C.text,
  },
  itemKcal: {
    fontSize: 12,
    fontWeight: "600",
    color: C.text,
  },
  itemDetail: {
    fontSize: 10,
    color: C.textMuted,
  },
  itemMacros: {
    fontSize: 10,
    color: C.textMuted,
    marginTop: 4,
  },
})
