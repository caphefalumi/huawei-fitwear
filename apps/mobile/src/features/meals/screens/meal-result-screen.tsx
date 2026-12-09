import { Image } from "expo-image"
import { router } from "expo-router"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { ScrollView, StyleSheet, Text, View } from "react-native"
import Animated, {
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  LinearTransition,
} from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { FetchErrorState } from "@/components/feedback/fetch-states"
import { showToast } from "@/components/feedback/toast"
import { BackHeader, Button, SectionHeading } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { pickImage } from "@/features/camera"
import { useDeveloperMode } from "@/features/profile/store/developer-mode.store"
import { captureException, posthog } from "@/lib/analytics/posthog"
import { apiErrorMessage } from "@/lib/api/client"
import { Palette as C } from "@/theme"
import { Motion } from "@/theme/motion"

import { LEFTOVERS_WINDOW_MS, useLeftovers } from "../components/leftovers"
import { useLogAgain } from "../components/log-again"
import { MealFitNotice } from "../components/meal-fit-notice"
import { MealPhoto } from "../components/meal-photo"
import { MealRow } from "../components/meal-row"
import { MealItemSheet, type MealItemEdit } from "../components/meal-sheets"
import { MealTimeSheet } from "../components/meal-time-sheet"
import { SegmentedChoice, icons } from "../components/meals-ui"
import {
  mealTypeLabel,
  rescaleItem,
  useMeals,
  type MealItem,
  type MealLog,
  type MealType,
} from "../hooks/meals-hooks"
import { mealTitle } from "../utils/meal-journal"

export function MealResultScreen({ log, notice }: { log?: MealLog; notice?: ReactNode }) {
  const insets = useSafeAreaInsets()
  const meals = useMeals()
  const developerMode = useDeveloperMode((state) => state.enabled)
  const { addItem, removeItem, updateItem, deleteMeal, logMeal, deleteLog } = meals
  const items = log?.items ?? meals.items
  // Named like its card in the journal: the largest foods, not the meal type.
  const mealName = mealTitle({
    items,
    mealType: log?.mealType ?? meals.mealType,
    title: log ? log.title : meals.analysisTitle,
  })
  const totals = log ? { kcal: log.kcal, ...log.macros } : meals.totals
  const { logAgain, dialog: logAgainDialog } = useLogAgain()
  const leftovers = useLeftovers(log)
  const offerLeftovers =
    !!log &&
    !log.leftoversImageUrl &&
    Date.now() - new Date(log.loggedAt).getTime() < LEFTOVERS_WINDOW_MS
  const [editing, setEditing] = useState<MealItem | null>(null)
  const [fullTitle, setFullTitle] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [timeOpen, setTimeOpen] = useState(false)
  const [timeError, setTimeError] = useState<string | null>(null)
  const [timePending, setTimePending] = useState(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const photo = log
    ? log.imageUrl
    : (meals.draftImage ?? meals.items.find((item) => item.image)?.image ?? null)
  async function perform(action: () => Promise<void>, after?: () => void) {
    if (pending) return
    setPending(true)
    setActionError(null)
    try {
      await action()
      if (active.current) after?.()
    } catch (cause) {
      captureException(cause)
      if (active.current) setActionError(apiErrorMessage(cause, "your meal", "save"))
    } finally {
      if (active.current) setPending(false)
    }
  }

  function saveItem(item: MealItem, edit: MealItemEdit) {
    const name = edit.name.trim()
    if (!name) {
      setActionError("Enter a name for this item.")
      return
    }
    if (!Number.isFinite(edit.amount) || edit.amount <= 0) {
      setActionError("Enter a positive portion.")
      return
    }
    void perform(
      () => updateItem(item.id, { ...rescaleItem(item, edit.amount), name }, log?.id),
      () => setEditing(null),
    )
  }

  function openEditor(item: MealItem) {
    setActionError(null)
    setEditing(item)
  }

  function changePhoto(camera: boolean) {
    if (!log) return
    void perform(async () => {
      const photo = await pickImage(camera)
      if (!photo) return
      await meals.updateMealPhoto(log.id, photo.uri)
      posthog?.capture("meal_photo_changed")
    })
  }

  const logQuery = log ? `&log=${log.id}` : ""
  const itemCount = `${items.length} ${items.length === 1 ? "item" : "items"}`

  async function saveTime(next: Date) {
    if (!log || timePending) return
    setTimePending(true)
    setTimeError(null)
    try {
      await meals.updateMealTime(log.id, next)
      posthog?.capture("meal_time_updated")
      if (active.current) setTimeOpen(false)
    } catch (cause) {
      captureException(cause)
      if (active.current) setTimeError(apiErrorMessage(cause, "the meal time", "save"))
    } finally {
      if (active.current) setTimePending(false)
    }
  }

  return (
    <View style={styles.screen}>
      {/* The bar stays put and opaque, so the scrolled title never runs under it. */}
      <View style={[styles.bar, { paddingTop: 12 + insets.top }]}>
        <BackHeader
          label="Meals"
          onPress={() => router.back()}
          actionLabel="Delete"
          onAction={() => {
            if (log)
              void perform(
                () => deleteLog(log.id),
                () => router.back(),
              )
            else {
              deleteMeal()
              router.back()
            }
          }}
        />
        {notice}
      </View>
      <ScrollView
        style={styles.screen}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: 26 + insets.bottom }]}
      >
        <View style={styles.heading}>
          <Text
            accessibilityRole="header"
            style={styles.title}
            numberOfLines={fullTitle ? undefined : 2}
            onPress={() => setFullTitle((open) => !open)}
          >
            {mealName}
          </Text>
          {log ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Meal time, ${log.date} at ${log.time}`}
              accessibilityHint="Changes the day and time of this meal"
              onPress={() => {
                setTimeError(null)
                setTimeOpen(true)
              }}
              style={styles.timeRow}
              hitSlop={8}
            >
              <Text style={styles.timeLabel}>
                {log.date} at {log.time}
              </Text>
              <Image
                accessible={false}
                source={icons.pencil}
                style={styles.timeIcon}
                contentFit="contain"
                tintColor={C.accent}
              />
            </Pressable>
          ) : null}
          <Text style={styles.subtitle}>
            {log
              ? itemCount
              : `Today at ${new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })} - ${itemCount}`}
          </Text>
        </View>

        {actionError && !meals.actionError && !editing ? (
          <Text accessibilityRole="alert" style={styles.footnote}>
            {actionError}
          </Text>
        ) : null}
        {meals.actionError ? (
          <FetchErrorState
            title="Could not save your meal"
            message={meals.actionError}
            retrySuccessMessage="Saved. Your meal is up to date."
            onRetry={async () => {
              await meals.retryAction()
              setActionError(null)
            }}
          />
        ) : null}
        {meals.error ? (
          <FetchErrorState
            title="Could not refresh meal data"
            message={meals.error}
            retrySuccessMessage="Meal data refreshed."
            onRetry={meals.refresh}
          />
        ) : null}
        {log?.leftoversImageUrl ? (
          // Before and after, side by side, as the leftovers were judged.
          <View style={styles.photoPair}>
            {(
              [
                { kind: "served", url: photo, caption: "Served" },
                { kind: "leftovers", url: log.leftoversImageUrl, caption: "Left over" },
              ] as const
            )
              .filter(({ url }) => url)
              .map(({ kind, url, caption }) => (
                <View key={kind} style={styles.photoHalf}>
                  <MealPhoto
                    kind={kind}
                    mealId={log.id}
                    mealName={mealName}
                    imageUrl={url}
                    photoUnavailableOffline={log.photoUnavailableOffline}
                    style={styles.photo}
                  />
                  <Text style={styles.photoCaption}>{caption}</Text>
                </View>
              ))}
          </View>
        ) : (
          <MealPhoto
            mealId={log?.id}
            mealName={mealName}
            imageUrl={photo}
            photoUnavailableOffline={log?.photoUnavailableOffline}
            style={styles.photo}
          />
        )}
        {log ? (
          <View style={styles.photoActions}>
            {[
              { camera: true, label: "Take photo" },
              { camera: false, label: photo ? "Change photo" : "Add photo" },
            ].map((action) => (
              <Pressable
                key={action.label}
                accessibilityRole="button"
                disabled={pending}
                onPress={() => changePhoto(action.camera)}
                hitSlop={8}
              >
                <Text style={styles.photoAction}>{action.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {developerMode && !log && meals.analysisSource ? (
          <Text accessibilityLabel="Analysis model" style={styles.model}>
            Model:{" "}
            {meals.analysisSource === "detector"
              ? "Meal detector (self-hosted ONNX)"
              : "Gemma 4 26B (Cloudflare Workers AI)"}
          </Text>
        ) : null}
        <SegmentedChoice
          label="Meal type"
          options={(["breakfast", "lunch", "dinner", "snack"] as MealType[]).map((type) => ({
            value: type,
            label: mealTypeLabel(type),
          }))}
          value={log?.mealType ?? meals.mealType}
          disabled={pending || meals.busy}
          onChange={(type) => {
            if (log) void perform(() => meals.updateMealType(log.id, type))
            else meals.setMealType(type)
          }}
        />

        <View style={styles.totalsCard}>
          <View style={styles.totalsTop}>
            <View style={styles.kcalRow}>
              <Text style={styles.kcalValue}>{totals.kcal}</Text>
              <Text style={styles.kcalUnit}>kcal</Text>
            </View>
            <Text style={styles.totalsNote}>Estimated total</Text>
          </View>
          <View style={styles.macroRow}>
            {[
              { value: totals.protein, label: "Protein" },
              { value: totals.carbs, label: "Carbs" },
              { value: totals.fat, label: "Fat" },
            ].map((macro) => (
              <View key={macro.label} style={styles.macroCell}>
                <Text style={styles.macroValue}>{macro.value} g</Text>
                <Text style={styles.macroLabel}>{macro.label}</Text>
              </View>
            ))}
          </View>
        </View>

        {log ? null : (
          // Arrives with the screen, so it only fades when an edit brings it in later.
          <LayoutAnimationConfig skipEntering>
            <MealFitNotice items={items} totals={totals} mealType={meals.mealType} />
          </LayoutAnimationConfig>
        )}

        <SectionHeading
          title="Meal details"
          actionLabel="+ Add item"
          onPress={() => router.push(log ? `/add-item?log=${log.id}` : "/add-item")}
        />

        {/* Rows already there when the screen opens are simply shown; only added rows fade in. */}
        <LayoutAnimationConfig skipEntering>
          <View style={styles.list}>
            {items.length === 0 ? (
              <Text style={styles.empty}>
                No items yet. Add a food or drink to estimate this meal.
              </Text>
            ) : (
              items.map((item, index) => (
                // Rows fade out on delete and the rest slide up to close the gap, like iOS lists.
                <Animated.View
                  key={item.id}
                  entering={FadeIn.duration(Motion.duration.base)}
                  exiting={FadeOut.duration(Motion.duration.fast)}
                  layout={LinearTransition.duration(Motion.duration.base)}
                >
                  <MealRow
                    item={item}
                    showConfidence={developerMode}
                    last={index === items.length - 1}
                    onPress={() => openEditor(item)}
                    onEdit={() => openEditor(item)}
                    onDelete={() => {
                      // A swipe can be a slip, so offer Undo, as the journal does. Removing the
                      // last food of a logged meal leaves the screen instead.
                      const leaves = !!log && items.length === 1
                      void perform(
                        () => removeItem(item.id, log?.id),
                        leaves
                          ? () => router.back()
                          : () =>
                              showToast({
                                message: `Removed ${item.name}`,
                                actionLabel: "Undo",
                                onAction: () => void perform(() => addItem(item, log?.id)),
                              }),
                      )
                    }}
                  />
                </Animated.View>
              ))
            )}
          </View>
        </LayoutAnimationConfig>

        <Text style={styles.footnote}>
          Nutrition values are estimates. Review portions and label values as needed.
        </Text>

        {offerLeftovers ? (
          <Button
            variant="secondary"
            label={leftovers.reading ? "Reading leftovers…" : "Log leftovers"}
            accessibilityLabel="Log leftovers: take a photo of what's left to take it off this meal"
            busy={leftovers.reading}
            disabled={pending || meals.busy}
            onPress={() => void leftovers.start()}
          />
        ) : null}
        {leftovers.error ? (
          <Text accessibilityRole="alert" style={styles.footnote}>
            {leftovers.error}
          </Text>
        ) : null}
        {log ? (
          <Button
            variant="secondary"
            label="Log again"
            accessibilityLabel="Log this meal again today"
            disabled={pending || meals.busy}
            onPress={() => logAgain(log)}
          />
        ) : (
          <Button
            label="Log meal"
            disabled={items.length === 0 || pending || meals.busy}
            busy={pending || meals.busy}
            onPress={() => {
              let saved: MealLog | undefined
              void perform(
                async () => {
                  saved = await logMeal()
                  posthog?.capture("meal_logged", {
                    meal_type: meals.mealType,
                    item_count: items.length,
                  })
                },
                () => {
                  router.replace("/home")
                  if (saved) {
                    const id = saved.id
                    showToast({
                      message: `Saved ${mealTitle(saved)}`,
                      actionLabel: "View",
                      onAction: () => router.push(`/meal?log=${id}`),
                    })
                  }
                },
              )
            }}
          />
        )}
      </ScrollView>

      {logAgainDialog}
      {leftovers.sheet}
      {log ? (
        <MealTimeSheet
          visible={timeOpen}
          value={new Date(log.loggedAt)}
          pending={timePending}
          error={timeError}
          onClose={() => setTimeOpen(false)}
          onSave={(next) => void saveTime(next)}
        />
      ) : null}

      <MealItemSheet
        item={editing}
        actionError={actionError}
        pending={pending}
        onClose={() => setEditing(null)}
        onSave={saveItem}
        onEditNutrition={(item) => {
          setEditing(null)
          router.push(`/review-item?id=${item.id}${logQuery}`)
        }}
        onSearchFood={(item) => {
          setEditing(null)
          router.push(`/replace-food?id=${item.id}${logQuery}`)
        }}
        onDelete={(item) => {
          void perform(
            () => removeItem(item.id, log?.id),
            () => {
              setEditing(null)
              if (log && items.length === 1) router.back()
            },
          )
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: C.background,
  },
  bar: {
    paddingHorizontal: 24,
    paddingBottom: 4,
    backgroundColor: C.background,
  },
  content: {
    paddingTop: 8,
    paddingHorizontal: 24,
    gap: 16,
  },
  heading: {
    gap: 6,
    marginTop: -4,
  },
  title: {
    fontSize: 28,
    fontWeight: "400",
    color: C.text,
  },
  timeRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
  },
  timeLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: C.accent,
  },
  timeIcon: {
    width: 14,
    height: 14,
  },
  subtitle: {
    fontSize: 13,
    color: C.textMuted,
  },
  photo: {
    width: "100%",
    height: 154,
    borderRadius: 14,
  },
  photoPair: {
    flexDirection: "row",
    gap: 10,
  },
  photoHalf: {
    flex: 1,
    gap: 6,
  },
  photoCaption: {
    fontSize: 12,
    fontWeight: "600",
    color: C.textMuted,
  },
  photoActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 20,
    marginTop: -6,
  },
  photoAction: {
    fontSize: 13,
    fontWeight: "600",
    color: C.accent,
  },
  model: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    overflow: "hidden",
    backgroundColor: C.accentTint,
    fontSize: 12,
    fontWeight: "600",
    color: C.accent,
  },
  totalsCard: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 18,
    padding: 18,
    gap: 14,
  },
  totalsTop: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  kcalRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 6,
  },
  kcalValue: {
    fontSize: 34,
    fontWeight: "600",
    color: C.text,
  },
  kcalUnit: {
    fontSize: 13,
    color: C.textMuted,
    marginBottom: 6,
  },
  totalsNote: {
    fontSize: 11,
    color: C.textMuted,
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
  },
  macroCell: {
    flex: 1,
    minWidth: 80,
    gap: 2,
  },
  macroValue: {
    fontSize: 19,
    fontWeight: "600",
    color: C.text,
  },
  macroLabel: {
    fontSize: 11,
    color: C.textMuted,
  },
  list: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    overflow: "hidden",
  },
  empty: {
    padding: 18,
    fontSize: 12,
    color: C.textMuted,
  },
  footnote: {
    fontSize: 11,
    color: C.textMuted,
  },
})
