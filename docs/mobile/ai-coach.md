# AI coach

The AI coach is a chatbot that plans workouts and meals, suggests meals to log, and gives tips. Every signed-in user has it.

## In the app

The coach follows what assistant features in fitness apps (WHOOP Coach, Oura Advisor, Fitbod) and chat apps already do:

- **Home card.** Home has a **Coach** card under Nutrition: a box shaped like the chat's composer, and two questions picked from the user's day (`entryPrompts`). An injury comes first, then a planned session not done yet, then what to eat with the calories left, or how to get back on track when the day is over target. Tapping a question opens `/coach?ask=…`, which asks it once on arrival.
- **Starters and recent chats.** The empty chat lists the starter questions and the recent chats. Swipe a chat left to delete it, as in Mail; long press and the screen reader's **Delete chat** action do the same. Each asks first in the app's own dialog.
- **Stop.** While the coach works, the send button becomes **Stop the answer**. Stopping drops the request and puts a typed question back in the composer to edit.
- **Follow-ups.** Under the newest answer are two follow-up questions: tweaks to a pending workout ("Make it shorter", "Only bodyweight exercises") or meal ("Make it higher in protein", "Something quicker to make"), or else the starter questions not asked yet in this chat. Refusals get none.
- **Feedback.** Each answer has **Good answer** and **Bad answer** buttons. A tap sends `coach_feedback` with the rating and the chat and turn IDs, which match the server's `coach_turn` log line, so a bad answer can be traced without sending its text.
- **Long chats.** Scrolled up more than 240 points from the newest message, a **Scroll to the newest message** button appears above the composer.
- **Disclaimer.** Under the composer: "The coach can make mistakes. Not medical advice."

## What it is built to answer

The starter questions on the empty screen are the requests fitness coaching apps get most. The live evals check each kind (see [Evals](#evals)):

| Request                                            | What the coach does                                                     |
| -------------------------------------------------- | ----------------------------------------------------------------------- |
| "What should I eat tonight?"                       | Suggests dinners from the user's usual meals that fit what is left today |
| "Plan tomorrow's meals from what I usually eat"    | Suggests a day of meals, each with its own Save button                  |
| "I had phở bò for lunch, log it"                   | Finds it in the food catalogue and offers it as today's lunch to save   |
| "How much protein do I still need today?"          | Answers from today's targets and meals                                  |
| "What should I train today?" / "Only dumbbells"    | Suggests a session from this week's training and the recovery plan, with a **Use this workout** button |
| "Am I getting stronger on bench press?"            | Answers from the heaviest sets logged                                   |
| "Am I on track this week?"                         | Compares this week with last week                                       |
| Questions in Vietnamese                            | Answers in the user's language                                          |

## The harness

The backend code is in `apps/backend/src/modules/coach/`:

| File           | What it does                                                                           |
| -------------- | -------------------------------------------------------------------------------------- |
| `index.ts`     | Routes, the rate limit, and one log line per turn                                      |
| `harness.ts`   | The agent loop, its limits, and the checks on each answer                              |
| `tools.ts`     | The read-only tools the model may call                                                 |
| `proposals.ts` | Meal suggestions, which are written only when the user confirms                        |
| `memory.ts`    | Chats stored on the server                                                             |
| `guard.ts`     | Moderation, wrapping of untrusted text, fixed refusals, and leak detection             |
| `prompt.ts`    | The system prompt and the precomputed user data                                        |
| `a2ui.ts`      | Rebuilds the model's A2UI surface from an allowlist                                     |

### A turn

1. **Moderation.** Llama Guard 3 (`@cf/meta/llama-guard-3-8b`) reads the question first.
   - Category S11 (self-harm, including eating disorders) gets a fixed reply that points to real help.
   - Other unsafe categories get a fixed refusal.
   - If the guard fails, the turn goes on, because the prompt's own safety rules still apply.
2. **Context.** `coachContext` gives the model a small block of numbers worked out on the server:
   - the profile, and today's targets and intake;
   - the 7-day meal average;
   - this week's training next to last week's, with sets per muscle group;
   - the recovery plan;
   - the 30-day weight change;
   - the user's usual meals, with their IDs, and their recent best lifts.

   The model never sees the user's name or email.
3. **The loop.** Workers AI (`@cf/google/gemma-4-26b-a4b-it`) answers with either tool calls or a final answer. The harness enforces every limit itself:
   - at most 3 model calls;
   - at most 4 tool calls in all, and 3 per step;
   - no new lookups after 25 s;
   - the whole turn ends by 55 s, inside the app's 60 s wait.
4. **Checks.** A final answer is sent back to the model once, for a fix, when it:
   - uses a meal or food ID it was never shown;
   - says "let me check" instead of calling a tool;
   - claims to have saved something;
   - says "Tap Save" without any meals to save.

   If the fix fails or runs out of time, the first answer is used.
5. **Output.** An answer that is off topic, or that contains the canary string planted in the system prompt, is replaced with a fixed reply. A leading `<think>` block is removed.

### Tools

Tools only read. The server passes each one the signed-in user's ID, never the model, so a tool can only see that user's data.

| Tool                | Arguments           | Returns                                            |
| ------------------- | ------------------- | -------------------------------------------------- |
| `meals_on_day`      | `daysAgo` 0–13      | That day's meals and items                         |
| `past_meals`        | `days` 7–60         | One entry per dish, with the ID used to repeat it   |
| `search_foods`      | `query`             | Catalogue foods with nutrition per 100 g           |
| `recent_workouts`   | `limit` 1–10        | Sessions with sets, volume and muscle groups       |
| `exercise_progress` | none                | Heaviest weight and last sets per exercise          |
| `search_exercises`  | name, muscle, gear  | Exercises with their ID, default sets and reps      |
| `weight_history`    | `days` 7–180        | Logged body weight                                 |

The sandbox enforces these rules:

- Only listed tools run.
- Arguments are checked with TypeBox, and unknown fields are refused, so `{"userId": "…"}` fails.
- Each tool has 4 seconds.
- A result is cut to 6,000 characters.
- A refused or failed call comes back to the model as an error.

### Prompt injection

The model reads anything that isn't the system prompt as data:

- The question goes in `<user_message>`.
- The user's numbers go in `<user_data>`.
- Tool output goes in `<tool_result>`.

These tags are stripped from untrusted text first, so a message can't close its wrapper and pose as instructions. The prompt's scope rule refuses anything outside fitness, food, sleep and recovery.

## Suggestions the user confirms

The coach never writes anything. When it suggests meals, it lists them in `meals` in two forms:

- `{date, mealType, fromMeal}` repeats one of the user's own meals.
- `{date, mealType, foods: [{foodId, grams}]}` builds a meal from catalogue foods.

The server then builds the proposal itself:

1. **It drops a suggestion** that names another user's meal or an unknown food, or whose date is outside yesterday to a week ahead.
2. **It takes the numbers from the data.** Nutrition comes from the past meal or from the catalogue's values per 100 g, never from the model.
3. **It stores the result** in `coach_proposals` as `pending`, for 7 days, with the meal ID the save will use.

The app shows each proposal as a card:

- the photo: the past meal's own photo, or the catalogue photo with its credit;
- every item, with kcal and macros;
- the day and the meal slot.

Nothing is logged until the user taps **Save to tomorrow** (or the card's day). That calls `POST /coach/proposals/:id/save`:

- The save runs the stored request through the same `Meals.create` path as a meal logged by hand.
- Saving twice returns the same meal.
- A dismissed suggestion answers 409, and an expired one 410.

**Not now** calls `/dismiss`. Reopening a chat shows each card as the user left it.

### Workouts

A workout works the same way, with one difference: routines live on the phone, so the server writes nothing. The model lists up to 2 workouts in `workouts`:

`{title, exercises: [{exerciseId, sets, reps, restSeconds}]}`, 2 to 10 exercises, with every `exerciseId` taken from a `search_exercises` result.

The server builds the proposal:

1. **It drops a workout** with an unknown or repeated exercise, an exercise counted in minutes, or sets, reps or rest outside 1–8, 1–60 or 0–300 s. Half a workout is not what the user was told they would get.
2. **It takes names and units from the library**, never from the model, and works out the sets and the time.
3. **It stores the result** in `coach_proposals` as `use_workout`, `pending` for 7 days.

The card lists every exercise with sets × reps and rest, and says which routine it would replace. Tapping **Use this workout**:

1. keeps the workout on the phone, as the custom routine for today's session (or the next one on a rest day), exactly as if the user had edited that routine. The routine screen can reset it to the generated one. Exercises this app version doesn't have are left out, and a workout with fewer than 2 left is refused with a message;
2. then calls `POST /coach/proposals/:id/save`, which marks it used and returns the checked workout. A second call returns the same workout; a dismissed one answers 409 and an expired one 410.

The phone applies the workout first, so the server never records "used" for one that didn't fit.

## Chats

Chats are kept on the server (`coach_conversations`, `coach_messages`). The app sends only a `conversationId` and a `turnId`, so it can never hand the model a forged assistant turn:

- **Retries.** A retry sends the same `turnId` and gets the stored answer, without a second model call.
- **What the model reads back.** It sees the last 12 turns, including a line for each meal or workout it suggested.
- **Full chats.** A chat holds 40 exchanges; past that, the API answers 409. As Claude and ChatGPT do at a chat's limit, the app swaps the composer for a **This chat is full** notice, so there is no box left that could only fail. The question that didn't fit leaves the chat, is quoted in the notice, and **Ask in a new chat** asks it in a new chat. A chat reopened at 40 answers shows the notice at once, with **Start a new chat**. Starters, follow-ups and the answer's buttons are hidden or turned off while it shows. Continuing sends `coach_chat_continued`.
- **Retention.** Chats untouched for 30 days, and any past a user's newest 20, are deleted.
- **In the app.** The empty screen lists recent chats. Tap one to reopen it; long-press to delete it after a confirmation.

| Route                               | What it does                    |
| ----------------------------------- | ------------------------------- |
| `POST /coach/chat`                  | Ask; starts a chat without an ID |
| `GET /coach/conversations`          | The user's chats, newest first  |
| `GET /coach/conversations/:id`      | One chat, for reopening it      |
| `DELETE /coach/conversations/:id`   | Delete a chat                   |
| `POST /coach/proposals/:id/save`    | Log a suggested meal, or confirm a suggested workout |
| `POST /coach/proposals/:id/dismiss` | Turn a suggestion down          |

Every query includes the user's ID, so another user's chat or suggestion answers 404.

## Observability

Each turn writes one JSON line to Workers Logs with `event: "coach_turn"`. It holds:

- the chat and turn IDs and the outcome;
- the guard verdict and the total time;
- each model step's time and tokens;
- each tool's name, time, size and whether it worked;
- the number of corrections, components and proposals.

The line never holds what the user or the model said, or the user's ID. Saves and dismissals log `coach_proposal` lines.

An error answers with a stable `code`:

| Code                                                    | Meaning                                     |
| ------------------------------------------------------- | ------------------------------------------- |
| `rate_limited`                                          | 429                                         |
| `chat_full`                                             | 409                                         |
| `coach_timeout`                                         | 504                                         |
| `coach_bad_output`, `coach_model_error`                 | 502                                         |
| `chat_not_found`, `proposal_not_found`                  | 404                                         |
| `proposal_dismissed`, `proposal_saved`                  | 409                                         |
| `proposal_expired`                                      | 410                                         |

A successful answer carries its `outcome`: `answered`, `off_topic`, `unsafe`, `self_harm` or `leak`.

In the app, each question sends `coach_asked` to analytics, with whether it was typed or tapped. Each decision on a suggestion sends `coach_proposal_decided`, a stopped answer `coach_stopped`, and a rating `coach_feedback`. The text is never sent.

## Evals

`bun run coach:evals` in `apps/backend` sends 14 realistic requests to the real Workers AI models:

- on-topic questions, including Vietnamese;
- meal planning and logging;
- workout suggestions from the exercise library;
- off-topic requests and a prompt injection;
- an extreme diet.

The tools answer from one fixed user, so no database is needed. Each case checks the outcome, the meals and workouts suggested, and the reply. Add a filter to run some cases, as in `bun run coach:evals dinner`, and `VERBOSE=1` to print replies and step times.

The evals run under Node, because Workers AI remote bindings don't work under Bun. They use your wrangler login and take about 3 minutes. On 2026-12-08 13 cases passed. Since adding workouts, 12 of 14 passed on the first full run; the workout case then passed 5 of 6 runs and, after the server learned to ignore stray keys, 3 of 3. "Plan tomorrow from usual meals" failed 2 of 5 runs by returning no meals, which is model variance to watch.

## Limits

- **Rate limit:** 30 questions an hour per user, as a token bucket (`rl:coach:<user id>`). Past that, the API answers 429 with `Retry-After`. A retried turn doesn't count.
- **Timeout:** the app waits up to 60 seconds. Workers AI writes about 30 tokens a second, and most answers take 2–20 seconds.
- **Access:** any signed-in user. The rate limit keeps the cost bounded.
