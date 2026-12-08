import { Buffer } from "node:buffer"

import { status } from "elysia"
import { uuidv7 } from "uuidv7"

import { getImageTransformer, getMealImages } from "../../worker/bindings"

export type MealImage = { data: string; mimeType: "image/jpeg" | "image/png" | "image/webp" }

export const MEAL_PHOTO_ID = "^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
const DRAFT_PREFIX = "draft-meal-photos/"
/** The most the Images binding accepts. */
export const MAX_UPLOAD_BYTES = 20_000_000
const PHOTO_WIDTH = 1280
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000

function draftKey(userId: string, photoId: string) {
  return `${DRAFT_PREFIX}${userId}/${photoId}`
}

/** A meal keeps up to two photos: the meal as served, and what was left after eating. */
export type MealPhotoKind = "served" | "leftovers"

function mealKey(userId: string, mealId: string, kind: MealPhotoKind = "served") {
  return kind === "served" ? `${userId}/${mealId}` : `${userId}/${mealId}/leftovers`
}

/** The private API path a stored meal photo is read from. */
export function mealPhotoPath(mealId: string, kind: MealPhotoKind = "served") {
  return kind === "served" ? `/meals/${mealId}/photo` : `/meals/${mealId}/leftovers/photo`
}

function photoBucket() {
  const bucket = getMealImages()
  if (!bucket)
    throw status(503, { success: false, message: "Private photo storage is unavailable" })
  return bucket
}

function hasWebpSignature(header: string) {
  return header.startsWith("RIFF") && header.slice(8, 12) === "WEBP"
}

/**
 * Phones upload the original photo; it is resized and re-encoded here. WebP output also drops
 * the camera's metadata, including location.
 */
async function toMealWebp(images: ImagesBinding, image: File) {
  try {
    const result = await images
      .input(image.stream())
      .transform({ width: PHOTO_WIDTH, fit: "scale-down" })
      .output({ format: "image/webp", quality: 80 })
    return await result.response().arrayBuffer()
  } catch (error) {
    console.warn("Meal photo conversion failed", error)
    throw status(400, { success: false, message: "Could not read this photo. Try another one." })
  }
}

export async function uploadDraftMealPhoto(userId: string, image: File) {
  if (image.size > MAX_UPLOAD_BYTES) {
    throw status(400, { success: false, message: "Provide a photo under 20 MB" })
  }
  const images = getImageTransformer()
  if (!images) throw status(503, { success: false, message: "Photo processing is unavailable" })
  const bucket = photoBucket()
  const webp = await toMealWebp(images, image)
  const photoId = uuidv7()
  await bucket.put(draftKey(userId, photoId), webp, {
    httpMetadata: { contentType: "image/webp" },
  })
  return { photoId }
}

async function getDraftMealPhoto(userId: string, photoId: string) {
  const object = await photoBucket().get(draftKey(userId, photoId))
  const mimeType = object?.httpMetadata?.contentType
  if (
    !object ||
    Date.now() - object.uploaded.getTime() >= DRAFT_TTL_MS ||
    mimeType !== "image/webp"
  ) {
    throw status(404, { success: false, message: "Meal photo not found or expired" })
  }
  return { object, mimeType }
}

export async function draftMealPhotoDataUrl(userId: string, photoId: string) {
  const { object, mimeType } = await getDraftMealPhoto(userId, photoId)
  return `data:${mimeType};base64,${Buffer.from(await object.arrayBuffer()).toString("base64")}`
}

export async function attachDraftMealPhoto(
  userId: string,
  mealId: string,
  photoId: string,
  kind: MealPhotoKind = "served",
) {
  const { object, mimeType } = await getDraftMealPhoto(userId, photoId)
  await photoBucket().put(mealKey(userId, mealId, kind), object.body, {
    httpMetadata: { contentType: mimeType },
  })
  return mealPhotoPath(mealId, kind)
}

export async function expireDraftMealPhotos(bucket: R2Bucket, now: number) {
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix: DRAFT_PREFIX, cursor })
    const expired = page.objects
      .filter((object) => now - object.uploaded.getTime() >= DRAFT_TTL_MS)
      .map((object) => object.key)
    if (expired.length) await bucket.delete(expired)
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
}

export function decodeMealImage(image: MealImage): Uint8Array {
  if (!image.data || image.data.length > 8_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) {
    throw status(400, {
      success: false,
      message: "Provide a WebP image smaller than 6 MB",
    })
  }
  let raw: string
  try {
    raw = atob(image.data)
  } catch {
    throw status(400, { success: false, message: "Invalid base64 image" })
  }
  if (image.mimeType !== "image/webp" || !hasWebpSignature(raw)) {
    throw status(400, {
      success: false,
      message: "Image bytes do not match WebP format",
    })
  }
  return Uint8Array.from(raw, (character) => character.charCodeAt(0))
}

export async function saveMealImage(
  userId: string,
  mealId: string,
  image: MealImage,
): Promise<string> {
  const bucket = getMealImages()
  if (!bucket)
    throw status(503, {
      success: false,
      message: "Private photo storage is not configured. You can log the meal without a photo.",
    })
  const data = decodeMealImage(image)
  await bucket.put(mealKey(userId, mealId), data, { httpMetadata: { contentType: image.mimeType } })
  return mealPhotoPath(mealId)
}

/**
 * Gives a meal its own copy of another meal's photo, so deleting either keeps the other's. The
 * key holds the user ID, so only the user's own photos are found. Null without a photo to copy:
 * the meal is still worth logging.
 */
export async function copyMealPhoto(
  userId: string,
  sourceMealId: string,
  mealId: string,
): Promise<string | null> {
  const bucket = getMealImages()
  const object = await bucket?.get(mealKey(userId, sourceMealId))
  if (!bucket || !object) return null
  await bucket.put(mealKey(userId, mealId), object.body, { httpMetadata: object.httpMetadata })
  return mealPhotoPath(mealId)
}

export async function deleteMealImage(
  userId: string,
  mealId: string,
  kinds: MealPhotoKind[] = ["served", "leftovers"],
): Promise<void> {
  const bucket = getMealImages()
  if (bucket) await bucket.delete(kinds.map((kind) => mealKey(userId, mealId, kind)))
}

export async function deleteUserMealImages(userId: string): Promise<void> {
  const bucket = getMealImages()
  if (!bucket) {
    throw status(503, {
      success: false,
      message:
        "Account deletion is paused because private photo storage is unavailable. Retry later.",
    })
  }
  for (const prefix of [`${userId}/`, `${DRAFT_PREFIX}${userId}/`]) {
    let cursor: string | undefined
    do {
      const page = await bucket.list({ prefix, cursor })
      if (page.objects.length > 0) {
        await bucket.delete(page.objects.map((object) => object.key))
      }
      if (page.truncated && !page.cursor) {
        throw status(503, {
          success: false,
          message: "Account deletion could not continue paginated photo cleanup. Retry later.",
        })
      }
      cursor = page.truncated ? page.cursor : undefined
    } while (cursor)
  }
}

export async function readMealImage(
  userId: string,
  mealId: string,
  kind: MealPhotoKind = "served",
): Promise<{ imageUrl: string }> {
  const bucket = getMealImages()
  if (!bucket)
    throw status(503, { success: false, message: "Private photo storage is unavailable" })
  const object = await bucket.get(mealKey(userId, mealId, kind))
  if (!object) throw status(404, { success: false, message: "Meal photo not found" })
  const mimeType = object.httpMetadata?.contentType
  if (
    object.size > 6_000_000 ||
    (mimeType !== "image/jpeg" && mimeType !== "image/png" && mimeType !== "image/webp")
  ) {
    throw status(502, { success: false, message: "Stored meal photo is invalid" })
  }
  const base64 = Buffer.from(await object.arrayBuffer()).toString("base64")
  return { imageUrl: `data:${mimeType};base64,${base64}` }
}
