import { useState } from "react"
import { AccessibilityInfo } from "react-native"

export function useProfileEditor<Sheet extends string>() {
  const [openSheet, setOpenSheet] = useState<Sheet | null>(null)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  const editorProps = {
    visible: true,
    onClose: () => setOpenSheet(null),
    onSaved: () => {
      setSavedMessage("Profile updated.")
      void AccessibilityInfo.announceForAccessibility("Profile updated.")
    },
  }
  return { openSheet, setOpenSheet, savedMessage, editorProps }
}
