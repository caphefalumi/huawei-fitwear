// Jest resolves platform files first, so load the fallback file by its explicit name.
const { scanMealPhoto } =
  require("../screens/scan-meal-photo.ts") as typeof import("../screens/scan-meal-photo")

test("without the VisionCamera decoder, photo barcode scanning is unavailable", () => {
  expect(scanMealPhoto).toBeUndefined()
})
