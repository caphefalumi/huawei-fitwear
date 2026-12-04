import { router } from "expo-router"
import { useMemo, useState } from "react"
import { Platform, StyleSheet, Text, View } from "react-native"

import { BackHeader, PageHeading, Screen } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { type DebugEntry, useDebugLog } from "@/lib/dev/debug-log"
import { Palette as C } from "@/theme"

type Filter = "all" | "network" | "log"

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "network", label: "Network" },
  { key: "log", label: "Logs" },
]

const MONO = Platform.select({ ios: "Menlo", default: "monospace" })

export function DeveloperLogsScreen() {
  const entries = useDebugLog((state) => state.entries)
  const clear = useDebugLog((state) => state.clear)
  const [filter, setFilter] = useState<Filter>("all")
  const [openId, setOpenId] = useState<number | null>(null)
  // Newest first.
  const shown = useMemo(
    () => entries.filter((entry) => filter === "all" || entry.kind === filter).reverse(),
    [entries, filter],
  )

  return (
    <Screen>
      <BackHeader label="Developer options" onPress={() => router.back()} />
      <PageHeading
        title="Network and logs"
        subtitle={`${entries.length} recorded this session. Passwords and tokens are masked.`}
      />
      <View style={styles.toolbar}>
        {FILTERS.map(({ key, label }) => {
          const selected = filter === key
          return (
            <Pressable
              key={key}
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              style={[styles.chip, selected && styles.chipSelected]}
              onPress={() => setFilter(key)}
            >
              <Text style={[styles.chipLabel, selected && styles.chipLabelSelected]}>{label}</Text>
            </Pressable>
          )
        })}
        <View style={styles.spacer} />
        <Pressable accessibilityLabel="Clear logs" onPress={clear}>
          <Text style={styles.clear}>Clear</Text>
        </Pressable>
      </View>
      {shown.length === 0 ? (
        <Text style={styles.empty}>No requests or logs yet.</Text>
      ) : (
        shown.map((entry) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            open={openId === entry.id}
            onToggle={() => setOpenId(openId === entry.id ? null : entry.id)}
          />
        ))
      )}
    </Screen>
  )
}

function EntryRow({
  entry,
  open,
  onToggle,
}: {
  entry: DebugEntry
  open: boolean
  onToggle: () => void
}) {
  return (
    <View style={styles.row}>
      <Pressable accessibilityLabel={summary(entry)} onPress={onToggle}>
        <View style={styles.summary}>
          <Text style={styles.time}>{new Date(entry.at).toLocaleTimeString()}</Text>
          <Text style={[styles.badge, badgeStyle(entry)]}>{badgeText(entry)}</Text>
          <Text style={styles.summaryText} numberOfLines={open ? undefined : 2}>
            {summary(entry)}
          </Text>
        </View>
      </Pressable>
      {open ? <Details entry={entry} /> : null}
    </View>
  )
}

function Details({ entry }: { entry: DebugEntry }) {
  if (entry.kind === "log") {
    return <Block title="Message" body={entry.message} />
  }
  return (
    <View style={styles.details}>
      {entry.error ? <Block title="Error" body={entry.error} /> : null}
      <Block title="Duration" body={`${entry.durationMs} ms`} />
      <Block title="Request headers" body={formatMap(entry.requestHeaders)} />
      <Block title="Request body" body={entry.requestBody} />
      <Block title="Response headers" body={formatMap(entry.responseHeaders)} />
      <Block title="Response body" body={entry.responseBody} />
    </View>
  )
}

function Block({ title, body }: { title: string; body: string | null }) {
  return (
    <View style={styles.block}>
      <Text style={styles.blockTitle}>{title}</Text>
      <Text selectable style={styles.code}>
        {body ? body : "(none)"}
      </Text>
    </View>
  )
}

function formatMap(map: Record<string, string>) {
  const lines = Object.entries(map).map(([name, value]) => `${name}: ${value}`)
  return lines.length ? lines.join("\n") : null
}

function summary(entry: DebugEntry) {
  if (entry.kind === "log") return entry.message.split("\n")[0] ?? ""
  return `${entry.method} ${entry.url}`
}

function badgeText(entry: DebugEntry) {
  if (entry.kind === "log") return entry.level.toUpperCase()
  return entry.status === null ? "ERR" : String(entry.status)
}

function badgeStyle(entry: DebugEntry) {
  if (entry.kind === "log") {
    return entry.level === "error" || entry.level === "warn" ? styles.badgeBad : styles.badgeOk
  }
  return entry.status !== null && entry.status < 400 ? styles.badgeOk : styles.badgeBad
}

const styles = StyleSheet.create({
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    paddingVertical: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.border,
  },
  chipSelected: { borderColor: C.accent, backgroundColor: C.accent },
  chipLabel: { fontSize: 13, fontWeight: "600", color: C.text },
  chipLabelSelected: { color: C.surface },
  spacer: { flex: 1 },
  clear: { fontSize: 13, color: C.accent },
  empty: { fontSize: 13, color: C.textMuted, paddingVertical: 16 },
  row: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  summary: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  time: { fontSize: 11, color: C.textMuted, fontFamily: MONO },
  badge: {
    fontSize: 11,
    fontWeight: "700",
    fontFamily: MONO,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    overflow: "hidden",
  },
  badgeOk: { color: C.text, backgroundColor: C.border },
  badgeBad: { color: C.surface, backgroundColor: C.accent },
  summaryText: { flexShrink: 1, fontSize: 12, color: C.text, fontFamily: MONO },
  details: { marginTop: 8, gap: 10 },
  block: { gap: 4 },
  blockTitle: { fontSize: 12, fontWeight: "600", color: C.textMuted },
  code: { fontSize: 11, lineHeight: 15, color: C.text, fontFamily: MONO },
})
