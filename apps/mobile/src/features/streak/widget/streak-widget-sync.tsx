import { Asset } from "expo-asset"
import { File } from "expo-file-system"
import * as Linking from "expo-linking"
import { useEffect } from "react"
import { Platform } from "react-native"

import { captureException } from "@/lib/analytics/posthog"

import { useStreak } from "../hooks/use-streak"
import { MOOD_TEXT, type PetMood, type PetStage } from "../utils/streak"
import StreakWidget from "./streak-widget"
import type { StreakWidgetProps } from "./streak-widget.types"
import { type WidgetState, widgetTimeline } from "./widget-timeline"

/** Still pictures of the pet for each mood and stage, drawn from the same art as the app. */
const PET_PNG: Record<PetMood, Record<PetStage, number>> = {
  ready: {
    baby: require("@/assets/images/pet-png/ready-baby.png"),
    young: require("@/assets/images/pet-png/ready-young.png"),
    grown: require("@/assets/images/pet-png/ready-grown.png"),
    legend: require("@/assets/images/pet-png/ready-legend.png"),
  },
  happy: {
    baby: require("@/assets/images/pet-png/happy-baby.png"),
    young: require("@/assets/images/pet-png/happy-young.png"),
    grown: require("@/assets/images/pet-png/happy-grown.png"),
    legend: require("@/assets/images/pet-png/happy-legend.png"),
  },
  veryHappy: {
    baby: require("@/assets/images/pet-png/very-happy-baby.png"),
    young: require("@/assets/images/pet-png/very-happy-young.png"),
    grown: require("@/assets/images/pet-png/very-happy-grown.png"),
    legend: require("@/assets/images/pet-png/very-happy-legend.png"),
  },
  waiting: {
    baby: require("@/assets/images/pet-png/waiting-baby.png"),
    young: require("@/assets/images/pet-png/waiting-young.png"),
    grown: require("@/assets/images/pet-png/waiting-grown.png"),
    legend: require("@/assets/images/pet-png/waiting-legend.png"),
  },
  annoyed: {
    baby: require("@/assets/images/pet-png/annoyed-baby.png"),
    young: require("@/assets/images/pet-png/annoyed-young.png"),
    grown: require("@/assets/images/pet-png/annoyed-grown.png"),
    legend: require("@/assets/images/pet-png/annoyed-legend.png"),
  },
  fuming: {
    baby: require("@/assets/images/pet-png/fuming-baby.png"),
    young: require("@/assets/images/pet-png/fuming-young.png"),
    grown: require("@/assets/images/pet-png/fuming-grown.png"),
    legend: require("@/assets/images/pet-png/fuming-legend.png"),
  },
  lonely: {
    baby: require("@/assets/images/pet-png/lonely-baby.png"),
    young: require("@/assets/images/pet-png/lonely-young.png"),
    grown: require("@/assets/images/pet-png/lonely-grown.png"),
    legend: require("@/assets/images/pet-png/lonely-legend.png"),
  },
  crying: {
    baby: require("@/assets/images/pet-png/crying-baby.png"),
    young: require("@/assets/images/pet-png/crying-young.png"),
    grown: require("@/assets/images/pet-png/crying-grown.png"),
    legend: require("@/assets/images/pet-png/crying-legend.png"),
  },
}

/**
 * The widget cannot read the app's files, so the pet picture is copied into the folder the app
 * shares with it. Returns its file:// URL, or null when there is no shared folder.
 */
async function sharedPetImage(mood: PetMood, stage: PetStage): Promise<string | null> {
  const { widgetsDirectory } = require("expo-widgets") as typeof import("expo-widgets")
  if (!widgetsDirectory) return null
  const target = new File(widgetsDirectory, `pet-${mood}-${stage}.png`)
  if (!target.exists) {
    const asset = await Asset.fromModule(PET_PNG[mood][stage]).downloadAsync()
    if (!asset.localUri) return null
    new File(asset.localUri).copy(target)
  }
  return target.uri
}

let last = ""
/** Bumped by every write and by sign-out, so a slow image copy never lands after a newer state. */
let generation = 0

/** The streak screen, as a link the widget can open. */
const streakUrl = () => Linking.createURL("/streak")

function publish(props: StreakWidgetProps) {
  try {
    if (Platform.OS === "ios") {
      // WidgetKit redraws at each entry's time even while the app is closed.
      const entries = props.entries.length
        ? props.entries.map((entry) => ({
            date: new Date(entry.from),
            props: { ...props, entries: [entry] },
          }))
        : [{ date: new Date(), props }]
      StreakWidget.updateTimeline(entries)
    } else {
      // Android redraws every 30 minutes and picks the entry for the time itself.
      StreakWidget.updateSnapshot(props)
    }
  } catch (error) {
    captureException(error)
  }
}

/** Keeps the home-screen widget in step with the streak. Renders nothing. */
export function StreakWidgetSync() {
  const { days, today, loading, unavailable } = useStreak()
  useEffect(() => {
    if (loading || unavailable || Platform.OS === "web") return
    const states = widgetTimeline(days, today)
    const key = JSON.stringify(states)
    if (key === last) return
    last = key
    const mine = ++generation
    const images = new Map<string, Promise<string | null>>()
    const imageFor = (state: WidgetState) => {
      const id = `${state.mood}-${state.stage}`
      let image = images.get(id)
      if (!image) {
        image = sharedPetImage(state.mood, state.stage).catch((error) => {
          captureException(error)
          return null
        })
        images.set(id, image)
      }
      return image
    }
    void Promise.all(states.map(imageFor)).then((pictures) => {
      if (mine !== generation) return
      publish({
        url: streakUrl(),
        message: "Open VoocHealth to see your streak.",
        entries: states.map((state, index) => ({
          from: state.from,
          count: state.count,
          status: state.status,
          headline: state.headline,
          line: state.line,
          mood: MOOD_TEXT[state.mood].title,
          image: pictures[index] ?? null,
        })),
      })
    })
  }, [days, today, loading, unavailable])
  return null
}

/** After sign-out the widget no longer shows the account's streak. */
export function clearStreakWidget() {
  last = ""
  generation += 1
  if (Platform.OS === "web") return
  publish({ url: streakUrl(), entries: [], message: "Sign in to see your streak." })
}
