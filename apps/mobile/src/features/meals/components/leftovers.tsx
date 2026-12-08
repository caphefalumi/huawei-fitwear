import { useRef, useState } from "react"
import { StyleSheet, Text, View } from "react-native"

import { showToast } from "@/components/feedback/toast"
import { Sheet, SheetActions } from "@/components/ui/sheet"
import { pickImage } from "@/features/camera"
import { captureException, posthog } from "@/lib/analytics/posthog"
import { ApiError, apiErrorMessage, type ApiErrorIntent } from "@/lib/api/client"
import { Palette as C } from "@/theme"

import { estimateLeftovers, uploadMealPhoto } from "../api/meals-api"
import {
  rescaleItem,
  splitDetail,
  useMeals,
  type MealItem,
  type MealLog,
} from "../hooks/meals-hooks"
import { SegmentedChoice } from "./meals-ui"

/** Leftovers are a same-day thing; older meals don't offer them. */
export const LEFTOVERS_WINDOW_MS = 24 * 60 * 60 * 1000

/** How much of an item was eaten. Quarters, since a photo can't tell 60% from 65%. */
type Eaten = "0" | "0.25" | "0.5" | "0.75" | "1"
const EATEN: { value: Eaten; label: string; accessibilityLabel: string }[] = [
  { value: "0", label: "None", accessibilityLabel: "None eaten" },
  { value: "0.25", label: "¼", accessibilityLabel: "A quarter eaten" },
  { value: "0.5", label: "½", accessibilityLabel: "Half eaten" },
  { value: "0.75", label: "¾", accessibilityLabel: "Three quarters eaten" },
  { value: "1", label: "All", accessibilityLabel: "All eaten" },
]

/** The estimate's share left, as the nearest quarter eaten. No answer leaves the item whole. */
export function eatenFromLeft(left: number | null): Eaten {
  if (left === null) return "1"
  return String(Math.round((1 - Math.min(1, Math.max(0, left))) * 4) / 4) as Eaten
}

/** The item as it would be after the leftovers: the eaten share of what was served. */
export function eatenItem(item: MealItem, eaten: number): MealItem {
  const { amount } = splitDetail(item.detail)
  return rescaleItem(item, Math.max(1, Math.round(amount * eaten)))
}

type Review = { photoId: string; eaten: Record<string, Eaten> }

function leftoversError(cause: unknown, intent: ApiErrorIntent) {
  if (cause instanceof ApiError) {
    if (cause.status === 409) return "Leftovers are already logged for this meal."
    if (cause.status === 502)
      return "Couldn't read the leftovers in this photo. Try another, or change the amounts by hand."
    if (cause.status === 503)
      return "Reading leftovers isn't available right now. You can change the amounts by hand."
  }
  return apiErrorMessage(cause, "the leftovers", intent)
}

/**
 * The leftovers flow for a logged meal: a photo of what was left, an estimate of how much of
 * each item was eaten for the user to check, then one save that takes the rest off the meal.
 */
export function useLeftovers(log: MealLog | undefined) {
  const meals = useMeals()
  const [reading, setReading] = useState(false)
  const [review, setReview] = useState<Review | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  async function start(camera = true) {
    if (!log || busy.current) return
    busy.current = true
    setError(null)
    try {
      let photo
      try {
        photo = await pickImage(camera)
      } catch (cause) {
        // Camera permission: its message says where to allow it.
        setError(cause instanceof Error ? cause.message : "Could not open the camera.")
        return
      }
      if (!photo) return
      setReading(true)
      const photoId = await uploadMealPhoto(photo.uri)
      const estimate = await estimateLeftovers(log.id, photoId)
      if (estimate.items.every((item) => item.left === null)) {
        setError("This photo doesn't seem to show the meal. Try again with the plate in view.")
        return
      }
      const left = new Map(estimate.items.map((item) => [item.id, item.left]))
      setReview({
        photoId,
        eaten: Object.fromEntries(
          log.items.map((item) => [item.id, eatenFromLeft(left.get(item.id) ?? null)]),
        ),
      })
      posthog?.capture("meal_leftovers_estimated", { item_count: log.items.length })
    } catch (cause) {
      captureException(cause)
      setError(leftoversError(cause, "load"))
    } finally {
      busy.current = false
      setReading(false)
    }
  }

  async function save() {
    if (!log || !review || saving) return
    setSaving(true)
    setError(null)
    try {
      const items = log.items
        .filter((item) => review.eaten[item.id] !== "1")
        .map((item) => ({ id: item.id, eaten: Number(review.eaten[item.id]) }))
      // Everything finished is still worth noting: the photo shows the plate was cleared.
      await meals.applyLeftovers(
        log.id,
        review.photoId,
        items.length ? items : log.items.slice(0, 1).map((item) => ({ id: item.id, eaten: 1 })),
      )
      posthog?.capture("meal_leftovers_logged", {
        item_count: log.items.length,
        changed: items.length,
      })
      setReview(null)
      showToast({ message: "Leftovers taken off this meal" })
    } catch (cause) {
      captureException(cause)
      setError(leftoversError(cause, "save"))
    } finally {
      setSaving(false)
    }
  }

  const sheet = log ? (
    <LeftoversSheet
      visible={review !== null}
      items={log.items}
      eaten={review?.eaten ?? {}}
      pending={saving}
      error={review ? error : null}
      onChange={(id, value) =>
        setReview((current) =>
          current ? { ...current, eaten: { ...current.eaten, [id]: value } } : current,
        )
      }
      onClose={() => {
        setReview(null)
        setError(null)
      }}
      onSave={() => void save()}
    />
  ) : null

  return { start, reading, error: review ? null : error, sheet }
}

export function LeftoversSheet({
  visible,
  items,
  eaten,
  pending,
  error,
  onChange,
  onClose,
  onSave,
}: {
  visible: boolean
  items: MealItem[]
  eaten: Record<string, Eaten>
  pending: boolean
  error: string | null
  onChange: (id: string, eaten: Eaten) => void
  onClose: () => void
  onSave: () => void
}) {
  const share = (item: MealItem) => Number(eaten[item.id] ?? "1")
  const served = items.reduce((sum, item) => sum + item.kcal, 0)
  const kept = items.reduce(
    (sum, item) => sum + (share(item) > 0 ? eatenItem(item, share(item)).kcal : 0),
    0,
  )
  const nothing = items.length > 0 && items.every((item) => share(item) === 0)

  return (
    <Sheet visible={visible} title="How much did you eat?" onClose={onClose}>
      <Text style={styles.hint}>Estimated from your photo. Change anything that looks wrong.</Text>
      <View style={styles.list}>
        {items.map((item) => {
          const part = share(item)
          const { unit } = splitDetail(item.detail)
          const after = part > 0 ? eatenItem(item, part) : null
          return (
            <View key={item.id} style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.name} numberOfLines={2}>
                  {item.name}
                </Text>
                <Text style={styles.amount}>
                  {after
                    ? `${splitDetail(after.detail).amount}${unit} of ${splitDetail(item.detail).amount}${unit} · ${after.kcal} kcal`
                    : "Not eaten, removed from the meal"}
                </Text>
              </View>
              <SegmentedChoice
                label={`How much ${item.name} you ate`}
                options={EATEN}
                value={eaten[item.id] ?? "1"}
                disabled={pending}
                onChange={(value) => onChange(item.id, value)}
              />
            </View>
          )
        })}
      </View>
      {error ? (
        <Text accessibilityRole="alert" style={styles.note}>
          {error}
        </Text>
      ) : nothing ? (
        <Text accessibilityRole="alert" style={styles.note}>
          Nothing eaten? Delete the meal instead.
        </Text>
      ) : (
        <Text style={styles.total}>
          {kept} kcal eaten of {served} kcal served
        </Text>
      )}
      <SheetActions
        primaryLabel="Update meal"
        secondaryLabel="Cancel"
        primaryAccessibilityLabel="Update the meal with what you ate"
        primaryDisabled={nothing || pending}
        busy={pending}
        onPrimary={onSave}
        onSecondary={onClose}
      />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  hint: { fontSize: 13, lineHeight: 18, color: C.textMuted },
  list: { gap: 18 },
  row: { gap: 8 },
  rowText: { gap: 2 },
  name: { fontSize: 15, fontWeight: "600", color: C.text },
  amount: { fontSize: 13, color: C.textMuted, fontVariant: ["tabular-nums"] },
  total: { fontSize: 13, fontWeight: "600", color: C.text, fontVariant: ["tabular-nums"] },
  note: { fontSize: 13, color: C.accent },
})
