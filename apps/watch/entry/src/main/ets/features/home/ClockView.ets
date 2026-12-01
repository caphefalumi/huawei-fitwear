import { MIN_TARGET, Palette, TABULAR, Type } from '../common/Ui';
import { FoodDay } from '../quicklog/FoodDay';

/** The phone chip while it offers to connect: a full button to tap. */
const CONNECT_HEIGHT: number = 38;
/** The phone chip once it only reports the link. */
const STATUS_HEIGHT: number = 28;

const WEEKDAYS: string[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS: string[] = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatTime(now: number): string {
  const date = new Date(now);
  const minutes = date.getMinutes();
  return `${date.getHours()}:${minutes < 10 ? '0' : ''}${minutes}`;
}

function formatDate(now: number): string {
  const date = new Date(now);
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/**
 * One macro's progress. A component rather than a @Builder: plain values passed to a builder are
 * read once, so the bar stayed at the first figures it was drawn with.
 */
@ComponentV2
struct MacroBar {
  @Require @Param label: string;
  @Require @Param eaten: number;
  @Require @Param target: number;

  build() {
    Row({ space: 6 }) {
      Text(this.label)
        .width(30)
        .fontSize(Type.CAPTION)
        .fontColor(Palette.MUTED)
      Progress({
        value: Math.min(this.eaten, this.target),
        total: Math.max(this.target, 1),
        type: ProgressType.Linear,
      })
        .width(54)
        .color(Palette.ACCENT)
        .backgroundColor(Palette.TRACK)
        .style({ strokeWidth: 5, strokeRadius: 3 })
    }
    .accessibilityGroup(true)
    .accessibilityText(`${this.label} ${this.eaten} of ${this.target} grams`);
  }
}

/** A line of muted text. A component for the same reason as MacroBar: its text changes. */
@ComponentV2
struct Note {
  @Require @Param message: string;

  build() {
    Text(this.message)
      .width('70%')
      .margin({ top: 4 })
      .fontSize(Type.CAPTION)
      .fontColor(Palette.MUTED)
      .textAlign(TextAlign.Center);
  }
}

/** W1a: time first, then the phone link, kcal left and macro bars. */
@ComponentV2
export struct ClockView {
  @Require @Param now: number;
  @Require @Param day: FoodDay;
  @Param connected: boolean = false;
  @Param phoneLabel: string = '';
  /** Looking for a phone: a spinner replaces the status dot. */
  @Param searching: boolean = false;
  @Event onConnect: () => void = () => {};
  @Event onOpenDemos: () => void = () => {};

  /**
   * Never synced and not looking: connecting is the only thing to do here, so the chip reads as a
   * button. Once the day's food is shown it stays a capsule, leaving that room to the figures.
   */
  private offersConnect(): boolean {
    return !this.connected && !this.searching && !this.day.hasData;
  }

  private chipHeight(): number {
    return this.offersConnect() ? CONNECT_HEIGHT : STATUS_HEIGHT;
  }

  /**
   * The phone link. Before the first sync it is a button; otherwise it is a status capsule. Its width follows the screen, and a long phone
   * name is cut short rather than pushing the capsule into the round edge.
   */
  @Builder
  phoneChip() {
    Row({ space: 6 }) {
      if (this.searching) {
        LoadingProgress()
          .width(14)
          .height(14)
          .color(Palette.MUTED);
      } else {
        SymbolGlyph($r('sys.symbol.bluetooth'))
          .fontSize(this.offersConnect() ? 16 : 13)
          .fontColor([this.offersConnect() || this.connected ? Palette.ACCENT : Palette.MUTED]);
      }
      Text(this.phoneLabel)
        .flexShrink(1)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontSize(this.offersConnect() ? Type.BODY : Type.CAPTION)
        .fontWeight(FontWeight.Medium)
        .fontColor(this.searching ? Palette.MUTED : Palette.TEXT)
    }
    .height(this.chipHeight())
    .constraintSize({ maxWidth: '64%' })
    .padding({ left: 12, right: 14 })
    .borderRadius(this.chipHeight() / 2)
    .backgroundColor(Palette.SURFACE)
    .responseRegion({
      x: 0,
      y: (this.chipHeight() - MIN_TARGET) / 2,
      width: '100%',
      height: MIN_TARGET,
    })
    .accessibilityGroup(true)
    .accessibilityText(`Phone, ${this.phoneLabel}`)
    .onClick(() => this.onConnect());
  }

  build() {
    Column({ space: 6 }) {
      Column() {
        Text(formatDate(this.now))
          .fontSize(Type.CAPTION)
          .fontWeight(FontWeight.Medium)
          .fontColor(Palette.ACCENT)
        Text(formatTime(this.now))
          .fontSize(Type.HERO)
          .fontWeight(FontWeight.Bold)
          .fontFeature(TABULAR)
          .fontColor(Palette.TEXT)
          .lineHeight(Type.HERO + 4)
      }// Hidden developer entry to the IMU sensor page.
      .gesture(LongPressGesture({ duration: 800 }).onAction(() => this.onOpenDemos()))
      this.phoneChip()
      if (!this.day.hasData) {
        Note({ message: "Open the phone app to see today's food" });
      } else if (this.day.kcalTarget === 0) {
        Note({ message: `${this.day.kcalEaten} kcal eaten\nSet your goals on the phone` });
      } else {
        this.targets();
      }
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center);
  }

  /** Calories left, macro progress and the protein still to eat. */
  @Builder
  targets() {
    Column({ space: 4 }) {
      Row({ space: 10 }) {
        Stack() {
          Progress({
            value: Math.min(this.day.kcalEaten, this.day.kcalTarget),
            total: this.day.kcalTarget,
            type: ProgressType.Ring,
          })
            .width(70)
            .height(70)
            .color(Palette.ACCENT)
            .backgroundColor(Palette.TRACK)
            .style({ strokeWidth: 7 })
          Column() {
            Text(`${Math.abs(this.day.kcalTarget - this.day.kcalEaten)}`)
              .fontSize(Type.HEADLINE)
              .fontWeight(FontWeight.Bold)
              .fontFeature(TABULAR)
              .fontColor(Palette.TEXT)
            Text(this.day.kcalEaten > this.day.kcalTarget ? 'kcal over' : 'kcal left')
              .fontSize(11)
              .fontColor(Palette.MUTED)
          }
        }.accessibilityGroup(true)
        Column({ space: 7 }) {
          MacroBar({ label: 'Pro', eaten: this.day.eaten.protein, target: this.day.target.protein })
          MacroBar({ label: 'Carb', eaten: this.day.eaten.carbs, target: this.day.target.carbs })
          MacroBar({ label: 'Fat', eaten: this.day.eaten.fat, target: this.day.target.fat })
        }
      }
      Text(`${Math.max(0, this.day.target.protein - this.day.eaten.protein)} g protein left`)
        .fontSize(Type.CAPTION)
        .fontFeature(TABULAR)
        .fontColor(Palette.MUTED)
    }
    .margin({ top: 4 });
  }
}
