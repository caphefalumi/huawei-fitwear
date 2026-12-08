/**
 * Whether a meal about to be logged suits the user's goal, as plain rules the user can check:
 * fast food and sweets by name, then calorie density, fat share, the day's calorie target and
 * protein per meal. Nothing here blocks logging; it only explains what the numbers say.
 */
import type { MealEstimate, MealItem, MealType } from "../hooks/meals-hooks"
import { normalizeSearch } from "./meal-journal"

export type FitnessGoal = "weight_loss" | "maintenance" | "muscle_gain"

export type FitReason =
  | { kind: "junk"; foods: string[] }
  | { kind: "dense"; kcalPer100g: number }
  | { kind: "fatty"; fatShare: number }
  | { kind: "over_target"; overKcal: number }
  | { kind: "low_protein"; proteinG: number }

export type MealFit = { title: string; reasons: FitReason[]; tip: string } | null

/**
 * Fast food, fried snacks, sweets and sugary drinks, as accent-free lowercase words. Matched as
 * whole words, so "cake" does not match "pancake" and "kem" does not match "kem chong nang".
 */
const JUNK_WORDS = [
  // English
  "burger",
  "hamburger",
  "cheeseburger",
  "pizza",
  "hot dog",
  "fried chicken",
  "chicken nuggets",
  "nuggets",
  "french fries",
  "fries",
  "chips",
  "crisps",
  "donut",
  "doughnut",
  "cake",
  "cupcake",
  "cookie",
  "cookies",
  "candy",
  "chocolate bar",
  "ice cream",
  "milkshake",
  "soda",
  "cola",
  "coke",
  "pepsi",
  "energy drink",
  "instant noodles",
  "sausage",
  "bacon",
  "bubble tea",
  "milk tea",
  // Vietnamese
  "ga ran",
  "ga chien",
  "canh ga chien",
  "khoai tay chien",
  "bim bim",
  "keo",
  "kem",
  "banh kem",
  "banh ngot",
  "banh donut",
  "tra sua",
  "nuoc ngot",
  "nuoc tang luc",
  "mi goi",
  "mi tom",
  "xuc xich",
  "lap xuong",
  "cha gio",
  "nem ran",
]
const JUNK = new RegExp(`(?:^| )(?:${JUNK_WORDS.join("|")})(?: |$)`)

/** Above this, a plate is calorie dense (Noom's orange band starts at 2.4 kcal/g). */
export const DENSE_KCAL_PER_G = 2.4
/**
 * Fat above this share of a meal's calories is high. Guidelines cap the day at 35%, and one meal
 * may run over that, so only a clear excess counts.
 */
export const FATTY_SHARE = 0.45
/** A day this far over the calorie target counts as over, not as noise in the estimate. */
export const OVER_TARGET = 1.1
/** Protein per main meal that supports muscle gain (ISSN: 20-40 g per meal). */
export const MEAL_PROTEIN_G = 20
/** Below this, a meal is too small for density, fat share or protein to mean much. */
const MIN_MEAL_KCAL = 250

export function junkFoods(items: Pick<MealItem, "name">[]) {
  return items
    .filter((item) => JUNK.test(normalizeSearch(item.name).replace(/[^a-z0-9]+/g, " ")))
    .map((item) => item.name)
}

/**
 * The solid food on the plate: grams and their calories, from details like "350g · 1 bowl" read
 * the way `splitDetail` reads them. Drinks, measured in ml, are left out of both.
 */
function solidFood(items: Pick<MealItem, "detail" | "kcal">[]) {
  let grams = 0
  let kcal = 0
  for (const item of items) {
    const match = /(\d+(?:\.\d+)?)\s*(g|ml)\b/i.exec(item.detail)
    if (!match || match[2].toLowerCase() !== "g") continue
    grams += Number(match[1])
    kcal += item.kcal
  }
  return { grams, kcal }
}

export function mealFit({
  items,
  totals,
  mealType,
  goal,
  calorieTargetKcal,
  consumedKcal,
}: {
  items: Pick<MealItem, "name" | "detail" | "kcal">[]
  totals: MealEstimate
  mealType: MealType
  goal: FitnessGoal | null
  /** Today's calorie target, or null when the profile is incomplete. */
  calorieTargetKcal: number | null
  /** Calories already logged today, not counting this meal. */
  consumedKcal: number
}): MealFit {
  if (!items.length) return null
  const reasons: FitReason[] = []

  const junk = junkFoods(items)
  if (junk.length) reasons.push({ kind: "junk", foods: junk })

  const sizable = totals.kcal >= MIN_MEAL_KCAL
  const solid = solidFood(items)
  if (goal === "weight_loss" && sizable && solid.grams >= 100) {
    const density = solid.kcal / solid.grams
    if (density > DENSE_KCAL_PER_G)
      reasons.push({ kind: "dense", kcalPer100g: Math.round(density * 100) })
  }

  if (goal !== "muscle_gain" && sizable && totals.kcal > 0) {
    const fatShare = (totals.fat * 9) / totals.kcal
    if (fatShare > FATTY_SHARE)
      reasons.push({ kind: "fatty", fatShare: Math.round(fatShare * 100) })
  }

  if (goal !== "muscle_gain" && calorieTargetKcal) {
    const day = consumedKcal + totals.kcal
    if (day > calorieTargetKcal * OVER_TARGET)
      reasons.push({ kind: "over_target", overKcal: Math.round(day - calorieTargetKcal) })
  }

  if (
    goal === "muscle_gain" &&
    mealType !== "snack" &&
    sizable &&
    totals.protein < MEAL_PROTEIN_G
  ) {
    reasons.push({ kind: "low_protein", proteinG: Math.round(totals.protein) })
  }

  if (!reasons.length) return null
  return {
    title: junk.length ? "This looks like fast food or sweets" : titleFor(goal),
    reasons,
    tip: tipFor(goal, reasons),
  }
}

function titleFor(goal: FitnessGoal | null) {
  if (goal === "weight_loss") return "Not a great fit for losing weight"
  if (goal === "muscle_gain") return "Not a great fit for building muscle"
  return "Heavier than your plan"
}

function tipFor(goal: FitnessGoal | null, reasons: FitReason[]) {
  if (reasons.some((reason) => reason.kind === "low_protein"))
    return "Add a protein source such as eggs, chicken, fish or tofu."
  if (goal === "weight_loss")
    return "Try a smaller portion, or fill half the plate with vegetables."
  return "Fine now and then. Balance the rest of today with lighter, whole foods."
}

export function reasonText(reason: FitReason): string {
  switch (reason.kind) {
    case "junk":
      return `${listFoods(reason.foods)} ${reason.foods.length === 1 ? "is" : "are"} usually high in fat, sugar or salt.`
    case "dense":
      return `Calorie dense: about ${reason.kcalPer100g} kcal per 100 g.`
    case "fatty":
      return `High in fat: ${reason.fatShare}% of its calories.`
    case "over_target":
      return `Takes today ${reason.overKcal} kcal over your calorie target.`
    case "low_protein":
      return `Only ${reason.proteinG} g of protein. Aim for ${MEAL_PROTEIN_G} g or more per meal.`
  }
}

function listFoods(foods: string[]) {
  if (foods.length === 1) return foods[0]
  return `${foods.slice(0, -1).join(", ")} and ${foods[foods.length - 1]}`
}
