import { ButtonKind, Palette, SymbolBadge, Type, WatchButton } from '../common/Ui';
import { ConfirmView } from '../workout/WorkoutViews';

/** First-run notice, and later the page where saved data can be cleared. */
@ComponentV2
export struct PrivacyView {
  @Param firstRun: boolean = false;
  @Event onAgree: () => void = () => {};
  @Event onClear: () => void = () => {};
  @Local confirming: boolean = false;

  build() {
    Column() {
      if (this.confirming) {
        // A screen of its own, like "End workout?", that says what goes before anything does.
        ConfirmView({
          title: 'Clear data?',
          // Two lines at most: with a third, the second button runs into the round edge.
          message: 'Deletes workouts, food and pairing',
          keepLabel: 'Cancel',
          endLabel: 'Clear',
          endDestructive: true,
          onKeep: () => {
            this.confirming = false;
          },
          onEnd: () => {
            this.confirming = false;
            this.onClear();
          },
        });
      } else {
        Column({ space: 8 }) {
          SymbolBadge({ icon: $r('sys.symbol.lock_fill'), diameter: 44 })
          Text(this.firstRun ? 'Your data' : 'Privacy')
            .fontSize(Type.TITLE)
            .fontWeight(FontWeight.Bold)
            .fontColor(Palette.TEXT)
          Text('Kept on this watch and shared only with your paired phone.')
            .width('72%')
            .fontSize(Type.CAPTION)
            .fontColor(Palette.MUTED)
            .textAlign(TextAlign.Center)
          if (this.firstRun) {
            WatchButton({ label: 'Agree', kind: ButtonKind.PRIMARY, onTap: () => this.onAgree() });
          } else {
            WatchButton({
              label: 'Clear data',
              kind: ButtonKind.DESTRUCTIVE,
              icon: $r('sys.symbol.trash'),
              onTap: () => {
                this.confirming = true;
              },
            });
          }
        }
        .width('100%')
        .height('100%')
        .justifyContent(FlexAlign.Center);
      }
    }
    .width('100%')
    .height('100%')
    .onVisibleAreaChange([0.0], (visible: boolean) => {
      if (!visible) {
        this.confirming = false;
      }
    });
  }
}
