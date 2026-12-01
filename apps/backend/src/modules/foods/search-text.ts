/** Lowercase without Vietnamese accents, so "pho" finds "Phở". */
export function normalizeFoodSearch(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d")
}
