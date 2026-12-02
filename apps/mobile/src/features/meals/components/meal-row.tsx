import * as Haptics from "expo-haptics"
import { useRef } from "react"
import { StyleSheet, Text, View } from "react-native"
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable"

import { Pressable } from "@/components/ui/pressable"
import { Palette as C } from "@/theme"

import type { MealItem } from "../hooks/meals-hooks"
import { Glyph } from "./meals-ui"

const ACTION_WIDTH = 88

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
  // UI-thread swipe: swipe left reveals Edit, swipe right reveals Delete.
  const swipeable = useRef<SwipeableMethods>(null)
  const open = useRef(false)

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
        leftThreshold={ACTION_WIDTH / 2}
        rightThreshold={ACTION_WIDTH / 2}
        dragOffsetFromLeft={12}
        dragOffsetFromRight={12}
        onSwipeableWillOpen={() => void Haptics.selectionAsync()}
        onSwipeableOpen={() => {
          open.current = true
        }}
        onSwipeableClose={() => {
          open.current = false
        }}
        renderLeftActions={(_progress, _translation, methods) => (
          <Pressable
            style={styles.deleteAction}
            onPress={() => {
              methods.close()
              onDelete()
            }}
          >
            <Text style={styles.deleteActionLabel}>Delete</Text>
          </Pressable>
        )}
        renderRightActions={(_progress, _translation, methods) => (
          <Pressable
            style={styles.editAction}
            onPress={() => {
              methods.close()
              onEdit()
            }}
          >
            <Text style={styles.editActionLabel}>Edit</Text>
          </Pressable>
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
            onPress={() => {
              if (open.current) swipeable.current?.close()
              else onPress()
            }}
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
  deleteAction: {
    width: ACTION_WIDTH,
    backgroundColor: C.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  deleteActionLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: C.onAccent,
  },
  editAction: {
    width: ACTION_WIDTH,
    backgroundColor: C.card,
    alignItems: "center",
    justifyContent: "center",
  },
  editActionLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: C.accent,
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
