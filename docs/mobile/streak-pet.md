# The streak pet

The voọc is the brand mark brought to life. Its head is the logo, and its eight faces come from the voọc face sheet. It shows the streak as a mood, and it grows as the best streak grows.

## Art

`src/features/streak/components/vooc-art.ts` holds the drawing as path data in a 512 × 512 box. It is split into layers so that each part can move on its own:

| Layer | What it holds | How it moves |
| --- | --- | --- |
| Head | Outline, ruff, cap and mask. Every mood shares these. | Breathes with the whole pet |
| Eyes | Open eyes only. Smiling, starry and squeezed eyes stay in the face layer. | Blinks every 5 s |
| Face | Nose, brows, mouth, cheeks and the stage gear | Breathes with the whole pet |
| Effects | Stars, dots, steam and tears around the head | Depends on the mood, see below |

Colours stay in the brand palette: the accent, the soft accent, the cap tan, the ruff cream and the mouth pink. The ruff flushes to the soft accent when the pet is annoyed, and a step deeper when it is fuming. Tears are the one exception and stay blue, since blue reads as tears everywhere. The sheet's orange volcano is replaced by steam in the soft accent. A test fails if any shape uses a colour outside this set.

### Stages

The pet grows with the best streak, and stays grown after a missed day:

| Best streak | Stage | Wears |
| --- | --- | --- |
| 0–6 | Baby | Nothing |
| 7 | Young | A sports headband |
| 30 | Grown | Headband and a medal |
| 100 | Legend | Headband, medal and a crown |

### Sizes

Below 64 pt, as in the home-screen chip, the pet is cropped to its head. The effects and the medal are left out, since they would be specks at that size.

## Motion

Motion follows the animate-expo skill from github.com/emilkowalski/skills.

- **Only where the pet is the subject.** The streak screen's pet is alive. The home chip is seen many times a day, so it stays still, and so does the widget.
- **On the UI thread.** Breathing, blinking and the effects are Reanimated CSS keyframes, so React never re-renders for them.
- **Breathing:** scale 1 → 1.025 over 1.8 s, alternating with ease-in-out and rising from the bottom of the head.
- **Effects:** stars twinkle, waiting dots pulse, angry marks throb, steam puffs, and tears run.
- **Tap:** the press squashes the pet with the shared 0.97 press scale. Letting go makes it hop: up 9% of its size in 150 ms with a strong ease-out, then a spring back (450 ms, damping ratio 0.5). A light impact haptic fires at the same moment.
- **Reduce Motion:** the pet is a still picture and is not a button, since a hop with no movement would leave the haptic as the only feedback.

## Widget pictures

The widget itself is described in [streak-widget.md](streak-widget.md).


The widget can't draw SVG, so `assets/images/pet-png/<mood>-<stage>.png` holds 32 still pictures: 192 px, transparent, 355 KB in all. `petSvg(mood, stage)` builds each one as an SVG document from the same art. To redraw them after an art change, render `petSvg` for every mood and stage at 192 × 192 on a transparent background, for example in headless Chrome, and save each tile under its name.
