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
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { BackHeader, Button, PageHeading } from "@/components/ui"
import { Pressable } from "@/components/ui/pressable"
import { localDate } from "@/features/meals"
import { useDeveloperMode } from "@/features/profile/store/developer-mode.store"
import { posthog } from "@/lib/analytics/posthog"
import { ApiError, apiErrorMessage } from "@/lib/api/client"
import { Palette as C } from "@/theme"

import { A2uiSurface, MarkdownText } from "../a2ui/a2ui-surface"
import type { A2uiActionMessage, CreateSurfaceMessage } from "../a2ui/types"
import {
  askCoach,
  deleteCoachChat,
  fetchCoachChat,
  listCoachChats,
  type CoachAnswer,
  type CoachChat,
  type MealProposal,
} from "../api/coach-api"
import { ProposalCard } from "../components/proposal-card"

type Turn = {
  id: string
  role: "user" | "assistant"
  text: string
  surface?: CreateSurfaceMessage
  proposals?: MealProposal[]
}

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

const answerTurn = (id: string, answer: CoachAnswer): Turn => ({
  id,
  role: "assistant",
  text: answer.reply,
  surface: answer.messages.find((message) => message.createSurface),
  proposals: answer.proposals ?? [],
})

function chatTurns(chat: CoachChat): Turn[] {
  return chat.turns.map((turn) =>
    turn.role === "user"
      ? { id: `${turn.turnId}-q`, role: "user", text: turn.text }
      : answerTurn(`${turn.turnId}-a`, turn.answer),
  )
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

  async function send(
    input: { message: string } | { action: A2uiActionMessage },
    shown: string,
    // A retry sends the same id, so a question the server already answered isn't asked twice.
    turnId = Crypto.randomUUID(),
  ) {
    if (request.current) return
    const asked: Turn = { id: `${turnId}-q`, role: "user", text: shown }
    setTurns((current) => [...current, asked])
    setPending(true)
    setError(null)
    setRetry(null)
    follow.current = { to: "end" }
    posthog?.capture("coach_asked", { kind: "action" in input ? "action" : "message" })
    const controller = new AbortController()
    request.current = controller
    try {
      const answer = await askCoach(
        { conversationId, turnId, date: localDate(), ...input },
        controller.signal,
      )
      setConversationId(answer.conversationId)
      const id = `${turnId}-a`
      follow.current = { to: "answer", id }
      setTurns((current) => [...current, answerTurn(id, answer)])
      void queryClient.invalidateQueries({ queryKey: chatsKey })
    } catch (cause) {
      if (controller.signal.aborted) return
      // The question stays in the composer's place, with a way to ask it again.
      setTurns((current) => current.filter((turn) => turn.id !== asked.id))
      const full = cause instanceof ApiError && cause.status === 409
      setError({ text: apiErrorMessage(cause, "the coach's answer"), full })
      if (!full) setRetry(() => () => void send(input, shown, turnId))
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

  function setProposal(turnId: string, proposalId: string, status: MealProposal["status"]) {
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
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (follow.current?.to === "end") scroll.current?.scrollToEnd({ animated: true })
        }}
        contentContainerStyle={[styles.content, { paddingTop: 12 + insets.top }]}
      >
        <View style={styles.header}>
          <BackHeader label="Back" onPress={() => router.back()} />
          {turns.length ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Start a new chat"
              onPress={newChat}
              style={styles.newChat}
            >
              <Text style={styles.link}>New chat</Text>
            </Pressable>
          ) : null}
        </View>
        <PageHeading
          title="AI coach"
          subtitle="Plans and tips from your goal and logs. Nothing is saved until you tap Save. Not medical advice."
        />
        {empty ? (
          <>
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
            {recent.length ? (
              <View style={styles.recent}>
                <Text style={styles.sectionTitle}>Recent chats</Text>
                {recent.map((chat) => (
                  <Pressable
                    key={chat.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Open chat: ${chat.title}`}
                    accessibilityHint="Long press to delete"
                    disabled={opening}
                    onPress={() => void openChat(chat.id)}
                    onLongPress={() => confirmDelete(chat.id, chat.title)}
                    style={styles.chatRow}
                  >
                    <Text style={styles.chatTitle} numberOfLines={1}>
                      {chat.title}
                    </Text>
                    <Text style={styles.chatDate}>
                      {new Date(chat.updatedAt).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
        {opening ? <ActivityIndicator color={C.accent} /> : null}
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
              {turn.proposals?.map((proposal) => (
                <ProposalCard
                  key={proposal.id}
                  proposal={proposal}
                  onChange={(status) => setProposal(turn.id, proposal.id, status)}
                />
              ))}
            </View>
          ),
        )}
        {pending ? (
          <View style={styles.thinking} accessibilityLabel="The coach is thinking">
            <ActivityIndicator color={C.accent} />
            <Text style={styles.thinkingText}>Looking at your logs…</Text>
          </View>
        ) : null}
        {error ? (
          <View style={styles.error} accessibilityLiveRegion="polite">
            <Text style={styles.errorText}>{error.text}</Text>
            {retry ? <Button variant="secondary" label="Try again" onPress={retry} /> : null}
            {error.full ? <Button label="Start a new chat" onPress={newChat} /> : null}
          </View>
        ) : null}
      </ScrollView>
      <View style={[styles.composer, { paddingBottom: 10 + insets.bottom }]}>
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
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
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
