import { File } from "expo-file-system"
import { ImageManipulator, SaveFormat } from "expo-image-manipulator"
import { Platform } from "react-native"

/** The server accepts no larger photo than this. */
export const MAX_UPLOAD_BYTES = 20_000_000

function fileSize(uri: string) {
  try {
    return new File(uri).size ?? 0
  } catch {
    // Unknown size: upload as is and let the server decide.
    return 0
  }
}

/** Shrinks a photo on the phone only when it is too large to upload; others pass untouched. */
export async function fitUploadLimit(uri: string): Promise<string> {
  if (Platform.OS === "web" || fileSize(uri) <= MAX_UPLOAD_BYTES) return uri
  // 1280 px is the width the server keeps anyway, and lands far below the limit.
  const rendered = await ImageManipulator.manipulate(uri, { maxWidth: 1280 }).renderAsync()
  const saved = await rendered.saveAsync({ compress: 0.9, format: SaveFormat.JPEG })
  return saved.uri
}
