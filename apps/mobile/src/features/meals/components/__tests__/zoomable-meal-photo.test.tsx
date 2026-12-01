import { fireEvent, render } from "@testing-library/react-native"

import { ZoomableMealPhoto } from "@/features/meals/components/zoomable-meal-photo"

afterEach(() => jest.clearAllMocks())

test("the full-screen photo is labelled and loads from its uri", async () => {
  const screen = await render(<ZoomableMealPhoto uri="file://lunch.webp" onError={jest.fn()} />)
  const photo = screen.getByLabelText("Full-screen meal photo")
  expect(JSON.stringify(photo.props.source)).toContain("file://lunch.webp")
})

test("a failed load is reported to the parent", async () => {
  const onError = jest.fn()
  const screen = await render(<ZoomableMealPhoto uri="file://gone.webp" onError={onError} />)
  await fireEvent(screen.getByLabelText("Full-screen meal photo"), "error", {
    nativeEvent: { error: "decode failed" },
  })
  expect(onError).toHaveBeenCalledTimes(1)
})

test("laying out the viewport and loading the image keep the photo mounted", async () => {
  const screen = await render(<ZoomableMealPhoto uri="file://lunch.webp" onError={jest.fn()} />)
  const photo = screen.getByLabelText("Full-screen meal photo")

  await fireEvent(photo.parent!.parent!, "layout", {
    nativeEvent: { layout: { width: 320, height: 480 } },
  })
  await fireEvent(photo, "load", { nativeEvent: { source: { width: 640, height: 480 } } })

  expect(screen.getByLabelText("Full-screen meal photo")).toBeTruthy()
})
