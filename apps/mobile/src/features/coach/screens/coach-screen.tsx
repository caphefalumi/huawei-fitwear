import { useQuery, useQueryClient } from "@tanstack/react-query"
import * as Crypto from "expo-crypto"
import { router, useLocalSearchParams } from "expo-router"
import { SymbolView, type SymbolViewProps } from "expo-symbols"
import { useEffect, useRef, useState } from "react"
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native"
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable"
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller"
import Animated, {
  FadeIn,
  FadeInDown,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { BackHeader, Button } from "@/components/ui"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Pressable } from "@/components/ui/pressable"
import { SWIPE_COMMIT, SwipeAction, swipeGlyphs } from "@/components/ui/swipe-action"
import { localDate } from "@/features/meals"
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
  type CoachOutcome,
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
  outcome?: CoachOutcome
  /** The user's thumbs up or down on this answer. */
  rating?: "up" | "down"
  /** Added by the chat just now, so it slides in; turns loaded from history appear at once. */
  fresh?: boolean
}

/**
 * A message that arrives while the chat is open: it rises a few points and fades in. Not on web,
 * where Reanimated 4.7 pins a custom entering animation to an absolute position when it ends, so
 * the bubble overlaps what comes after it.
 */
const arrive =
  Platform.OS === "web"
    ? undefined
    : FadeInDown.duration(Motion.duration.base)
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

/** The server ends a chat after this many answers (`MAX_EXCHANGES` in the backend). */
export const CHAT_MAX_ANSWERS = 40

/** The full-chat notice takes the composer's place with a short fade; web skips it, see `arrive`. */
const noticeIn =
  Platform.OS === "web"
    ? undefined
    : FadeIn.duration(Motion.duration.base).easing(EASE_OUT).reduceMotion(ReduceMotion.System)

type Question = { input: { message: string } | { action: A2uiActionMessage }; shown: string }

const thumbs = {
  up: { ios: "hand.thumbsup", android: "thumb_up", web: "thumb_up" },
  upOn: { ios: "hand.thumbsup.fill", android: "thumb_up", web: "thumb_up" },
  down: { ios: "hand.thumbsdown", android: "thumb_down", web: "thumb_down" },
  downOn: {
    ios: "hand.thumbsdown.fill",
    android: "thumb_down",
    web: "thumb_down",
  },
} satisfies Record<string, SymbolViewProps["name"]>

/** How far above the newest message the chat can be before it offers a way back down. */
const FAR_FROM_END = 240

/**
 * Two follow-up questions for the newest answer, as assistant apps offer them: tweaks to what the
 * coach just suggested, or else the starter questions not asked yet in this chat.
 */
export function followUps(turn: Turn, asked: string[]): string[] {
  if (turn.outcome && turn.outcome !== "answered") return []
  const pending = turn.proposals?.filter((proposal) => proposal.status === "pending") ?? []
  const options = pending.some((proposal) => proposal.kind === "use_workout")
    ? ["Make it shorter", "Only bodyweight exercises"]
    : pending.length
      ? ["Make it higher in protein", "Something quicker to make"]
      : SUGGESTIONS
  const seen = new Set(asked.map((text) => text.toLowerCase()))
  return options.filter((option) => !seen.has(option.toLowerCase())).slice(0, 2)
}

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
  outcome: answer.outcome,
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
  const day = at.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  })
  const twin = all.filter((other) => other.title === chat.title).length > 1
  return twin
    ? `${day}, ${at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
    : day
}

/**
 * A recent chat. Swipe left to delete, as in Mail and Messages; long press and the screen reader's
 * action do the same. Each one asks first, so the row springs back.
 */
function ChatRow({
  title,
  when,
  disabled,
  onOpen,
  onDelete,
}: {
  title: string
  when: string
  disabled: boolean
  onOpen: () => void
  onDelete: () => void
}) {
  const swipeable = useRef<SwipeableMethods>(null)
  return (
    <View style={styles.chatRowWrap}>
      <ReanimatedSwipeable
        ref={swipeable}
        overshootRight={false}
        rightThreshold={SWIPE_COMMIT}
        // Gesture Handler takes the right-hand offset as a negative distance.
        dragOffsetFromRight={-12}
        onSwipeableOpen={() => {
          swipeable.current?.close()
          onDelete()
        }}
        renderRightActions={(_progress, translation) => (
          <SwipeAction
            translation={translation}
            side="right"
            color={C.accent}
            icon={swipeGlyphs.trash}
          />
        )}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open chat: ${title}, ${when}`}
          accessibilityHint="Swipe left to delete"
          accessibilityActions={[{ name: "delete", label: "Delete chat" }]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === "delete") onDelete()
          }}
          disabled={disabled}
          onPress={onOpen}
          onLongPress={onDelete}
          style={styles.chatRow}
        >
          <Text style={styles.chatTitle} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.chatDate}>{when}</Text>
        </Pressable>
      </ReanimatedSwipeable>
    </View>
  )
}

/**
 * Where the chat scrolls when a new answer arrives: its question at the top with a little room
 * above, or the answer's first line when the question's place is not known.
 */
export function answerScrollY(questionTop: number | undefined, answerTop: number) {
  return Math.max(0, (questionTop ?? answerTop) - 12)
}

export function CoachScreen() {
  const { ask: routeAsk } = useLocalSearchParams<{ ask?: string }>()
  const insets = useSafeAreaInsets()
  const reducedMotion = useReducedMotion()
  // The home indicator's inset sits under the keyboard while it is open, so it is dropped then.
  const keyboardOpen = useKeyboardState((state) => state.isVisible)
  const queryClient = useQueryClient()
  const [conversationId, setConversationId] = useState<string | undefined>()
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState("")
  const [pending, setPending] = useState(false)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<{ text: string } | null>(null)
  /** Set once the chat can take no more questions, with the one that didn't fit, if any. */
  const [full, setFull] = useState<{ question?: Question } | null>(null)
  const [retry, setRetry] = useState<(() => void) | null>(null)
  const [deleting, setDeleting] = useState<{
    id: string
    title: string
  } | null>(null)
  const [farFromEnd, setFarFromEnd] = useState(false)
  const scroll = useRef<ScrollViewInstance>(null)
  const request = useRef<AbortController | null>(null)
  /** Where each question's bubble sits in the chat, so its answer can scroll it to the top. */
  const questionTops = useRef(new Map<string, number>())
  /** The question being answered, so Stop can take it back into the composer. */
  const inflight = useRef<{ id: string; draft?: string } | null>(null)
  /** Where the chat scrolls next: to the end while asking, to the start of a new answer after. */
  const follow = useRef<{ to: "end" } | { to: "answer"; id: string } | null>(null)

  const chats = useQuery({
    queryKey: chatsKey,
    queryFn: ({ signal }) => listCoachChats(signal),
  })

  useEffect(() => () => request.current?.abort(), [])
  // A question tapped on Home arrives as a route param and is asked once, as if tapped here.
  const askedFromRoute = useRef(false)
  useEffect(() => {
    if (askedFromRoute.current || !routeAsk?.trim()) return
    askedFromRoute.current = true
    submit(routeAsk)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, [routeAsk])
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
    /** Ask in a new chat, as when the current one is full. */
    fresh = false,
  ) {
    if (request.current) return
    const asked: Turn = {
      id: `${turnId}-q`,
      role: "user",
      text: shown,
      fresh: true,
    }
    // A retry sends the same turn again, so its bubble moves down rather than doubling.
    setTurns((current) => [...current.filter((turn) => turn.id !== asked.id), asked])
    inflight.current = {
      id: asked.id,
      draft: "message" in input ? input.message : undefined,
    }
    setPending(true)
    setError(null)
    setRetry(null)
    follow.current = { to: "end" }
    posthog?.capture("coach_asked", {
      kind: "action" in input ? "action" : "message",
    })
    const controller = new AbortController()
    request.current = controller
    try {
      const charts = fresh ? undefined : chartsOnScreen()
      const answer = await askCoach(
        {
          conversationId: fresh ? undefined : conversationId,
          turnId,
          date: localDate(),
          ...(charts ? { charts } : {}),
          ...input,
        },
        controller.signal,
      )
      setConversationId(answer.conversationId)
      const id = `${turnId}-a`
      follow.current = { to: "answer", id }
      setTurns((current) => [...current, answerTurn(id, answer, true)])
      void queryClient.invalidateQueries({ queryKey: chatsKey })
    } catch (cause) {
      if (controller.signal.aborted) return
      if (cause instanceof ApiError && cause.status === 409) {
        // The chat is full, so the question was never asked: it leaves the chat and waits in the
        // notice that takes the composer's place, to be asked in a new chat.
        setTurns((current) => current.filter((turn) => turn.id !== asked.id))
        setFull({ question: { input, shown } })
        return
      }
      // The question stays on screen, as in chat apps, with the error and a way to ask it again.
      // An hour's limit says what to do in the server's words; asking again at once would only
      // meet the same answer, so it offers no Try again.
      const limited = cause instanceof ApiError && cause.status === 429
      setError({
        text: limited ? (cause as ApiError).message : apiErrorMessage(cause, "the coach's answer"),
      })
      if (!limited) setRetry(() => () => void send(input, shown, turnId))
    } finally {
      if (request.current === controller) {
        request.current = null
        inflight.current = null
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

  /** Stops waiting for an answer and gives the question back to the composer to edit. */
  function stop() {
    const question = inflight.current
    request.current?.abort()
    request.current = null
    inflight.current = null
    setPending(false)
    follow.current = null
    if (!question) return
    setTurns((current) => current.filter((turn) => turn.id !== question.id))
    if (question.draft) setDraft(question.draft)
    posthog?.capture("coach_stopped")
  }

  function rate(turnId: string, rating: "up" | "down") {
    setTurns((current) => current.map((turn) => (turn.id === turnId ? { ...turn, rating } : turn)))
    // The IDs match the server's coach_turn log line; the text is never sent.
    posthog?.capture("coach_feedback", {
      rating,
      conversationId: conversationId ?? null,
      turnId: turnId.replace(/-a$/, ""),
    })
  }

  function newChat() {
    request.current?.abort()
    request.current = null
    inflight.current = null
    follow.current = null
    questionTops.current.clear()
    setPending(false)
    setFarFromEnd(false)
    setConversationId(undefined)
    setTurns([])
    setError(null)
    setRetry(null)
    setFull(null)
    scroll.current?.scrollTo({ y: 0, animated: false })
  }

  /** Starts a new chat, asking there the question the full one couldn't take. */
  function continueInNewChat() {
    const question = full?.question
    newChat()
    posthog?.capture("coach_chat_continued", { withQuestion: Boolean(question) })
    if (question) void send(question.input, question.shown, undefined, true)
  }

  async function openChat(id: string) {
    setOpening(true)
    setError(null)
    try {
      const chat = await fetchCoachChat(id)
      setConversationId(chat.id)
      setTurns(chatTurns(chat))
      // A chat reopened at its limit says so at once, rather than after the next question fails.
      const answers = chat.turns.filter((turn) => turn.role === "assistant").length
      setFull(answers >= CHAT_MAX_ANSWERS ? {} : null)
      follow.current = { to: "end" }
    } catch (cause) {
      setError({ text: apiErrorMessage(cause, "this chat") })
      void queryClient.invalidateQueries({ queryKey: chatsKey })
    } finally {
      setOpening(false)
    }
  }

  function deleteChat(id: string) {
    setDeleting(null)
    // The row leaves at once; a failure puts it back and says so.
    queryClient.setQueryData<{ conversations: { id: string }[] }>(chatsKey, (data) =>
      data
        ? {
            conversations: data.conversations.filter((chat) => chat.id !== id),
          }
        : data,
    )
    void deleteCoachChat(id)
      .catch((cause) => setError({ text: apiErrorMessage(cause, "this chat") }))
      .finally(() => queryClient.invalidateQueries({ queryKey: chatsKey }))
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

  const empty = turns.length === 0 && !pending && !full
  const recent = chats.data?.conversations ?? []
  const latest = turns.at(-1)
  const nextQuestions =
    latest?.role === "assistant" && !pending && !error && !full
      ? followUps(
          latest,
          turns.filter((turn) => turn.role === "user").map((turn) => turn.text),
        )
      : []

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
      <View style={styles.chat}>
        <ScrollView
          ref={scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          scrollEventThrottle={100}
          onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
            const far =
              contentSize.height - layoutMeasurement.height - contentOffset.y > FAR_FROM_END
            if (far !== farFromEnd) setFarFromEnd(far)
          }}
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
                  Plans and tips from your goal and logs. Nothing is saved until you tap Save.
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
                    <ChatRow
                      key={chat.id}
                      title={chat.title}
                      when={chatWhen(chat, recent)}
                      disabled={opening}
                      onOpen={() => void openChat(chat.id)}
                      onDelete={() => setDeleting({ id: chat.id, title: chat.title })}
                    />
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
                entering={turn.fresh && !reducedMotion ? arrive : undefined}
                style={styles.userBubble}
                onLayout={(event) => questionTops.current.set(turn.id, event.nativeEvent.layout.y)}
              >
                <Text style={styles.userText}>{turn.text}</Text>
              </Animated.View>
            ) : (
              <Animated.View
                key={turn.id}
                entering={turn.fresh && !reducedMotion ? arrive : undefined}
                style={styles.answer}
                accessibilityLiveRegion="polite"
                onLayout={(event) => {
                  const target = follow.current
                  if (target?.to !== "answer" || target.id !== turn.id) return
                  follow.current = null
                  // As ChatGPT and Claude do, a new answer opens with its question at the top and
                  // its first line under it, not at its last line, which a long plan or a chart
                  // would push the question off screen to reach.
                  const question = questionTops.current.get(turn.id.replace(/-a$/, "-q"))
                  scroll.current?.scrollTo({
                    y: answerScrollY(question, event.nativeEvent.layout.y),
                    animated: true,
                  })
                }}
              >
                {turn.text ? <MarkdownText text={turn.text} /> : null}
                {turn.surface ? (
                  <A2uiSurface
                    message={turn.surface}
                    disabled={pending || full !== null}
                    onAction={(action) => void send({ action }, actionBubble(action))}
                  />
                ) : null}
                {turn.charts?.map((chart, index) => (
                  <ChartCard
                    key={`${chart.metric}-${chart.days}-${index}`}
                    chart={chart}
                    onShow={(metric, days) =>
                      shownCharts.current.set(`${turn.id}-${index}`, {
                        metric,
                        days,
                      })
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
                {!turn.outcome || turn.outcome === "answered" ? (
                  <View style={styles.feedback}>
                    {(["up", "down"] as const).map((rating) => (
                      <Pressable
                        key={rating}
                        accessibilityRole="button"
                        accessibilityLabel={rating === "up" ? "Good answer" : "Bad answer"}
                        accessibilityState={{
                          selected: turn.rating === rating,
                        }}
                        hitSlop={8}
                        onPress={() => rate(turn.id, rating)}
                        style={styles.feedbackButton}
                      >
                        <SymbolView
                          name={
                            rating === "up"
                              ? turn.rating === "up"
                                ? thumbs.upOn
                                : thumbs.up
                              : turn.rating === "down"
                                ? thumbs.downOn
                                : thumbs.down
                          }
                          size={17}
                          tintColor={turn.rating === rating ? C.accent : C.textMuted}
                        />
                      </Pressable>
                    ))}
                    {turn.rating ? (
                      <Text style={styles.feedbackThanks} accessibilityLiveRegion="polite">
                        Thanks for the feedback
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </Animated.View>
            ),
          )}
          {nextQuestions.length ? (
            <View style={styles.suggestions}>
              {nextQuestions.map((question) => (
                <Pressable
                  key={question}
                  accessibilityRole="button"
                  accessibilityHint="Asks the coach"
                  pressScale={Motion.pressScale}
                  style={styles.suggestion}
                  onPress={() => submit(question)}
                >
                  <Text style={styles.suggestionLabel}>{question}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {pending ? <TypingIndicator /> : null}
          {error ? (
            <View style={styles.error} accessibilityLiveRegion="polite">
              <Text style={styles.errorText}>{error.text}</Text>
              {retry ? <Button variant="secondary" label="Try again" onPress={retry} /> : null}
            </View>
          ) : null}
        </ScrollView>
        {farFromEnd ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scroll to the newest message"
            onPress={() => scroll.current?.scrollToEnd({ animated: true })}
            style={styles.toEnd}
          >
            <Text style={styles.toEndArrow}>↓</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={[styles.composer, { paddingBottom: 10 + (keyboardOpen ? 0 : insets.bottom) }]}>
        {full ? (
          // As Claude and ChatGPT do at a chat's limit, a notice takes the composer's place, so
          // there is no box to type into that could only fail.
          <Animated.View
            entering={reducedMotion ? undefined : noticeIn}
            style={styles.notice}
            accessibilityLiveRegion="polite"
          >
            <Text style={styles.noticeTitle} accessibilityRole="header">
              This chat is full
            </Text>
            <Text style={styles.noticeText}>
              A chat holds {CHAT_MAX_ANSWERS} questions. A new one still knows your meals, workouts
              and goals.
            </Text>
            {full.question ? (
              <Text style={styles.noticeQuestion} numberOfLines={2}>
                {full.question.shown}
              </Text>
            ) : null}
            <Button
              label={full.question ? "Ask in a new chat" : "Start a new chat"}
              accessibilityLabel={
                full.question ? `Ask "${full.question.shown}" in a new chat` : "Start a new chat"
              }
              onPress={continueInNewChat}
            />
          </Animated.View>
        ) : (
          <>
            <View style={styles.field}>
              <TextInput
                accessibilityLabel="Ask the coach"
                placeholder="Ask about meals, workouts or habits"
                placeholderTextColor={C.textMuted}
                value={draft}
                onChangeText={setDraft}
                maxLength={2000}
                multiline
                style={styles.input}
              />
              {pending ? (
                // While the coach works, the send button stops it, as in assistant apps.
                <Pressable
                  accessibilityLabel="Stop the answer"
                  onPress={stop}
                  pressScale={0.92}
                  style={styles.send}
                >
                  <View style={styles.stopSquare} />
                </Pressable>
              ) : (
                <Pressable
                  accessibilityLabel="Send to the coach"
                  disabled={!draft.trim()}
                  onPress={() => submit()}
                  pressScale={0.92}
                  style={[styles.send, !draft.trim() && styles.sendOff]}
                >
                  <Text style={styles.sendArrow}>↑</Text>
                </Pressable>
              )}
            </View>
            <Text style={styles.disclaimer}>The coach can make mistakes. Not medical advice.</Text>
          </>
        )}
      </View>
      <ConfirmDialog
        visible={deleting !== null}
        title="Delete this chat?"
        message={`"${deleting?.title ?? ""}" will be deleted. Saved meals stay in Meals.`}
        cancelLabel="Cancel"
        confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && deleteChat(deleting.id)}
      />
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.background, paddingHorizontal: 20 },
  chat: { flex: 1 },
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
  sectionTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: C.textMuted,
    paddingBottom: 4,
  },
  chatRowWrap: {
    overflow: "hidden",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
  },
  chatRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 48,
    backgroundColor: C.background,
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
  feedback: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: -2,
  },
  feedbackButton: {
    width: 36,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
  },
  feedbackThanks: { fontSize: 12, color: C.textMuted, paddingLeft: 4 },
  toEnd: {
    position: "absolute",
    bottom: 10,
    alignSelf: "center",
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  toEndArrow: { fontSize: 18, fontWeight: "600", color: C.text },
  error: { gap: 10 },
  notice: {
    gap: 8,
    padding: 16,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  noticeTitle: { fontSize: 15, fontWeight: "600", color: C.text },
  noticeText: { fontSize: 13, lineHeight: 18, color: C.textMuted },
  noticeQuestion: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    fontSize: 14,
    lineHeight: 20,
    color: C.text,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 4,
    borderRadius: 14,
    backgroundColor: C.card,
  },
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
    justifyContent: "center",
    backgroundColor: C.accent,
  },
  sendOff: { opacity: 0.35 },
  stopSquare: {
    width: 12,
    height: 12,
    borderRadius: 2,
    backgroundColor: C.onAccent,
  },
  disclaimer: {
    fontSize: 11,
    color: C.textMuted,
    textAlign: "center",
    paddingTop: 6,
  },
  sendArrow: {
    fontSize: 20,
    fontWeight: "700",
    color: C.onAccent,
    lineHeight: 24,
  },
})
