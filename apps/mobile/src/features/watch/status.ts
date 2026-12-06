import { usePairing } from "./pairing.store"
import { useWatchStore, type WatchStatus } from "./store"

const LABELS: Record<WatchStatus, string> = {
  off: "Not connected",
  searching: "Searching…",
  connecting: "Connecting…",
  approval: "Approve on watch",
  connected: "Connected",
}

export function useWatchStatus() {
  const enabled = usePairing((state) => state.enabled)
  const status = useWatchStore((state) => state.status)
  const error = useWatchStore((state) => state.error)
  const code = useWatchStore((state) => state.code)
  const name = usePairing((state) => state.name)
  const label = !enabled
    ? "Not set up"
    : status === "approval" && code
      ? `Allow on watch if it shows ${code.slice(0, 3)} ${code.slice(3)}`
      : LABELS[status]
  return {
    enabled,
    status,
    error: status === "connected" ? null : error,
    connected: status === "connected",
    label,
    name,
    summary: status === "connected" && name ? name : label,
  }
}
