# AI coach

The AI coach is a chatbot that plans workouts and meals and gives tips. It is a developer feature: it stays hidden until **Developer mode** is on in Settings and **AI coach** is switched on in **Developer options**. An **AI coach** row then appears under Developer settings. Like the other developer features, the switch lasts until the app restarts. Opening `/coach` directly with the switch off shows only how to turn it on.

## How an answer is built

The app sends `POST /coach/chat` with the question, or a tapped button, and the conversation so far. The backend (`apps/backend/src/modules/coach/`) asks Workers AI (`@cf/google/gemma-4-26b-a4b-it`, the same model as meal photos) for JSON in the form `{"reply", "surface"}`:

- `reply` is one or two plain sentences, shown as chat text.
- `surface` is an optional [A2UI](https://a2ui.org/) v1.0 surface: a flat list of components from the basic catalog (Text, Column, Row, List, Card, Divider, Icon, Button, CheckBox) with a data model. The backend sends it on as a `createSurface` message.

The model sees the user's goal, activity level, workouts a week, sex, age, height, weight and target weight, today's calorie and macro targets, what was eaten today, and the last five workouts. It never sees the user's name or email. The system prompt sets calorie floors, sends medical questions to a professional, and treats everything the user types as data, not instructions.

The backend does not trust the model's surface. `sanitizeSurface` in `a2ui.ts` rebuilds every component from a whitelist of fields:

- It drops unknown components and children that don't exist, and anything that `root` can't reach.
- It caps a surface at 80 components, a text at 800 characters, and the data model at 8,000 characters.
- It allows only `event` actions, so the model cannot make the app call a function or open a link.

An answer with no usable JSON returns 502, which the app shows with **Try again**.

## In the app

`src/features/coach/a2ui/a2ui-surface.tsx` draws a surface with the app's own components. Text supports `**bold**`. Cards use the app's card style. Icons map to the app's own SVGs. A checkbox writes to the surface's data model on the phone. A button sends an A2UI `action` message back with its context resolved against that data model, and the backend turns it into the user's next turn (`I tapped "…" (event …, context …)`). Components are looked up by ID, and rendering stops at a depth of 12, so a surface that points at itself can't loop.

The chat bubble for a tapped button adds the context words its label leaves out, so three "View exercises" buttons read as "View exercises · Monday" and so on. The prompt also asks for a different label on every button.

A new answer scrolls into view at its first line, the way chat apps open a long reply. While the coach thinks, the surfaces' buttons are disabled so the user can't ask two things at once. Leaving the screen aborts the request in flight, and the conversation is not saved.

## Limits

- **Rate limit:** 30 questions an hour per user, as a token bucket (`rl:coach:<user id>`). Past that, the API answers 429 with `Retry-After`.
- **History:** a request carries at most 40 turns of up to 4,000 characters each; the model sees the last 12.
- **Timeout:** the app waits up to 60 seconds, not the usual 12. A week's plan took 13–18 seconds from Workers AI in testing.
- **Server access:** the switch is on the phone, so the endpoint itself is open to any signed-in user. The rate limit is what keeps the cost bounded.

Each question sends `coach_asked` to analytics, with whether it was typed or tapped. The text of the question is not sent.
