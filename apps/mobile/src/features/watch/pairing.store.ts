import * as Crypto from "expo-crypto"
import * as SecureStore from "expo-secure-store"
import { Platform } from "react-native"
import { create } from "zustand"

import { captureException } from "@/lib/analytics/posthog"

const ENABLED_KEY = "watch.enabled"
const NAME_KEY = "watch.name"
const PHONE_ID_KEY = "watch.phone-id"
const WATCH_ID_KEY = "watch.id"
const PAIR_KEY = "watch.pair-key"

type PairingState = {
  /** The user asked to use a watch, now or after an earlier successful connection. */
  enabled: boolean
  name: string
  watchId: string
  /** Base64 secret shared with the watch since the wearer allowed this phone; empty before. */
  pairKey: string
  setName: (name: string) => void
  load: () => Promise<void>
  setEnabled: (enabled: boolean) => void
  /**
   * Called once connected, so that later launches connect on their own, to this watch only.
   * `pairKey` is saved with it when the wearer has just allowed the phone.
   */
  remember: (watchId: string, pairKey?: string) => void
}

export const usePairing = create<PairingState>((set) => ({
  enabled: false,
  name: "",
  watchId: "",
  pairKey: "",
  setName: (name) => {
    set({ name })
    if (Platform.OS === "web") return
    void SecureStore.setItemAsync(NAME_KEY, name).catch(() =>
      captureException(new Error("Could not remember the watch name.")),
    )
  },
  load: async () => {
    if (Platform.OS === "web") return
    try {
      set({
        enabled: (await SecureStore.getItemAsync(ENABLED_KEY)) === "1",
        name: (await SecureStore.getItemAsync(NAME_KEY)) ?? "",
        watchId: (await SecureStore.getItemAsync(WATCH_ID_KEY)) ?? "",
        pairKey: (await SecureStore.getItemAsync(PAIR_KEY)) ?? "",
      })
    } catch {
      captureException(new Error("Could not read the watch setting."))
    }
  },
  setEnabled: (enabled) => {
    set({ enabled })
    if (enabled) return
    set({ name: "", watchId: "", pairKey: "" })
    if (Platform.OS === "web") return
    void Promise.all([
      SecureStore.deleteItemAsync(ENABLED_KEY),
      SecureStore.deleteItemAsync(NAME_KEY),
      SecureStore.deleteItemAsync(WATCH_ID_KEY),
      SecureStore.deleteItemAsync(PAIR_KEY),
    ]).catch(() => captureException(new Error("Could not forget the watch.")))
  },
  remember: (watchId, pairKey) => {
    set(pairKey ? { watchId, pairKey } : { watchId })
    if (Platform.OS === "web") return
    void Promise.all([
      SecureStore.setItemAsync(ENABLED_KEY, "1"),
      SecureStore.setItemAsync(WATCH_ID_KEY, watchId),
      ...(pairKey ? [SecureStore.setItemAsync(PAIR_KEY, pairKey)] : []),
    ]).catch(() => captureException(new Error("Could not remember the watch.")))
  },
}))

/** Stable per-install ID the watch uses to remember which phone it allowed. */
export async function phoneId(): Promise<string> {
  const stored = await SecureStore.getItemAsync(PHONE_ID_KEY)
  if (stored) return stored
  const created = Crypto.randomUUID()
  await SecureStore.setItemAsync(PHONE_ID_KEY, created)
  return created
}
