import * as ImagePicker from "expo-image-picker"
import { Platform } from "react-native"

/** The original photo. The server resizes and converts it on upload. */
export type PickedImage = { uri: string }

export async function pickImage(camera: boolean): Promise<PickedImage | null> {
  if (camera && Platform.OS !== "web") {
    const permission = await ImagePicker.requestCameraPermissionsAsync()
    if (!permission.granted) {
      throw new Error(
        "Camera permission was denied. Allow camera access in settings or choose a library image.",
      )
    }
  }

  // No cropping and full quality, so the file is handed over without being re-encoded.
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1 }
  const result = camera
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options)
  return result.canceled ? null : { uri: result.assets[0].uri }
}
