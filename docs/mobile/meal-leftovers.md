# Meal leftovers

When someone doesn't finish a meal, they can photograph what was left, and the meal keeps only what was eaten. The meal then shows both photos side by side: as served, and what was left over.

## Flow

1. **Log leftovers** sits on a logged meal's screen for 24 hours after the meal's time. It opens the camera.
2. The photo is uploaded like any meal photo. `POST /meals/:id/leftovers/estimate` then shows Gemma two images: the meal's own photo as served, when it has one, followed by the leftovers. Gemma also gets the served foods as a numbered list. It answers with the share of each food left. This step saves nothing.
3. A sheet shows each item with what was eaten, rounded to the nearest quarter (none, ¼, ½, ¾, all), since a photo can't tell 60% from 65%. Each row shows the amount and calories that will remain, and the sheet totals what was eaten. The user corrects anything wrong.
4. **Update meal** sends `POST /meals/:id/leftovers` with the share eaten of each changed item. In one D1 batch the server:
   - scales those items;
   - removes the items not eaten at all;
   - stores the leftovers photo next to the served one.

## Rules

- **Once per meal.** A second photo would take the same leftovers off again, so both routes answer 409 once a meal has leftovers. Each item change in the batch checks that no leftovers were logged yet, so two requests racing past the first check still apply once.
- **An item with no answer is left as it is.** If the photo doesn't show the meal at all, the app asks for another photo instead of opening the sheet.
- **Nothing eaten:** the server refuses it, and the sheet suggests deleting the meal instead.
- **Everything eaten:** this is still saved. The photo shows the plate was cleared.
- **Rounding** matches the rest of the app: whole grams (at least 1), whole kcal, and macros to 0.1 g.

## Storage

- The served photo stays at `<user>/<meal>` in R2. The leftovers photo sits at `<user>/<meal>/leftovers` and is read from `GET /meals/:id/leftovers/photo`.
- Deleting a meal deletes both photos, and account deletion already removes everything under the user's prefix.
- On the phone, the leftovers photo is cached next to the served one under `<meal>/leftovers`.

## Analytics

`meal_leftovers_estimated` and `meal_leftovers_logged` (with how many items changed) show how often people use it and how often they correct the estimate.
