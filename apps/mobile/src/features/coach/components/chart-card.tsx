import * as Haptics from "expo-haptics"
import { useEffect, useRef, useState } from "react"
import { StyleSheet, Text, View } from "react-native"
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated"
import Svg, { Circle, Polyline } from "react-native-svg"

import { Pressable } from "@/components/ui/pressable"
import { localDate } from "@/features/meals"
import { ApiError } from "@/lib/api/client"
import { Palette as C } from "@/theme"
import { EASE_OUT } from "@/theme/easing"
import { Motion } from "@/theme/motion"

import {
  CHART_METRICS,
  CHART_RANGES,
  fetchChart,
  type Chart,
  type ChartMetric,
} from "../api/coach-api"

const PLOT_HEIGHT = 120
const MAX_BAR_STAGGER = 400

const format = (value: number) =>
  Math.abs(value) >= 1000
    ? value.toLocaleString(undefined, { maximumFractionDigits: 0 })
    : `${value}`

const shortDate = (key: string) =>
  new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })

/** The text a screen reader gets in place of the picture. */
export function describeChart(chart: Chart) {
  const logged = chart.points.filter((point) => point.value !== null)
  const last = logged[logged.length - 1]
  return [
    `${chart.title}, last ${chart.days} days.`,
    chart.average !== null ? `Average ${format(chart.average)} ${chart.unit}.` : "",
    last ? `Latest ${format(last.value!)} ${chart.unit} on ${shortDate(last.date)}.` : "",
    chart.goal !== null ? `Daily target ${format(chart.goal)} ${chart.unit}.` : "",
  ]
    .filter(Boolean)
    .join(" ")
}

/** What one day of the chart shows, for the header while it is picked. */
export function describeDay(chart: Chart, index: number) {
  const point = chart.points[index]
  if (!point) return ""
  return point.value === null
    ? `${shortDate(point.date)}: nothing logged`
    : `${shortDate(point.date)}: ${format(point.value)} ${chart.unit}`
}

function Bar({
  ratio,
  index,
  over,
  dim,
}: {
  ratio: number
  index: number
  over: boolean
  dim: boolean
}) {
  const reduced = useReducedMotion()
  const grown = useSharedValue(reduced ? 1 : 0)
  const height = Math.max(3, ratio * PLOT_HEIGHT)
  useEffect(() => {
    if (reduced) return
    // Bars rise left to right, the whole set within about half a second however many there are.
    grown.set(
      withDelay(
        Math.min(index * Motion.stagger, MAX_BAR_STAGGER),
        withTiming(1, { duration: Motion.duration.slow, easing: EASE_OUT }),
      ),
    )
    return () => cancelAnimation(grown)
  }, [grown, index, reduced])
  // The bar starts pushed down out of its slot and rises into place; the slot clips the rest.
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - grown.get()) * height }],
  }))
  return (
    <View style={styles.barSlot}>
      <Animated.View
        style={[styles.bar, { height }, over && styles.barOver, dim && styles.dim, style]}
      />
    </View>
  )
}

/**
 * The plot. Touching it picks the day under the finger, and dragging moves along the days, the
 * way Apple Health and Garmin show one day's value; the header then shows that day. A vertical
 * swipe still scrolls the chat.
 */
function Plot({
  chart,
  selected,
  onSelect,
}: {
  chart: Chart
  selected: number | null
  onSelect: (index: number | null) => void
}) {
  const [width, setWidth] = useState(0)
  const count = chart.points.length
  const step = chart.kind === "bar" ? width / count : width / Math.max(1, count - 1)
  const at = (x: number) => {
    const index = chart.kind === "bar" ? Math.floor(x / step) : Math.round(x / step)
    return Math.max(0, Math.min(count - 1, index))
  }
  const pick = (index: number | null) => {
    if (!width || index === selected) return
    if (index !== null) void Haptics.selectionAsync().catch(() => undefined)
    onSelect(index)
  }
  const guideX =
    selected === null ? null : chart.kind === "bar" ? (selected + 0.5) * step : selected * step
  const values = chart.points.flatMap((point) => (point.value === null ? [] : [point.value]))
  // An empty range still lays out its days, so a day can be picked to read "nothing logged".
  const top = values.length ? Math.max(...values, chart.goal ?? 0) : (chart.goal ?? 1)
  const bottom = chart.kind === "line" && values.length ? Math.min(...values) : 0
  const span = top - bottom || 1
  // A line chart zooms to its own range, so a 0.4 kg change is visible; bars always start at zero.
  const pad = chart.kind === "line" ? span * 0.15 : 0
  const scale = (value: number) => (value - (bottom - pad)) / (span + pad * 2)

  return (
    <View
      style={styles.plot}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      // Tapping the picked day again lets it go; any other touch picks the day under the finger.
      onResponderGrant={(event) => {
        const index = at(event.nativeEvent.locationX)
        pick(index === selected ? null : index)
      }}
      onResponderMove={(event) => pick(at(event.nativeEvent.locationX))}
      onResponderTerminationRequest={() => true}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`${chart.title}, one day at a time`}
      accessibilityValue={{
        text: selected === null ? "Swipe up or down to pick a day" : describeDay(chart, selected),
      }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) => {
        const from = selected ?? (event.nativeEvent.actionName === "increment" ? -1 : count)
        const next = from + (event.nativeEvent.actionName === "increment" ? 1 : -1)
        onSelect(Math.max(0, Math.min(count - 1, next)))
      }}
    >
      {chart.goal !== null && chart.kind === "bar" ? (
        <View style={[styles.goal, { bottom: scale(chart.goal) * PLOT_HEIGHT }]} />
      ) : null}
      {chart.kind === "bar" ? (
        <View style={styles.bars} pointerEvents="none">
          {chart.points.map((point, index) =>
            point.value === null ? (
              <View key={point.date} style={styles.barSlot} />
            ) : (
              <Bar
                key={point.date}
                index={index}
                ratio={scale(point.value)}
                over={chart.goal !== null && point.value > chart.goal}
                dim={selected !== null && selected !== index}
              />
            ),
          )}
        </View>
      ) : width ? (
        <LineLayer chart={chart} width={width} scale={scale} selected={selected} />
      ) : null}
      {guideX !== null ? (
        <View pointerEvents="none" style={[styles.guide, { left: guideX - 0.5 }]} />
      ) : null}
    </View>
  )
}

function LineLayer({
  chart,
  width,
  scale,
  selected,
}: {
  chart: Chart
  width: number
  scale: (value: number) => number
  selected: number | null
}) {
  const step = width / Math.max(1, chart.points.length - 1)
  const dots = chart.points.flatMap((point, index) =>
    point.value === null
      ? []
      : [
          {
            x: index * step,
            y: PLOT_HEIGHT - scale(point.value) * PLOT_HEIGHT,
            key: point.date,
            picked: index === selected,
          },
        ],
  )
  return (
    <Animated.View style={styles.line} pointerEvents="none">
      <Svg width={width} height={PLOT_HEIGHT}>
        <Polyline
          points={dots.map((dot) => `${dot.x},${dot.y}`).join(" ")}
          fill="none"
          stroke={C.accent}
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {dots.map((dot) => (
          <Circle
            key={dot.key}
            cx={dot.x}
            cy={dot.y}
            r={dot.picked ? 6 : 3.5}
            fill={C.accent}
            stroke={dot.picked ? C.surface : undefined}
            strokeWidth={dot.picked ? 2 : 0}
          />
        ))}
      </Svg>
    </Animated.View>
  )
}

/**
 * A chart in the chat. It opens on what the coach chose and the user can reshape it: pick another
 * range or another measure and the app asks for that chart from the logs, with no new question.
 */
export function ChartCard({
  chart: first,
  onShow,
}: {
  chart: Chart
  /** Called with the chart the chips switched to, so the chat can tell the coach. */
  onShow?: (metric: ChartMetric, days: number) => void
}) {
  const [chart, setChart] = useState(first)
  const [selected, setSelected] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [empty, setEmpty] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function show(metric: ChartMetric, days: number) {
    if (busy || (metric === chart.metric && days === chart.days && !empty)) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setEmpty(null)
    try {
      setChart(await fetchChart(metric, days, localDate(), controller.signal))
      setSelected(null)
      onShow?.(metric, days)
    } catch (cause) {
      if (controller.signal.aborted) return
      setEmpty(
        cause instanceof ApiError && cause.status === 404
          ? "Nothing is logged in that period yet."
          : "Couldn't load that chart. Try again.",
      )
    } finally {
      if (request.current === controller) setBusy(false)
    }
  }

  const logged = chart.points.filter((point) => point.value !== null)
  const last = logged[logged.length - 1]
  return (
    <View style={styles.card}>
      <View accessible accessibilityLabel={describeChart(chart)} style={styles.head}>
        <View style={styles.headCopy}>
          <Text style={styles.title}>{chart.title}</Text>
          {selected !== null ? (
            <Text style={styles.picked} accessibilityLiveRegion="polite">
              {describeDay(chart, selected)}
            </Text>
          ) : (
            <Text style={styles.subtitle}>
              {chart.average !== null
                ? `Avg ${format(chart.average)} ${chart.unit}`
                : "Nothing logged in these days yet"}
              {last && chart.kind === "line" ? `, latest ${format(last.value!)} ${chart.unit}` : ""}
            </Text>
          )}
        </View>
        {chart.goal !== null ? (
          <Text style={styles.goalLabel}>
            Target {format(chart.goal)} {chart.unit}
          </Text>
        ) : null}
      </View>

      <View style={[styles.body, busy && styles.busy]}>
        {empty ? (
          <Text style={styles.empty}>{empty}</Text>
        ) : (
          <Plot
            key={`${chart.metric}-${chart.days}`}
            chart={chart}
            selected={selected}
            onSelect={setSelected}
          />
        )}
        <View style={styles.axis}>
          <Text style={styles.axisLabel}>{shortDate(chart.points[0]!.date)}</Text>
          <Text style={styles.axisLabel}>
            {shortDate(chart.points[chart.points.length - 1]!.date)}
          </Text>
        </View>
      </View>

      <View style={styles.chips}>
        {CHART_METRICS.map((item) => (
          <Chip
            key={item.metric}
            label={item.label}
            active={item.metric === chart.metric}
            onPress={() => void show(item.metric, chart.days)}
          />
        ))}
      </View>
      <View style={styles.chips}>
        {CHART_RANGES.map((days) => (
          <Chip
            key={days}
            label={`${days} days`}
            active={days === chart.days}
            onPress={() => void show(chart.metric, days)}
          />
        ))}
      </View>
    </View>
  )
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      pressScale={Motion.pressScale}
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive]}
    >
      <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: 12,
    padding: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  head: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  headCopy: { flex: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: "700", color: C.text },
  subtitle: { fontSize: 13, color: C.textMuted },
  picked: { fontSize: 13, fontWeight: "600", color: C.text, fontVariant: ["tabular-nums"] },
  dim: { opacity: 0.35 },
  guide: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: C.textMuted,
  },
  goalLabel: { fontSize: 12, color: C.textMuted },
  body: { gap: 6 },
  busy: { opacity: 0.45 },
  plot: { height: PLOT_HEIGHT, justifyContent: "flex-end" },
  bars: { flexDirection: "row", alignItems: "flex-end", height: PLOT_HEIGHT, gap: 2 },
  barSlot: { flex: 1, height: PLOT_HEIGHT, justifyContent: "flex-end", overflow: "hidden" },
  bar: {
    width: "100%",
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    backgroundColor: C.accent,
  },
  barOver: { backgroundColor: C.accentSoft },
  goal: {
    position: "absolute",
    left: 0,
    right: 0,
    borderTopWidth: 1,
    borderStyle: "dashed",
    borderColor: C.textMuted,
  },
  line: { position: "absolute", left: 0, bottom: 0 },
  axis: { flexDirection: "row", justifyContent: "space-between" },
  axisLabel: { fontSize: 11, color: C.textMuted },
  empty: { height: PLOT_HEIGHT, textAlignVertical: "center", fontSize: 13, color: C.textMuted },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    minWidth: 0,
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: "center",
  },
  chipActive: { backgroundColor: C.accent, borderColor: C.accent },
  chipLabel: { fontSize: 13, color: C.text },
  chipLabelActive: { color: C.onAccent, fontWeight: "600" },
})
