import { and, asc, desc, eq, exists, lt, notExists, notInArray, sql } from "drizzle-orm"
import { status } from "elysia"

import { coachConversations, coachMessages, getDb } from "../../db"
import { generateId } from "../../lib/id"
import { proposalStatuses } from "./proposals"

/** Turns the model reads back: the last six exchanges. */
export const HISTORY_MESSAGES = 12
/** A chat ends after this many exchanges, which bounds what one chat can cost. */
export const MAX_EXCHANGES = 40
/** Chats untouched this long, and any past the newest few, are deleted. */
export const RETENTION_DAYS = 30
export const MAX_CONVERSATIONS = 20

export type StoredTurn = { role: "user" | "assistant"; text: string }

const notFound = () =>
  status(404, {
    success: false,
    code: "chat_not_found",
    message: "Chat not found. Start a new chat.",
  })

/** A short title from the first question, so the user can tell chats apart. */
export function chatTitle(question: string) {
  const cleaned = question.replace(/\s+/g, " ").trim()
  if (!cleaned) return "New chat"
  return cleaned.length <= 60 ? cleaned : `${cleaned.slice(0, 57).trimEnd()}...`
}

/**
 * The coach's server-side memory. The app sends a conversation id and the new turn only, so it
 * can never hand the model a forged assistant turn. Ownership is part of every query.
 */
export abstract class CoachMemory {
  /** Opens one of the user's chats, or starts one when no id is given. */
  static async open(userId: string, conversationId: string | undefined, question: string) {
    const db = getDb()
    if (conversationId) {
      const found = await db
        .select({ id: coachConversations.id })
        .from(coachConversations)
        .where(
          and(eq(coachConversations.id, conversationId), eq(coachConversations.userId, userId)),
        )
        .get()
      if (!found) throw notFound()
      return found.id
    }
    const now = new Date()
    // A first turn that failed (rate limit, model error) leaves a chat with no messages. Reuse it,
    // so a retry does not list the same question twice.
    const empty = await db
      .select({ id: coachConversations.id })
      .from(coachConversations)
      .where(and(eq(coachConversations.userId, userId), notExists(CoachMemory.turnsOf())))
      .get()
    if (empty) {
      await db
        .update(coachConversations)
        .set({ title: chatTitle(question), updatedAt: now })
        .where(eq(coachConversations.id, empty.id))
        .run()
      return empty.id
    }
    const id = `chat-${generateId()}`
    await db
      .insert(coachConversations)
      .values({ id, userId, title: chatTitle(question), createdAt: now, updatedAt: now })
      .run()
    await CoachMemory.prune(userId, now)
    return id
  }

  /** Any message in the chat being filtered on. */
  private static turnsOf() {
    return getDb()
      .select({ id: coachMessages.conversationId })
      .from(coachMessages)
      .where(eq(coachMessages.conversationId, coachConversations.id))
  }

  /** The stored answer to a turn the app already sent, so a retry never asks the model twice. */
  static async answered(conversationId: string, turnId: string): Promise<unknown | null> {
    const row = await getDb()
      .select({ payload: coachMessages.payload })
      .from(coachMessages)
      .where(
        and(
          eq(coachMessages.conversationId, conversationId),
          eq(coachMessages.turnId, turnId),
          eq(coachMessages.role, "assistant"),
        ),
      )
      .get()
    return row?.payload ? (JSON.parse(row.payload) as unknown) : null
  }

  /** The newest turns, oldest first, and how many exchanges the chat already has. */
  static async history(conversationId: string) {
    const rows = await getDb()
      .select({ role: coachMessages.role, text: coachMessages.text })
      .from(coachMessages)
      .where(eq(coachMessages.conversationId, conversationId))
      // Two turns can be saved in the same millisecond; the row order they were inserted in
      // breaks the tie, so the model never reads an answer before its question.
      .orderBy(desc(coachMessages.createdAt), sql`rowid desc`)
      .limit(MAX_EXCHANGES * 2 + 1)
      .all()
    const exchanges = rows.filter((row) => row.role === "assistant").length
    return { turns: rows.slice(0, HISTORY_MESSAGES).reverse() as StoredTurn[], exchanges }
  }

  /** Saves a question and its answer together, so a chat never holds half an exchange. */
  static async save(
    conversationId: string,
    turnId: string,
    question: string,
    answer: { text: string; payload: unknown },
  ) {
    const db = getDb()
    const now = new Date()
    await db.batch([
      db
        .insert(coachMessages)
        .values({ conversationId, turnId, role: "user", text: question, createdAt: now })
        .onConflictDoNothing(),
      db
        .insert(coachMessages)
        .values({
          conversationId,
          turnId,
          role: "assistant",
          text: answer.text,
          payload: JSON.stringify(answer.payload),
          // One millisecond later, so an answer always sorts after its question.
          createdAt: new Date(now.getTime() + 1),
        })
        .onConflictDoNothing(),
      db
        .update(coachConversations)
        .set({ updatedAt: now })
        .where(eq(coachConversations.id, conversationId)),
    ])
  }

  /** The user's chats, newest first. */
  static async list(userId: string) {
    const conversations = await getDb()
      .select({
        id: coachConversations.id,
        title: coachConversations.title,
        updatedAt: coachConversations.updatedAt,
      })
      .from(coachConversations)
      // A chat whose first turn never got an answer has nothing to reopen.
      .where(and(eq(coachConversations.userId, userId), exists(CoachMemory.turnsOf())))
      .orderBy(desc(coachConversations.updatedAt))
      .limit(MAX_CONVERSATIONS)
      .all()
    return { conversations }
  }

  /** One of the user's chats with every turn, for reopening it. */
  static async messages(userId: string, conversationId: string) {
    const db = getDb()
    const conversation = await db
      .select({ id: coachConversations.id, title: coachConversations.title })
      .from(coachConversations)
      .where(and(eq(coachConversations.id, conversationId), eq(coachConversations.userId, userId)))
      .get()
    if (!conversation) throw notFound()
    const rows = await db
      .select({
        turnId: coachMessages.turnId,
        role: coachMessages.role,
        text: coachMessages.text,
        payload: coachMessages.payload,
      })
      .from(coachMessages)
      .where(eq(coachMessages.conversationId, conversationId))
      .orderBy(asc(coachMessages.createdAt), sql`rowid`)
      .all()
    type Answer = { proposals?: { id: string; status: string }[] }
    const answers = new Map(
      rows.flatMap((row) =>
        row.role === "assistant" && row.payload
          ? [[row, JSON.parse(row.payload) as Answer] as const]
          : [],
      ),
    )
    // A suggestion shows what the user decided since, not how it was first offered.
    const decided = await proposalStatuses(
      userId,
      [...answers.values()].flatMap((answer) => answer.proposals?.map((item) => item.id) ?? []),
    )
    for (const answer of answers.values())
      for (const proposal of answer.proposals ?? [])
        proposal.status = decided.get(proposal.id) ?? proposal.status
    return {
      ...conversation,
      turns: rows.map((row) => ({
        turnId: row.turnId,
        role: row.role,
        // A question is shown as asked; an answer as the reply and surface it was sent as.
        ...(answers.has(row) ? { answer: answers.get(row) } : { text: row.text }),
      })),
    }
  }

  static async remove(userId: string, conversationId: string) {
    const deleted = await getDb()
      .delete(coachConversations)
      .where(and(eq(coachConversations.id, conversationId), eq(coachConversations.userId, userId)))
      .returning({ id: coachConversations.id })
      .all()
    if (!deleted.length) throw notFound()
    return { success: true }
  }

  /** Deletes the user's chats past the retention window and past the newest few. */
  static async prune(userId: string, now = new Date()) {
    const db = getDb()
    const keep = await db
      .select({ id: coachConversations.id })
      .from(coachConversations)
      .where(eq(coachConversations.userId, userId))
      .orderBy(desc(coachConversations.updatedAt))
      .limit(MAX_CONVERSATIONS)
      .all()
    const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86_400_000)
    await db.batch([
      db.delete(coachConversations).where(
        and(
          eq(coachConversations.userId, userId),
          notInArray(
            coachConversations.id,
            keep.map((row) => row.id),
          ),
        ),
      ),
      db
        .delete(coachConversations)
        .where(
          and(eq(coachConversations.userId, userId), lt(coachConversations.updatedAt, cutoff)),
        ),
    ])
  }
}
