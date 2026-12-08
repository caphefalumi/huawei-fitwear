# Several photos of one meal

One photo hides things: what's behind the bowl, how deep the rice is, the sauce under the meat. After taking a meal photo, the user can add up to two more angles of the same meal before analyzing it.

## Capture

- **Add angle** sits next to Retake on the photo review. It opens the camera again (or the library) and keeps the first photo. The hint reads "Frame the same meal from another side". **Cancel** returns to the review without adding anything.
- The extra photos show as thumbnails on the preview. Tapping one removes it. After three photos the link disappears.
- Each photo starts uploading as soon as it's chosen, and Analyze reuses those uploads. A failed upload is tried again when Analyze runs.
- **Retake** clears every photo. Barcode scanning only runs on the first photo.
- Only the first photo is kept with the meal. The angles help the estimate and are not saved; their drafts expire with the other drafts.

## Analysis

`POST /meals/analyze` takes `morePhotoIds`, with at most two. Each one is looked up under the user's own drafts, so another user's photo answers 404.

- **Detector:** it reads one image, so a meal with several angles goes to Gemma. Developer mode still shows the detector's answer for the first photo.
- **Gemma:** it gets every photo in one request, with "These N photos show the same meal from different angles. List each food once, and use every photo to judge what is there and how much."

`meal_analysis_completed` now carries `photo_count`, to see whether more angles lead to fewer corrections.
