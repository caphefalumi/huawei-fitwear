import { create } from "zustand"

type DemoClockState = {
  offsetDays: number
  setOffsetDays: (offsetDays: number) => void
}

export const useDemoClock = create<DemoClockState>((set) => ({
  offsetDays: 0,
  setOffsetDays: (offsetDays) => set({ offsetDays }),
}))

const shifted = (offsetDays: number) => {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  return date
}

export const planNow = () => shifted(useDemoClock.getState().offsetDays)

export function usePlanNow() {
  return shifted(useDemoClock((state) => state.offsetDays))
}
