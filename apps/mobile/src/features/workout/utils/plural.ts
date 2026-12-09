/** `rep` for exactly one, `reps` otherwise, so 0 and 12 read as "0 reps" and "12 reps". */
export const repsWord = (count: number) => (count === 1 ? "rep" : "reps")

export const repsLabel = (count: number) => `${count} ${repsWord(count)}`
