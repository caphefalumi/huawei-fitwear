import { create } from "zustand"

type JournalDayState = {
  selectedDate: string | null
  selectDate: (dateKey: string | null) => void
}

export const useJournalDay = create<JournalDayState>((set) => ({
  selectedDate: null,
  selectDate: (selectedDate) => set({ selectedDate }),
}))
