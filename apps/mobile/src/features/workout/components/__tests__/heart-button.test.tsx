import { fireEvent, render } from "@testing-library/react-native"

import { HeartButton } from "../heart-button"

test("the heart is a like toggle that reports its state", async () => {
  const onPress = jest.fn()
  const screen = await render(<HeartButton liked={false} onPress={onPress} />)
  const button = screen.getByRole("button", { name: "Like" })
  expect(button).not.toBeSelected()

  await fireEvent.press(button)
  expect(onPress).toHaveBeenCalledTimes(1)

  await screen.rerender(<HeartButton liked onPress={onPress} />)
  expect(screen.getByRole("button", { name: "Remove like" })).toBeSelected()
})
