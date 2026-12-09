import { useMutation } from "@tanstack/react-query"
import * as Haptics from "expo-haptics"
import { Image } from "expo-image"
import { router } from "expo-router"
import { useIsFocused } from "expo-router/react-navigation"
import { SymbolView, type SymbolViewProps } from "expo-symbols"
import { useEffect, useRef, useState } from "react"
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native"
import { KeyboardAvoidingView } from "react-native-keyboard-controller"
import Animated, { FadeIn, FadeOut } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { Button } from "@/components/ui"
import { CloseButton } from "@/components/ui/close-button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Pressable } from "@/components/ui/pressable"
import { Sheet } from "@/components/ui/sheet"
import { pickImage, type PickedImage } from "@/features/camera"
import { useDeveloperMode } from "@/features/profile/store/developer-mode.store"
import { captureException, posthog } from "@/lib/analytics/posthog"
import { ApiError, apiErrorMessage } from "@/lib/api/client"
import { useDeviceFlag } from "@/lib/storage/device-flags"
import { Palette as C } from "@/theme"

import { analyzeMeal, lookupBarcodeFood, uploadMealPhoto } from "../api/meals-api"
import { BarcodeResultSheet, type BarcodeResult } from "../components/barcode-result-sheet"
import { useMeals } from "../hooks/meals-hooks"
import { useMealCamera } from "./meal-camera"
import { scanMealPhoto } from "./scan-meal-photo"

const TUTORIAL_STEPS = [
  {
    title: "Add a ruler",
    detail: "If you have one, place a 15 cm ruler beside the plate or cup.",
  },
  {
    title: "Shoot from above",
    detail: "Keep the whole meal in frame and hold steady.",
  },
]

function lookupCode(data: string, compressedUpc: boolean) {
  if (!/^(?:[0-9]{8}|[0-9]{12,14})$/.test(data)) return null
  if (!compressedUpc || data.length !== 8) return data
  const [system, a, b, c, d, e, last, check] = data
  if (last <= "2") return `${system}${a}${b}${last}0000${c}${d}${e}${check}`
  if (last === "3") return `${system}${a}${b}${c}00000${d}${e}${check}`
  if (last === "4") return `${system}${a}${b}${c}${d}00000${e}${check}`
  return `${system}${a}${b}${c}${d}${e}0000${last}${check}`
}

const ON_DARK = "#FFFFFF"

function CameraAction({
  icon,
  label,
  caption,
  onPress,
  disabled,
  selected,
  onPreview,
  style,
}: {
  icon: SymbolViewProps["name"]
  label: string
  caption?: string
  onPress: () => void
  disabled?: boolean
  selected?: boolean
  onPreview?: boolean
  style?: StyleProp<ViewStyle>
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.action, disabled && styles.inactive, style]}
    >
      <View
        style={[
          styles.actionCircle,
          onPreview && styles.actionOnPreview,
          selected && styles.actionSelected,
        ]}
      >
        <SymbolView
          name={icon}
          size={22}
          tintColor={selected ? C.onAccent : onPreview ? ON_DARK : C.text}
        />
      </View>
      {caption ? <Text style={styles.actionCaption}>{caption}</Text> : null}
    </Pressable>
  )
}

/** A meal and up to two more angles of it. More photos help the estimate see what one hides. */
const MAX_PHOTOS = 3

export function MealCaptureScreen() {
  const insets = useSafeAreaInsets()
  const focused = useIsFocused()
  const { setAnalysis, setDraftPhoto, items } = useMeals()
  // null until the saved flag is read, so the tips never flash for someone who has seen them.
  const [tipsSeen, markTipsSeen] = useDeviceFlag("mealCaptureTipsSeen")
  const [description, setDescription] = useState("")
  const [image, setImage] = useState<PickedImage | null>(null)
  /** More photos of the same meal from other angles. Only `image` is kept with the meal. */
  const [angles, setAngles] = useState<PickedImage[]>([])
  const [addingAngle, setAddingAngle] = useState(false)
  const [barcodePreview, setBarcodePreview] = useState<BarcodeResult | null>(null)
  const [barcodeOpen, setBarcodeOpen] = useState(false)
  const barcodeRequest = useRef<AbortController | null>(null)
  const scannedCodes = useRef(new Set<string>())
  const pickingPhoto = useRef(false)
  const developerMode = useDeveloperMode((state) => state.enabled)
  const analyzeMutation = useMutation({
    mutationFn: async ({
      image,
      angles,
      description,
    }: {
      image: PickedImage
      angles: PickedImage[]
      description?: string
    }) => {
      const [photoId, ...morePhotoIds] = await Promise.all([image, ...angles].map(uploadOnce))
      return {
        photoId,
        ...(await analyzeMeal({
          photoId,
          ...(morePhotoIds.length ? { morePhotoIds } : {}),
          description,
          ...(developerMode ? { developerMode } : {}),
        })),
      }
    },
  })
  const [error, setError] = useState<string | null>(null)
  const active = useRef(true)
  const request = useRef(0)
  const uploads = useRef(new Map<PickedImage, { request: Promise<string>; photoId?: string }>())
  const [cameraFailed, setCameraFailed] = useState(false)
  const [torch, setTorch] = useState(false)
  const [tipsOpen, setTipsOpen] = useState(false)
  const [confirmReplace, setConfirmReplace] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const camera = useMealCamera({
    active: focused && (!image || addingAngle) && !cameraFailed,
    scan: focused && tipsSeen === true && !tipsOpen && !image && !barcodeOpen && !cameraFailed,
    torch,
    onBarcode: scanBarcode,
    onError: (cause) => {
      captureException(cause)
      setCameraFailed(true)
      setError("Camera unavailable. Choose a photo from your library.")
    },
    style: StyleSheet.absoluteFill,
  })
  const busy = analyzeMutation.isPending
  useEffect(() => {
    const activeRef = active
    const requestRef = request
    activeRef.current = true
    return () => {
      activeRef.current = false
      requestRef.current++
    }
  }, [])

  useEffect(() => {
    if (!focused) setBarcodeOpen(false)
    return () => {
      barcodeRequest.current?.abort()
      barcodeRequest.current = null
    }
  }, [focused])

  function dismissBarcode() {
    barcodeRequest.current?.abort()
    barcodeRequest.current = null
    setBarcodeOpen(false)
  }

  function retakePhoto() {
    dismissBarcode()
    setImage(null)
    setAngles([])
    setAddingAngle(false)
    setError(null)
  }

  async function scanBarcode(data: string, compressedUpc: boolean) {
    if (
      !focused ||
      !tipsSeen ||
      image ||
      barcodeOpen ||
      pickingPhoto.current ||
      barcodeRequest.current
    )
      return
    const code = lookupCode(data, compressedUpc)
    if (!code || scannedCodes.current.has(code)) return
    scannedCodes.current.add(code)
    await lookupBarcode(code)
  }

  async function lookupBarcode(code: string, lookup = new AbortController()) {
    barcodeRequest.current = lookup
    setBarcodePreview({ kind: "loading", code })
    setBarcodeOpen(true)
    try {
      const product = await lookupBarcodeFood(code, lookup.signal)
      if (!lookup.signal.aborted) {
        setBarcodePreview(product ? { kind: "found", code, product } : { kind: "missing", code })
      }
    } catch {
      if (!lookup.signal.aborted) setBarcodePreview({ kind: "error", code })
    }
  }

  async function scanPhotoBarcode(uri: string) {
    if (!scanMealPhoto) return
    const scan = new AbortController()
    barcodeRequest.current = scan
    try {
      const match = await scanMealPhoto(uri, scan.signal)
      if (!match || scan.signal.aborted) return
      const code = lookupCode(match.value, match.compressedUpc)
      if (code) await lookupBarcode(code, scan)
    } catch (cause) {
      if (!scan.signal.aborted) {
        captureException(cause)
        setError("Could not check this photo for a barcode. Try another photo or use the camera.")
      }
    } finally {
      // Don't clear a newer request that started while the decoder was running.
      if (barcodeRequest.current === scan) barcodeRequest.current = null
    }
  }

  function retryBarcode() {
    if (!barcodeOpen || barcodePreview?.kind !== "error") return
    barcodeRequest.current?.abort()
    void lookupBarcode(barcodePreview.code)
  }

  function openBarcodeItem(useLabelPhoto: boolean) {
    if (!barcodeOpen || !barcodePreview || barcodePreview.kind === "loading") return
    const product = barcodePreview.kind === "found" ? barcodePreview.product : undefined
    const params: Record<string, string> = { barcode: barcodePreview.code }
    if (product) {
      if (product.name) params.name = product.name
      if (product.brand) params.brand = product.brand
      params.unit = product.servingUnit
      for (const [key, value] of Object.entries(product.per100)) {
        if (value != null) params[key] = String(value)
      }
    }
    if (useLabelPhoto) params.labelPhoto = "1"
    dismissBarcode()
    router.push({ pathname: "/review-item", params })
  }

  /** Uploads a photo once. A failed upload is forgotten, so the next call tries again. */
  function uploadOnce(photo: PickedImage) {
    const existing = uploads.current.get(photo)
    if (existing) return existing.request
    const entry: { request: Promise<string>; photoId?: string } = {
      request: uploadMealPhoto(photo.uri).then(
        (photoId) => {
          entry.photoId = photoId
          return photoId
        },
        (cause) => {
          if (uploads.current.get(photo) === entry) uploads.current.delete(photo)
          throw cause
        },
      ),
    }
    uploads.current.set(photo, entry)
    return entry.request
  }

  /** Shows the chosen photo, or adds it as another angle of the meal. */
  function showPhoto(photo: PickedImage, asAngle = false) {
    if (asAngle) {
      setAngles((current) => [...current, photo].slice(0, MAX_PHOTOS - 1))
      setAddingAngle(false)
    } else setImage(photo)
    // Quiet here: Analyze retries and reports a failure.
    void uploadOnce(photo).catch(() => {})
  }

  async function selectLibrary() {
    if (busy || pickingPhoto.current) return
    pickingPhoto.current = true
    dismissBarcode()
    setError(null)
    // Set before the picker opens, so it is already showing when the picker closes.
    setPending("Loading photo…")
    const asAngle = addingAngle
    try {
      const picked = await pickImage(false)
      if (!picked || !active.current) return
      showPhoto(picked, asAngle)
      if (!asAngle) void scanPhotoBarcode(picked.uri)
    } catch (cause) {
      captureException(cause)
      if (active.current) {
        setError(
          cause instanceof ApiError
            ? apiErrorMessage(cause, "your photo library")
            : "Could not open your photo library. Try again.",
        )
      }
    } finally {
      pickingPhoto.current = false
      if (active.current) setPending(null)
    }
  }
  async function takePhoto() {
    if (busy || pickingPhoto.current) return
    dismissBarcode()
    setError(null)
    pickingPhoto.current = true
    setPending("Hold still…")
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {})
    const asAngle = addingAngle
    try {
      const uri = await camera.takePhoto()
      if (!uri) return
      if (active.current) showPhoto({ uri }, asAngle)
    } catch (cause) {
      captureException(cause)
      if (active.current) {
        setError(
          cause instanceof ApiError
            ? apiErrorMessage(cause, "the photo")
            : cause instanceof Error
              ? cause.message
              : "Could not capture photo. Try again.",
        )
      }
    } finally {
      pickingPhoto.current = false
      if (active.current) setPending(null)
    }
  }
  function enterManually() {
    dismissBarcode()
    if (image) {
      const photoId = uploads.current.get(image)?.photoId
      setDraftPhoto(image.uri, { photoId })
    }
    router.push("/meal")
  }
  function closeTips() {
    if (!tipsSeen) markTipsSeen()
    setTipsOpen(false)
  }
  async function analyze() {
    if (!image || busy) return
    dismissBarcode()
    const current = ++request.current
    setError(null)
    analyzeMutation.reset()
    try {
      const {
        items: result,
        photoId,
        source,
        title,
      } = await analyzeMutation.mutateAsync({
        image,
        angles,
        ...(description.trim() ? { description: description.trim() } : {}),
      })
      if (!active.current || current !== request.current) return
      if (!result.length)
        throw new Error("No food was identified. Try another photo or enter items manually.")
      setAnalysis(result, image.uri, { photoId, source, ...(title ? { title } : {}) })
      posthog?.capture("meal_analysis_completed", {
        item_count: result.length,
        ...(source ? { source } : {}),
        description_provided: Boolean(description.trim()),
        photo_count: 1 + angles.length,
      })
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
      router.push("/meal")
    } catch (cause) {
      captureException(cause)
      if (active.current && current === request.current) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {})
        setError(
          cause instanceof ApiError
            ? apiErrorMessage(cause, "meal analysis")
            : cause instanceof Error
              ? cause.message
              : "Photo analysis is unavailable. You can enter nutrition manually.",
        )
      }
    }
  }

  const cameraGranted = camera.cameraGranted && camera.cameraAvailable && !cameraFailed
  const capturing = !image || addingAngle
  const live = capturing && cameraGranted && Platform.OS !== "web"
  const waiting = busy ? "Analyzing your meal…" : pending

  return (
    <>
      <KeyboardAvoidingView behavior="padding" style={styles.keyboard}>
        {/* Inset padding must not live on KeyboardAvoidingView; its padding behavior overwrites paddingBottom. */}
        <View
          style={[styles.screen, { paddingTop: 8 + insets.top, paddingBottom: 12 + insets.bottom }]}
        >
          <View style={styles.topBar}>
            <CloseButton label="Close" size={44} onPress={() => router.back()} />
            <Text accessibilityRole="header" style={styles.title}>
              Capture Meal
            </Text>
            <CameraAction
              icon={{
                ios: "questionmark",
                android: "question_mark",
                web: "question_mark",
              }}
              label="Photo tips"
              onPress={() => setTipsOpen(true)}
            />
          </View>

          {items.length ? (
            <Pressable
              accessibilityLabel="Review unfinished meal"
              disabled={Boolean(waiting)}
              onPress={() => {
                dismissBarcode()
                router.push("/meal")
              }}
              style={styles.draft}
            >
              <View style={styles.draftCopy}>
                <Text style={styles.draftTitle}>
                  Unfinished meal · {items.length} {items.length === 1 ? "item" : "items"}
                </Text>
                <Text style={styles.draftNote}>Analyzing a new photo replaces it.</Text>
              </View>
              <Text style={styles.linkLabel}>Review</Text>
            </Pressable>
          ) : null}

          <View style={styles.preview}>
            {image && !addingAngle ? (
              <>
                <Image
                  accessible
                  accessibilityLabel="Selected meal photo"
                  source={{ uri: image.uri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
                {angles.length ? (
                  <View style={styles.angles}>
                    {angles.map((angle, index) => (
                      <Pressable
                        key={angle.uri}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove photo ${index + 2}`}
                        disabled={busy}
                        hitSlop={6}
                        onPress={() =>
                          setAngles((current) => current.filter((entry) => entry !== angle))
                        }
                        style={styles.angle}
                      >
                        <Image
                          accessible={false}
                          source={{ uri: angle.uri }}
                          style={StyleSheet.absoluteFill}
                          contentFit="cover"
                        />
                        <View style={styles.angleRemove}>
                          <SymbolView
                            name={{ ios: "xmark", android: "close", web: "close" }}
                            size={10}
                            tintColor={ON_DARK}
                          />
                        </View>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </>
            ) : live ? (
              <>
                {camera.preview}
                <View pointerEvents="none" style={styles.guide}>
                  <View style={styles.frame}>
                    <View style={[styles.corner, styles.cornerTL]} />
                    <View style={[styles.corner, styles.cornerTR]} />
                    <View style={[styles.corner, styles.cornerBL]} />
                    <View style={[styles.corner, styles.cornerBR]} />
                  </View>
                  <Text style={styles.hint}>
                    {addingAngle
                      ? "Frame the same meal from another side"
                      : "Frame your meal or a barcode"}
                  </Text>
                </View>
                <CameraAction
                  icon={
                    torch
                      ? {
                          ios: "bolt.fill",
                          android: "flash_on",
                          web: "flash_on",
                        }
                      : {
                          ios: "bolt.slash.fill",
                          android: "flash_off",
                          web: "flash_off",
                        }
                  }
                  label="Flashlight"
                  onPreview
                  selected={torch}
                  onPress={() => setTorch((on) => !on)}
                  style={styles.torch}
                />
              </>
            ) : waiting ? null : (
              <View style={styles.empty}>
                <SymbolView
                  name={{
                    ios: "camera.fill",
                    android: "photo_camera",
                    web: "photo_camera",
                  }}
                  size={40}
                  tintColor={ON_DARK}
                />
                <Text style={styles.emptyTitle}>
                  {Platform.OS === "web"
                    ? "Take or choose a photo"
                    : cameraFailed || !camera.cameraAvailable
                      ? "Camera unavailable"
                      : "Camera access needed"}
                </Text>
                <Text style={styles.emptyNote}>You can also choose a photo from your library.</Text>
                {camera.cameraAvailable && !cameraFailed && !camera.cameraGranted ? (
                  <Button
                    label="Allow camera access"
                    onPress={() => void camera.requestPermission?.()}
                  />
                ) : null}
              </View>
            )}
            {waiting ? (
              <Animated.View
                accessibilityLiveRegion="polite"
                entering={FadeIn.duration(150)}
                exiting={FadeOut.duration(100)}
                style={styles.analyzing}
              >
                <ActivityIndicator size="large" color={ON_DARK} />
                <Text style={styles.emptyTitle}>{waiting}</Text>
              </Animated.View>
            ) : null}
            {error ? (
              <Text accessibilityRole="alert" selectable style={styles.error}>
                {error} Manual entry remains available.
              </Text>
            ) : null}
          </View>

          {image && !addingAngle ? (
            <View style={styles.review}>
              <TextInput
                accessibilityLabel="Optional meal description"
                value={description}
                onChangeText={setDescription}
                editable={!busy}
                placeholder="Add details (ingredients, size)"
                placeholderTextColor={C.textMuted}
                maxLength={120}
                returnKeyType="done"
                style={styles.description}
              />
              <Button
                label="Analyze photo"
                disabled={busy}
                busy={busy}
                onPress={() => (items.length ? setConfirmReplace(true) : void analyze())}
              />
              <View style={styles.links}>
                <Pressable
                  accessibilityLabel="Retake photo"
                  disabled={busy}
                  onPress={retakePhoto}
                  style={[styles.link, busy && styles.inactive]}
                >
                  <Text style={styles.linkLabel}>Retake</Text>
                </Pressable>
                {1 + angles.length < MAX_PHOTOS ? (
                  <Pressable
                    accessibilityLabel="Add a photo from another angle"
                    disabled={busy}
                    onPress={() => {
                      setError(null)
                      setAddingAngle(true)
                    }}
                    style={[styles.link, busy && styles.inactive]}
                  >
                    <Text style={styles.linkLabel}>Add angle</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityLabel="Enter meal manually"
                  onPress={enterManually}
                  style={styles.link}
                >
                  <Text style={styles.linkLabel}>Enter manually</Text>
                </Pressable>
              </View>
              <Text style={styles.footnote}>
                Your photo uploads privately as soon as you choose it. Analyze sends it and your
                details to the cloud model. Estimates are not medical measurements.
              </Text>
            </View>
          ) : (
            <View style={styles.controls}>
              <CameraAction
                icon={{
                  ios: "photo.on.rectangle",
                  android: "photo_library",
                  web: "photo_library",
                }}
                label="Choose from library"
                caption="Library"
                disabled={Boolean(pending)}
                onPress={selectLibrary}
              />
              {/* Without the camera there is no shutter: Allow camera access is the action. The
                  slot stays so Library and Manual keep their places. */}
              {!cameraGranted ? (
                <View style={styles.shutterSlot} />
              ) : (
                <Pressable
                  accessibilityLabel="Take meal photo"
                  disabled={!cameraGranted || Boolean(pending)}
                  style={({ pressed }) => [
                    styles.shutterRing,
                    pressed && styles.shutterPressed,
                    (!cameraGranted || pending) && styles.inactive,
                  ]}
                  onPress={takePhoto}
                >
                  <View style={styles.shutter} />
                </Pressable>
              )}
              {addingAngle ? (
                <CameraAction
                  icon={{ ios: "xmark", android: "close", web: "close" }}
                  label="Stop adding a photo"
                  caption="Cancel"
                  disabled={Boolean(pending)}
                  onPress={() => setAddingAngle(false)}
                />
              ) : (
                <CameraAction
                  icon={{
                    ios: "square.and.pencil",
                    android: "edit_square",
                    web: "edit_square",
                  }}
                  label="Enter meal manually"
                  caption="Manual"
                  disabled={Boolean(pending)}
                  onPress={enterManually}
                />
              )}
            </View>
          )}
        </View>
      </KeyboardAvoidingView>

      <ConfirmDialog
        visible={confirmReplace}
        title="Replace unfinished meal?"
        message={`Analyzing this photo removes the ${items.length} ${items.length === 1 ? "item" : "items"} you haven't logged.`}
        cancelLabel="Keep it"
        confirmLabel="Replace"
        onCancel={() => setConfirmReplace(false)}
        onConfirm={() => {
          setConfirmReplace(false)
          void analyze()
        }}
      />

      <BarcodeResultSheet
        result={barcodePreview}
        visible={barcodeOpen}
        onClose={dismissBarcode}
        onRetry={retryBarcode}
        onReview={openBarcodeItem}
      />

      <Sheet visible={tipsSeen === false || tipsOpen} title="Capture your meal" onClose={closeTips}>
        <View style={styles.tutorialSteps}>
          {TUTORIAL_STEPS.map((step, index) => (
            <View key={step.title} style={styles.tutorialStep}>
              <View style={styles.tutorialMarker}>
                <Text style={styles.tutorialMarkerLabel}>{index + 1}</Text>
              </View>
              <View style={styles.tutorialCopy}>
                <Text style={styles.tutorialTitle}>{step.title}</Text>
                <Text style={styles.tutorialDetail}>{step.detail}</Text>
              </View>
            </View>
          ))}
        </View>
        <Button label="Got it" onPress={closeTips} />
      </Sheet>
    </>
  )
}

const styles = StyleSheet.create({
  keyboard: { flex: 1, backgroundColor: C.background },
  screen: { flex: 1, paddingHorizontal: 16, gap: 16 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: { fontSize: 17, fontWeight: "600", color: C.text },
  action: { minWidth: 44, alignItems: "center", gap: 6 },
  actionCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: C.card,
    alignItems: "center",
    justifyContent: "center",
  },
  actionOnPreview: { backgroundColor: "rgba(0,0,0,0.55)" },
  actionSelected: { backgroundColor: C.accent },
  actionCaption: { fontSize: 12, fontWeight: "500", color: C.textMuted },
  inactive: { opacity: 0.4 },
  draft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  draftCopy: { flex: 1, gap: 2 },
  draftTitle: {
    fontSize: 14,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    color: C.text,
  },
  draftNote: { fontSize: 12, color: C.textMuted },
  preview: {
    flex: 1,
    minHeight: 160,
    borderRadius: 24,
    borderCurve: "continuous",
    backgroundColor: C.video,
    justifyContent: "center",
    overflow: "hidden",
  },
  guide: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
  },
  frame: { width: "78%", aspectRatio: 1, maxHeight: "70%" },
  corner: { position: "absolute", width: 36, height: 36, borderColor: ON_DARK },
  cornerTL: {
    top: 0,
    left: 0,
    borderTopWidth: 3,
    borderLeftWidth: 3,
    borderTopLeftRadius: 24,
  },
  cornerTR: {
    top: 0,
    right: 0,
    borderTopWidth: 3,
    borderRightWidth: 3,
    borderTopRightRadius: 24,
  },
  cornerBL: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
    borderBottomLeftRadius: 24,
  },
  cornerBR: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 3,
    borderRightWidth: 3,
    borderBottomRightRadius: 24,
  },
  hint: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: "rgba(0,0,0,0.55)",
    fontSize: 13,
    fontWeight: "500",
    color: ON_DARK,
  },
  torch: { position: "absolute", top: 8, right: 8 },
  angles: { position: "absolute", left: 12, bottom: 12, flexDirection: "row", gap: 8 },
  angle: {
    width: 52,
    height: 52,
    borderRadius: 12,
    borderCurve: "continuous",
    overflow: "hidden",
    borderWidth: 2,
    borderColor: ON_DARK,
  },
  angleRemove: {
    position: "absolute",
    top: 3,
    right: 3,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  empty: { alignItems: "center", gap: 10, paddingHorizontal: 32 },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "600",
    textAlign: "center",
    color: ON_DARK,
  },
  emptyNote: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
    color: "rgba(255,255,255,0.65)",
  },
  analyzing: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  error: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 12,
    padding: 12,
    borderRadius: 16,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: C.surface,
    fontSize: 13,
    lineHeight: 18,
    color: C.accent,
  },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },
  shutterSlot: {
    width: 76,
    height: 76,
  },
  shutterRing: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: C.accentSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  shutterPressed: { transform: [{ scale: 0.97 }] },
  shutter: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: C.accent,
  },
  review: { gap: 10 },
  description: {
    minHeight: 48,
    borderRadius: 16,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: C.text,
  },
  links: { flexDirection: "row", justifyContent: "space-between" },
  link: { paddingHorizontal: 8, alignItems: "center" },
  linkLabel: { fontSize: 15, fontWeight: "600", color: C.accent },
  footnote: {
    fontSize: 11,
    lineHeight: 15,
    textAlign: "center",
    color: C.textMuted,
  },
  tutorialSteps: {
    gap: 14,
  },
  tutorialStep: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  tutorialMarker: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: C.accentTint,
    alignItems: "center",
    justifyContent: "center",
  },
  tutorialMarkerLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: C.accent,
  },
  tutorialCopy: {
    flex: 1,
    gap: 2,
  },
  tutorialTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: C.text,
  },
  tutorialDetail: {
    fontSize: 12,
    lineHeight: 17,
    color: C.textMuted,
  },
})
