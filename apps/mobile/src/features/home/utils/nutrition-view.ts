import type { NutritionSummary, ProfileField } from "@/features/meals"

const PROFILE_FIELD_LABELS: Record<ProfileField, string> = {
  gender: "Sex / gender",
  birthDate: "Birthdate",
  heightCm: "Height",
  currentWeightKg: "Weight",
  activityLevel: "Daily activity",
  fitnessGoal: "Goal / target",
}

export const profileFieldLabels = (fields: ProfileField[]) =>
  fields.map((field) => PROFILE_FIELD_LABELS[field] ?? field)

export type MacroRow = {
  label: "Protein" | "Carbs" | "Fat"
  value: number
  target: number
}

export type NutritionView =
  | { status: "loading" }
  | {
      status: "incomplete"
      consumedKcal: number
      consumed: { protein: number; carbs: number; fat: number }
      missing: string[]
    }
  | {
      status: "ready"
      consumedKcal: number
      targetKcal: number
      kcalLeft: number
      kcalOver: number
      progress: number
      targetReached: boolean
      macros: MacroRow[]
    }

export function nutritionView(summary: NutritionSummary | null | undefined): NutritionView {
  if (!summary) return { status: "loading" }
  const consumedKcal = Math.round(summary.consumed.caloriesKcal)
  const { targets } = summary
  // `profileComplete === false` (not `!profileComplete`) so a backend that has not been
  // deployed yet, whose summary has no such flag, does not read as an incomplete profile.
  if (summary.profileComplete === false || !targets) {
    return {
      status: "incomplete",
      consumedKcal,
      consumed: {
        protein: Math.round(summary.consumed.proteinG),
        carbs: Math.round(summary.consumed.carbsG),
        fat: Math.round(summary.consumed.fatG),
      },
      missing: profileFieldLabels(summary.missingFields ?? []),
    }
  }
  return {
    status: "ready",
    consumedKcal,
    targetKcal: targets.calorieTargetKcal,
    kcalLeft: Math.max(0, targets.calorieTargetKcal - consumedKcal),
    kcalOver: Math.max(0, consumedKcal - targets.calorieTargetKcal),
    progress: Math.min(1, consumedKcal / targets.calorieTargetKcal),
    targetReached: summary.targetReached === true,
    macros: [
      {
        label: "Protein",
        value: Math.round(summary.consumed.proteinG),
        target: Math.round(targets.proteinTargetG),
      },
      {
        label: "Carbs",
        value: Math.round(summary.consumed.carbsG),
        target: Math.round(targets.carbsTargetG),
      },
      {
        label: "Fat",
        value: Math.round(summary.consumed.fatG),
        target: Math.round(targets.fatTargetG),
      },
    ],
  }
}
