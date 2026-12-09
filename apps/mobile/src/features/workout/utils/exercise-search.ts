import MiniSearch from "minisearch"

import { CATALOG, type CatalogExercise } from "./catalog"

const index = new MiniSearch<CatalogExercise>({
  idField: "key",
  fields: ["name", "group", "equipment"],
  storeFields: ["key"],
  processTerm: (term) => term.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(),
})
index.addAll(CATALOG)

/**
 * Exercises matching a typed query, best match first. Tolerates typos
 * ("benhc"), partial words ("inc dumb") and accents. An empty query returns
 * the whole catalogue in its original order.
 */
export function searchExercises(query: string): CatalogExercise[] {
  const text = query.trim()
  if (!text) return CATALOG
  const byKey = new Map(CATALOG.map((exercise) => [exercise.key, exercise]))
  return index
    .search(text, {
      prefix: true,
      fuzzy: (term) => (term.length > 3 ? 0.4 : false),
      boost: { name: 3 },
      combineWith: "AND",
    })
    .flatMap((hit) => byKey.get(String(hit.id)) ?? [])
}
