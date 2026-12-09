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

function Bar({ ratio, index, over }: { ratio: number; index: number; over: boolean }) {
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
      <Animated.View style={[styles.bar, { height }, over && styles.barOver, style]} />
    </View>
  )
}

function Plot({ chart }: { chart: Chart }) {
  const [width, setWidth] = useState(0)
  const values = chart.points.flatMap((point) => (point.value === null ? [] : [point.value]))
  const top = Math.max(...values, chart.goal ?? 0)
  const bottom = chart.kind === "line" ? Math.min(...values) : 0
  const span = top - bottom || 1
  // A line chart zooms to its own range, so a 0.4 kg change is visible; bars always start at zero.
  const pad = chart.kind === "line" ? span * 0.15 : 0
  const scale = (value: number) => (value - (bottom - pad)) / (span + pad * 2)

  return (
    <View style={styles.plot} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {chart.goal !== null && chart.kind === "bar" ? (
        <View style={[styles.goal, { bottom: scale(chart.goal) * PLOT_HEIGHT }]} />
      ) : null}
      {chart.kind === "bar" ? (
        <View style={styles.bars}>
          {chart.points.map((point, index) =>
            point.value === null ? (
              <View key={point.date} style={styles.barSlot} />
            ) : (
              <Bar
                key={point.date}
                index={index}
                ratio={scale(point.value)}
                over={chart.goal !== null && point.value > chart.goal}
              />
            ),
          )}
        </View>
      ) : width ? (
        <LineLayer chart={chart} width={width} scale={scale} />
      ) : null}
    </View>
  )
}

function LineLayer({
  chart,
  width,
  scale,
}: {
  chart: Chart
  width: number
  scale: (value: number) => number
}) {
  const step = width / Math.max(1, chart.points.length - 1)
  const dots = chart.points.flatMap((point, index) =>
    point.value === null
      ? []
      : [{ x: index * step, y: PLOT_HEIGHT - scale(point.value) * PLOT_HEIGHT, key: point.date }],
  )
  return (
    <Animated.View style={styles.line}>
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
          <Circle key={dot.key} cx={dot.x} cy={dot.y} r={3.5} fill={C.accent} />
        ))}
      </Svg>
    </Animated.View>
  )
}

/**
 * A chart in the chat. It opens on what the coach chose and the user can reshape it: pick another
 * range or another measure and the app asks for that chart from the logs, with no new question.
 */
export function ChartCard({ chart: first }: { chart: Chart }) {
  const [chart, setChart] = useState(first)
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
          <Text style={styles.subtitle}>
            {chart.average !== null ? `Avg ${format(chart.average)} ${chart.unit}` : ""}
            {last && chart.kind === "line" ? ` · Latest ${format(last.value!)} ${chart.unit}` : ""}
          </Text>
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
          <Plot key={`${chart.metric}-${chart.days}`} chart={chart} />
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
