import { useQuery, useQueryClient } from "@tanstack/react-query"
import * as Crypto from "expo-crypto"
import { router } from "expo-router"
import { useEffect, useRef, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native"
import { KeyboardAvoidingView } from "react-native-keyboard-controller"
import Animated, { FadeInDown, ReduceMotion } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { BackHeader, Button, PageHeading } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { localDate } from "@/features/meals"
import { useDeveloperMode } from "@/features/profile/store/developer-mode.store"
import { posthog } from "@/lib/analytics/posthog"
import { ApiError, apiErrorMessage } from "@/lib/api/client"
import { Palette as C } from "@/theme"
import { EASE_OUT } from "@/theme/easing"
import { Motion } from "@/theme/motion"

import { A2uiSurface, MarkdownText } from "../a2ui/a2ui-surface"
import type { A2uiActionMessage, CreateSurfaceMessage } from "../a2ui/types"
import {
  askCoach,
  deleteCoachChat,
  fetchCoachChat,
  listCoachChats,
  type Chart,
  type ChartMetric,
  type CoachAnswer,
  type CoachChat,
  type Proposal,
} from "../api/coach-api"
import { ChartCard } from "../components/chart-card"
import { ProposalCard } from "../components/proposal-card"
import { TypingIndicator } from "../components/typing-indicator"

type Turn = {
  id: string
  role: "user" | "assistant"
  text: string
  surface?: CreateSurfaceMessage
  proposals?: Proposal[]
  charts?: Chart[]
  /** Added by the chat just now, so it slides in; turns loaded from history appear at once. */
  fresh?: boolean
}

/** A message that arrives while the chat is open: it rises a few points and fades in. */
const arrive = FadeInDown.duration(Motion.duration.base)
  .easing(EASE_OUT)
  .withInitialValues({ opacity: 0, transform: [{ translateY: 8 }] })
  .reduceMotion(ReduceMotion.System)

/** What people ask a fitness coach most, each one something the coach can answer from the logs. */
export const SUGGESTIONS = [
  "What should I eat tonight?",
  "Plan tomorrow's meals from what I usually eat",
  "How much protein do I still need today?",
  "What should I train today?",
  "Am I on track this week?",
  "Am I getting stronger on my lifts?",
]

const chatsKey = ["coach", "chats"] as const

/**
 * The chat bubble for a tapped button: its label, plus the words in its context the label leaves
 * out, so three "View exercises" buttons read as "View exercises, Monday" and so on.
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
  return [label, ...extra].join(", ")
}

const answerTurn = (id: string, answer: CoachAnswer, fresh = false): Turn => ({
  id,
  fresh,
  role: "assistant",
  text: answer.reply,
  surface: answer.messages.find((message) => message.createSurface),
  proposals: answer.proposals ?? [],
  charts: answer.charts ?? [],
})

function chatTurns(chat: CoachChat): Turn[] {
  return chat.turns.map((turn) =>
    turn.role === "user"
      ? { id: `${turn.turnId}-q`, role: "user", text: turn.text }
      : answerTurn(`${turn.turnId}-a`, turn.answer),
  )
}

/**
 * When a chat was last used. Chats that start with the same question also show the time, so two
 * rows never look the same.
 */
export function chatWhen(
  chat: { title: string; updatedAt: string | number },
  all: { title: string }[],
) {
  const at = new Date(chat.updatedAt)
  const day = at.toLocaleDateString("en-US", { month: "short", day: "numeric" })
  const twin = all.filter((other) => other.title === chat.title).length > 1
  return twin
    ? `${day}, ${at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
    : day
}

export function CoachScreen() {
  const enabled = useDeveloperMode((state) => state.enabled && state.features.coach)
  const insets = useSafeAreaInsets()
  const queryClient = useQueryClient()
  const [conversationId, setConversationId] = useState<string | undefined>()
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState("")
  const [pending, setPending] = useState(false)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<{ text: string; full?: boolean } | null>(null)
  const [retry, setRetry] = useState<(() => void) | null>(null)
  const scroll = useRef<ScrollViewInstance>(null)
  const request = useRef<AbortController | null>(null)
  /** Where the chat scrolls next: to the end while asking, to the start of a new answer after. */
  const follow = useRef<{ to: "end" } | { to: "answer"; id: string } | null>(null)

  const chats = useQuery({
    queryKey: chatsKey,
    queryFn: ({ signal }) => listCoachChats(signal),
    enabled: Boolean(enabled),
  })

  useEffect(() => () => request.current?.abort(), [])
  /** Each chart as its chips left it, by turn and position, so the coach knows what is shown. */
  const shownCharts = useRef(new Map<string, { metric: ChartMetric; days: number }>())

  /** The newest answer's charts, as they look now. */
  function chartsOnScreen() {
    const latest = turns.findLast((turn) => turn.charts?.length)
    return latest?.charts?.map(
      (chart, index) =>
        shownCharts.current.get(`${latest.id}-${index}`) ?? {
          metric: chart.metric,
          days: chart.days,
        },
    )
  }

  async function send(
    input: { message: string } | { action: A2uiActionMessage },
    shown: string,
    // A retry sends the same id, so a question the server already answered isn't asked twice.
    turnId = Crypto.randomUUID(),
  ) {
    if (request.current) return
    const asked: Turn = { id: `${turnId}-q`, role: "user", text: shown, fresh: true }
    setTurns((current) => [...current, asked])
    setPending(true)
    setError(null)
    setRetry(null)
    follow.current = { to: "end" }
    posthog?.capture("coach_asked", { kind: "action" in input ? "action" : "message" })
    const controller = new AbortController()
    request.current = controller
    try {
      const charts = chartsOnScreen()
      const answer = await askCoach(
        { conversationId, turnId, date: localDate(), ...(charts ? { charts } : {}), ...input },
        controller.signal,
      )
      setConversationId(answer.conversationId)
      const id = `${turnId}-a`
      follow.current = { to: "answer", id }
      setTurns((current) => [...current, answerTurn(id, answer, true)])
      void queryClient.invalidateQueries({ queryKey: chatsKey })
    } catch (cause) {
      if (controller.signal.aborted) return
      // The question stays in the composer's place, with a way to ask it again.
      setTurns((current) => current.filter((turn) => turn.id !== asked.id))
      const full = cause instanceof ApiError && cause.status === 409
      // A full chat or an hour's limit says what to do in the server's words; asking again at
      // once would only meet the same answer, so neither offers Try again.
      const limited = cause instanceof ApiError && cause.status === 429
      setError({
        text:
          full || limited
            ? (cause as ApiError).message
            : apiErrorMessage(cause, "the coach's answer"),
        full,
      })
      if (!full && !limited) setRetry(() => () => void send(input, shown, turnId))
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

  function newChat() {
    request.current?.abort()
    request.current = null
    setPending(false)
    setConversationId(undefined)
    setTurns([])
    setError(null)
    setRetry(null)
  }

  async function openChat(id: string) {
    setOpening(true)
    setError(null)
    try {
      const chat = await fetchCoachChat(id)
      setConversationId(chat.id)
      setTurns(chatTurns(chat))
      follow.current = { to: "end" }
    } catch (cause) {
      setError({ text: apiErrorMessage(cause, "this chat") })
      void queryClient.invalidateQueries({ queryKey: chatsKey })
    } finally {
      setOpening(false)
    }
  }

  function confirmDelete(id: string, title: string) {
    Alert.alert("Delete this chat?", `"${title}" will be deleted. Saved meals stay in Meals.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          void deleteCoachChat(id)
            .catch((cause) => setError({ text: apiErrorMessage(cause, "this chat") }))
            .finally(() => queryClient.invalidateQueries({ queryKey: chatsKey })),
      },
    ])
  }

  function setProposal(turnId: string, proposalId: string, status: Proposal["status"]) {
    setTurns((current) =>
      current.map((turn) =>
        turn.id === turnId
          ? {
              ...turn,
              proposals: turn.proposals?.map((item) =>
                item.id === proposalId ? { ...item, status } : item,
              ),
            }
          : turn,
      ),
    )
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

  const empty = turns.length === 0 && !pending
  const recent = chats.data?.conversations ?? []

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.screen}>
      <View style={[styles.header, { paddingTop: 12 + insets.top }]}>
        <BackHeader label="Back" onPress={() => router.back()} />
        <Text style={styles.title} accessibilityRole="header" pointerEvents="none">
          AI coach
        </Text>
        {turns.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Start a new chat"
            onPress={newChat}
            style={styles.newChat}
          >
            <Text style={styles.link}>New chat</Text>
          </Pressable>
        ) : (
          <View style={styles.newChat} />
        )}
      </View>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (follow.current?.to === "end") scroll.current?.scrollToEnd({ animated: true })
        }}
        contentContainerStyle={styles.content}
      >
        {empty ? (
          <>
            <View style={styles.greeting}>
              <Text style={styles.greetingTitle}>What can I help with?</Text>
              <Text style={styles.greetingText}>
                Plans and tips from your goal and logs. Nothing is saved until you tap Save. Not
                medical advice.
              </Text>
            </View>
            <View style={styles.suggestions}>
              {/* No entrance animation: on Android the chips stayed at opacity 0 once recent chats
                  loaded, leaving a blank gap where the suggestions should be. */}
              {SUGGESTIONS.map((suggestion) => (
                <Pressable
                  key={suggestion}
                  accessibilityRole="button"
                  pressScale={Motion.pressScale}
                  style={styles.suggestion}
                  onPress={() => submit(suggestion)}
                >
                  <Text style={styles.suggestionLabel}>{suggestion}</Text>
                </Pressable>
              ))}
            </View>
            {recent.length ? (
              <View style={styles.recent}>
                <Text style={styles.sectionTitle}>Recent chats</Text>
                {recent.map((chat) => (
                  <Pressable
                    key={chat.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Open chat: ${chat.title}, ${chatWhen(chat, recent)}`}
                    accessibilityHint="Long press to delete"
                    disabled={opening}
                    onPress={() => void openChat(chat.id)}
                    onLongPress={() => confirmDelete(chat.id, chat.title)}
                    style={styles.chatRow}
                  >
                    <Text style={styles.chatTitle} numberOfLines={1}>
                      {chat.title}
                    </Text>
                    <Text style={styles.chatDate}>{chatWhen(chat, recent)}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
        {opening ? <ActivityIndicator color={C.accent} /> : null}
        {turns.map((turn) =>
          turn.role === "user" ? (
            <Animated.View
              key={turn.id}
              entering={turn.fresh ? arrive : undefined}
              style={styles.userBubble}
            >
              <Text style={styles.userText}>{turn.text}</Text>
            </Animated.View>
          ) : (
            <Animated.View
              key={turn.id}
              entering={turn.fresh ? arrive : undefined}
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
              {turn.charts?.map((chart, index) => (
                <ChartCard
                  key={`${chart.metric}-${chart.days}-${index}`}
                  chart={chart}
                  onShow={(metric, days) =>
                    shownCharts.current.set(`${turn.id}-${index}`, { metric, days })
                  }
                />
              ))}
              {turn.proposals?.map((proposal) => (
                <ProposalCard
                  key={proposal.id}
                  proposal={proposal}
                  onChange={(status) => setProposal(turn.id, proposal.id, status)}
                />
              ))}
            </Animated.View>
          ),
        )}
        {pending ? <TypingIndicator /> : null}
        {error ? (
          <View style={styles.error} accessibilityLiveRegion="polite">
            <Text style={styles.errorText}>{error.text}</Text>
            {retry ? <Button variant="secondary" label="Try again" onPress={retry} /> : null}
            {error.full ? <Button label="Start a new chat" onPress={newChat} /> : null}
          </View>
        ) : null}
      </ScrollView>
      <View style={[styles.composer, { paddingBottom: 10 + insets.bottom }]}>
        <View style={styles.field}>
          <TextInput
            accessibilityLabel="Ask the coach"
            placeholder="Ask about meals, workouts or habits"
            placeholderTextColor={C.textMuted}
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={() => submit()}
            returnKeyType="send"
            maxLength={2000}
            multiline
            style={styles.input}
          />
          <Pressable
            accessibilityLabel="Send to the coach"
            disabled={!draft.trim() || pending}
            onPress={() => submit()}
            pressScale={0.92}
            style={[styles.send, (!draft.trim() || pending) && styles.sendOff]}
          >
            <Text style={styles.sendArrow}>↑</Text>
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.background, paddingHorizontal: 20 },
  content: { gap: 16, paddingTop: 8, paddingBottom: 24 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
  },
  title: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 18,
    textAlign: "center",
    fontSize: 17,
    fontWeight: "600",
    color: C.text,
  },
  greeting: { gap: 6, paddingTop: 24, paddingBottom: 8 },
  greetingTitle: { fontSize: 26, fontWeight: "700", color: C.text },
  greetingText: { fontSize: 14, lineHeight: 20, color: C.textMuted },
  newChat: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  link: { fontSize: 15, fontWeight: "600", color: C.accent },
  suggestions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  suggestion: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  suggestionLabel: { fontSize: 14, color: C.text },
  recent: { gap: 2, paddingTop: 6 },
  sectionTitle: { fontSize: 13, fontWeight: "600", color: C.textMuted, paddingBottom: 4 },
  chatRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
  },
  chatTitle: { flex: 1, fontSize: 15, color: C.text },
  chatDate: { fontSize: 13, color: C.textMuted },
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
  error: { gap: 10 },
  errorText: { fontSize: 14, lineHeight: 20, color: C.accent },
  composer: {
    paddingTop: 8,
    backgroundColor: C.background,
  },
  field: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingLeft: 16,
    paddingRight: 5,
    paddingVertical: 5,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 15,
    color: C.text,
  },
  send: {
    width: 40,
    height: 40,
    minWidth: 40,
    minHeight: 40,
    borderRadius: 20,
    alignItems: "center",
    backgroundColor: C.accent,
  },
  sendOff: { opacity: 0.35 },
  sendArrow: { fontSize: 20, fontWeight: "700", color: C.onAccent, lineHeight: 24 },
})
