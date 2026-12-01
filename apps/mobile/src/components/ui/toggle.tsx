import * as Haptics from "expo-haptics"
import { Switch, type SwitchProps } from "react-native"

import { Palette as C } from "@/theme"

/**
 * On/off switch in brand colors: white thumb, grey track when off and accent when on.
 * Flipping it ticks like the iOS Settings switch.
 */
export function Toggle(
  props: Omit<SwitchProps, "trackColor" | "thumbColor" | "ios_backgroundColor">,
) {
  const { onValueChange } = props
  return (
    <Switch
      {...props}
      onValueChange={
        onValueChange
          ? (value) => {
              void Haptics.selectionAsync().catch(() => {})
              return onValueChange(value)
            }
          : undefined
      }
      // React Native pins the iOS switch to flex-start, which overrides the row's alignItems.
      style={[{ alignSelf: "center" }, props.style]}
      trackColor={{ false: C.track, true: C.accent }}
      thumbColor={C.surface}
      ios_backgroundColor={C.track}
    />
  )
}
