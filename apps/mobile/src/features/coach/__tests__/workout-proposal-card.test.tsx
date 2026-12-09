import { fireEvent, render, waitFor } from "@testing-library/react-native"

import { ApiError } from "@/lib/api/client"

import { dismissProposal, saveProposal, type WorkoutProposal } from "../api/coach-api"
import { ProposalCard } from "../components/proposal-card"

jest.mock("../api/coach-api", () => ({ saveProposal: jest.fn(), dismissProposal: jest.fn() }))
jest.mock("@/features/meals", () => ({
  localDate: () => "2026-12-08",
  mealTypeLabel: (type: string) => type,
  mealsQueryKeys: { all: () => [] },
  MealPhoto: () => null,
}))
jest.mock("@/features/auth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }))
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }))
const mockApply = jest.fn()
let mockReplaces: string | null = "Full Body A"
jest.mock("@/features/workout", () => ({
  useCoachWorkout: () => ({ replaces: mockReplaces, isToday: true, apply: mockApply }),
}))

const proposal: WorkoutProposal = {
  id: "prop-1234abcd",
  kind: "use_workout",
  status: "pending",
  title: "Push day",
  minutes: 35,
  sets: 7,
  exercises: [
    {
      id: "bench-press",
      name: "Bench press",
      muscleGroup: "Chest",
      sets: 4,
      reps: 8,
      unit: "reps",
      restSeconds: 120,
    },
    {
      id: "plank",
      name: "Plank",
      muscleGroup: "Core",
      sets: 3,
      reps: 45,
      unit: "seconds",
      restSeconds: 60,
    },
  ],
}

describe("workout suggestion card", () => {
  beforeEach(() => {
    jest.resetAllMocks()
    mockReplaces = "Full Body A"
  })

  it("shows every exercise and what it replaces, and changes nothing until confirmed", async () => {
    const screen = await render(<ProposalCard proposal={proposal} onChange={jest.fn()} />)
    expect(screen.getByText("Push day")).toBeTruthy()
    expect(screen.getByText("Bench press · 4 × 8 · 2 min rest")).toBeTruthy()
    expect(screen.getByText("Plank · 3 × 45s · 60s rest")).toBeTruthy()
    expect(screen.getByText(/Replaces today's Full Body A routine/)).toBeTruthy()
    expect(mockApply).not.toHaveBeenCalled()
    expect(saveProposal).not.toHaveBeenCalled()
  })

  it("keeps the workout on the phone and then tells the server", async () => {
    jest
      .mocked(saveProposal)
      .mockResolvedValue({ id: proposal.id, status: "saved", workout: proposal })
    const onChange = jest.fn()
    const screen = await render(<ProposalCard proposal={proposal} onChange={onChange} />)
    await fireEvent.press(screen.getByLabelText("Use Push day as today's workout"))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("saved"))
    expect(mockApply).toHaveBeenCalledWith({ title: "Push day", exercises: proposal.exercises })
    expect(saveProposal).toHaveBeenCalledWith(proposal.id)
  })

  it("doesn't tell the server when the workout doesn't fit the phone", async () => {
    mockApply.mockImplementation(() => {
      throw new Error("This app doesn't have enough of these exercises yet.")
    })
    const onChange = jest.fn()
    const screen = await render(<ProposalCard proposal={proposal} onChange={onChange} />)
    await fireEvent.press(screen.getByLabelText("Use Push day as today's workout"))
    await waitFor(() => expect(screen.getByText(/doesn't fit this version/)).toBeTruthy())
    expect(saveProposal).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("shows an expired suggestion's error and lets the user dismiss it", async () => {
    jest
      .mocked(saveProposal)
      .mockRejectedValue(new ApiError("This suggestion is out of date.", 410, "proposal_expired"))
    jest.mocked(dismissProposal).mockResolvedValue({ id: proposal.id, status: "dismissed" })
    const onChange = jest.fn()
    const screen = await render(<ProposalCard proposal={proposal} onChange={onChange} />)
    await fireEvent.press(screen.getByLabelText("Use Push day as today's workout"))
    await waitFor(() => expect(screen.getByText(/out of date/)).toBeTruthy())
    expect(onChange).not.toHaveBeenCalled()
    await fireEvent.press(screen.getByLabelText("Don't use Push day"))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("dismissed"))
  })

  it("can't be used when the plan has nothing to replace", async () => {
    mockReplaces = null
    const screen = await render(<ProposalCard proposal={proposal} onChange={jest.fn()} />)
    expect(screen.getByText(/no session to replace/)).toBeTruthy()
    await fireEvent.press(screen.getByLabelText("Use Push day as today's workout"))
    expect(saveProposal).not.toHaveBeenCalled()
  })
})
