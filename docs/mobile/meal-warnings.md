# Meal warnings

After a photo is analyzed, and before the meal is logged, the result screen shows a notice when the meal is fast food or sweets, or does not suit the user's goal. The notice gives the reason using the meal's own numbers, adds one tip, and never blocks **Log meal**. Meals that are already logged never show it.

The rules are in `src/features/meals/utils/meal-fit.ts`, and each one is something the user can check:

| Reason | When | Goals |
| --- | --- | --- |
| Fast food or sweets | An item's name matches a list of fast food, fried snacks, sweets and sugary drinks, in English and Vietnamese. Names are matched as whole words without accents, so "cake" does not match "pancake". | All |
| Calorie dense | Solid food over 240 kcal per 100 g. Drinks count toward neither the calories nor the grams. | Weight loss |
| High in fat | Fat over 45% of the meal's calories. Guidelines cap the day at 35%, so only a clear excess counts. | All but muscle gain |
| Over the target | Today's meals plus this one come to more than 110% of today's calorie target. The 10% margin absorbs error in the photo estimate. | All but muscle gain |
| Low protein | A main meal under 20 g of protein (ISSN: 20–40 g a meal). Snacks are exempt. | Muscle gain |

Density, fat share and protein are only judged on meals of 250 kcal or more, since a handful of nuts says little about a diet. The over-target check always uses today's totals, even when the journal is showing another day.

The notice fades in when a portion change brings it in. It does not animate when the screen opens, because the push already moves it. Each time it shows, it sends `meal_fit_warning_shown` to analytics with the reasons, so the thresholds can be tuned against how often each one fires.
