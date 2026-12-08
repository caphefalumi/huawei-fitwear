import { router } from "expo-router"
import { useEffect, useRef, useState } from "react"
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native"
import { KeyboardAvoidingView } from "react-native-keyboard-controller"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { BackHeader, Button, PageHeading } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { localDate } from "@/features/meals"
import { useDeveloperMode } from "@/features/profile/store/developer-mode.store"
import { posthog } from "@/lib/analytics/posthog"
import { apiErrorMessage } from "@/lib/api/client"
import { Palette as C } from "@/theme"

import { A2uiSurface, MarkdownText } from "../a2ui/a2ui-surface"
import type { A2uiActionMessage, CreateSurfaceMessage } from "../a2ui/types"
import { askCoach, type CoachTurn } from "../api/coach-api"

type Turn = {
  id: number
  role: "user" | "assistant"
  text: string
  surface?: CreateSurfaceMessage
}

export const SUGGESTIONS = [
  "Plan my workouts this week",
  "Plan my meals for today",
  "Give me a tip for today",
]
const MAX_TURN_TEXT = 4000

/** What the coach said, as text it can read back: the reply and the words in its surface. */
function turnText(turn: Turn): string {
  const words = (turn.surface?.createSurface.components ?? [])
    .flatMap((item) =>
      item.component === "Text" && typeof item.text === "string" ? [item.text] : [],
    )
    .join("\n")
  return [turn.text, words].filter(Boolean).join("\n").slice(0, MAX_TURN_TEXT) || "(no reply)"
}

/**
 * The chat bubble for a tapped button: its label, plus the words in its context the label leaves
 * out, so three "View exercises" buttons read as "View exercises · Monday" and so on.
 */
export function actionBubble({ action }: A2uiActionMessage): string {
  const label = action.userMessage || action.name
  const extra = Object.values(action.context)
    .filter(
      (value): value is string =>
        typeof value === "string" && value.length > 0 && value.length <= 40,
    )
    .filter((value) => !label.toLowerCase().includes(value.toLowerCase()))
    .slice(0, 2)
  return [label, ...extra].join(" · ")
}

export function CoachScreen() {
  const enabled = useDeveloperMode((state) => state.enabled && state.features.coach)
  const insets = useSafeAreaInsets()
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState<(() => void) | null>(null)
  const nextId = useRef(0)
  const scroll = useRef<ScrollViewInstance>(null)
  const request = useRef<AbortController | null>(null)
  /** Where the chat scrolls next: to the end while asking, to the start of a new answer after. */
  const follow = useRef<{ to: "end" } | { to: "answer"; id: number } | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  async function send(input: { message: string } | { action: A2uiActionMessage }, shown: string) {
    if (request.current) return
    const history: CoachTurn[] = turns.map((turn) => ({ role: turn.role, text: turnText(turn) }))
    const asked: Turn = { id: nextId.current++, role: "user", text: shown }
    setTurns((current) => [...current, asked])
    setPending(true)
    setError(null)
    setRetry(null)
    follow.current = { to: "end" }
    posthog?.capture("coach_asked", { kind: "action" in input ? "action" : "message" })
    const controller = new AbortController()
    request.current = controller
    try {
      const answer = await askCoach({ history, date: localDate(), ...input }, controller.signal)
      const id = nextId.current++
      follow.current = { to: "answer", id }
      setTurns((current) => [
        ...current,
        {
          id,
          role: "assistant",
          text: answer.reply,
          surface: answer.messages.find((message) => message.createSurface),
        },
      ])
    } catch (cause) {
      if (controller.signal.aborted) return
      // The question stays on screen, with a way to ask it again.
      setTurns((current) => current.filter((turn) => turn.id !== asked.id))
      setError(apiErrorMessage(cause, "the coach's answer"))
      setRetry(() => () => void send(input, shown))
    } finally {
      if (request.current === controller) {
        request.current = null
        setPending(false)
      }
    }
  }

  const submit = (text = draft) => {
    const message = text.trim()
    if (!message || pending) return
    setDraft("")
    void send({ message }, message)
  }

  if (!enabled)
    return (
      <View style={[styles.screen, { paddingTop: 12 + insets.top }]}>
        <BackHeader label="Back" onPress={() => router.back()} />
        <PageHeading
          title="AI coach"
          subtitle="Turn on AI coach in Settings, Developer options to try it."
        />
      </View>
    )

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.screen}>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (follow.current?.to === "end") scroll.current?.scrollToEnd({ animated: true })
        }}
        contentContainerStyle={[styles.content, { paddingTop: 12 + insets.top }]}
      >
        <BackHeader label="Back" onPress={() => router.back()} />
        <PageHeading
          title="AI coach"
          subtitle="Plans and tips from your goal and logs. Suggestions, not medical advice."
        />
        {turns.length === 0 && !pending ? (
          <View style={styles.suggestions}>
            {SUGGESTIONS.map((suggestion) => (
              <Pressable
                key={suggestion}
                accessibilityRole="button"
                style={styles.suggestion}
                onPress={() => submit(suggestion)}
              >
                <Text style={styles.suggestionLabel}>{suggestion}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {turns.map((turn) =>
          turn.role === "user" ? (
            <View key={turn.id} style={styles.userBubble}>
              <Text style={styles.userText}>{turn.text}</Text>
            </View>
          ) : (
            <View
              key={turn.id}
              style={styles.answer}
              accessibilityLiveRegion="polite"
              onLayout={(event) => {
                const target = follow.current
                if (target?.to !== "answer" || target.id !== turn.id) return
                follow.current = null
                // A long plan opens at its first line, as chat apps do, not at its last.
                scroll.current?.scrollTo({
                  y: Math.max(0, event.nativeEvent.layout.y - 12),
                  animated: true,
                })
              }}
            >
              {turn.text ? <MarkdownText text={turn.text} /> : null}
              {turn.surface ? (
                <A2uiSurface
                  message={turn.surface}
                  disabled={pending}
                  onAction={(action) => void send({ action }, actionBubble(action))}
                />
              ) : null}
            </View>
          ),
        )}
        {pending ? (
          <View style={styles.thinking} accessibilityLabel="The coach is thinking">
            <ActivityIndicator color={C.accent} />
            <Text style={styles.thinkingText}>Thinking…</Text>
          </View>
        ) : null}
        {error ? (
          <View style={styles.error} accessibilityLiveRegion="polite">
            <Text style={styles.errorText}>{error}</Text>
            {retry ? <Button variant="secondary" label="Try again" onPress={retry} /> : null}
          </View>
        ) : null}
      </ScrollView>
      <View style={[styles.composer, { paddingBottom: 10 + insets.bottom }]}>
        <TextInput
          accessibilityLabel="Ask the coach"
          placeholder="Ask about workouts, meals or habits"
          placeholderTextColor={C.textMuted}
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={() => submit()}
          returnKeyType="send"
          maxLength={2000}
          multiline
          style={styles.input}
        />
        <Button
          label="Send"
          accessibilityLabel="Send to the coach"
          disabled={!draft.trim() || pending}
          onPress={() => submit()}
          style={styles.send}
        />
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.background, paddingHorizontal: 20 },
  content: { gap: 14, paddingBottom: 20 },
  suggestions: { gap: 8 },
  suggestion: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  suggestionLabel: { fontSize: 14, color: C.text },
  userBubble: {
    alignSelf: "flex-end",
    maxWidth: "85%",
    backgroundColor: C.accent,
    borderRadius: 18,
    borderBottomRightRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  userText: { fontSize: 15, lineHeight: 21, color: C.onAccent },
  answer: { gap: 10 },
  thinking: { flexDirection: "row", alignItems: "center", gap: 8 },
  thinkingText: { fontSize: 14, color: C.textMuted },
  error: { gap: 10 },
  errorText: { fontSize: 14, lineHeight: 20, color: C.accent },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.border,
    backgroundColor: C.background,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    fontSize: 15,
    color: C.text,
  },
  send: { minHeight: 44, paddingHorizontal: 18 },
})
