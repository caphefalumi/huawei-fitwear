import { HAPTIC_SIGNAL_MS, HAPTIC_TICK_MS, vibrate } from '../common/Haptics';
import {
  ButtonKind,
  IconButton,
  LinkButton,
  Palette,
  RoundAction,
  SymbolBadge,
  TABULAR,
  Type,
  WatchButton,
} from '../common/Ui';
import { WorkoutSession, WorkoutStatus } from './WorkoutSession';

/** Changes the rep count with haptics; shared by the buttons and the crown. */
export function adjustReps(session: WorkoutSession, delta: number): void {
  const reachedTarget = session.changeReps(delta, Date.now());
  vibrate(reachedTarget ? HAPTIC_SIGNAL_MS : HAPTIC_TICK_MS);
}

/** Drawn size of the rep steppers; their touch area stays MIN_TARGET. */
const STEPPER_DIAMETER: number = 44;

/** More sets than this read better as "Set 3 of 10" alone. */
const MAX_SET_DOTS: number = 8;

function range(count: number): number[] {
  const items: number[] = [];
  for (let i = 0; i < count; i++) {
    items.push(i);
  }
  return items;
}

/** W1c: which exercise, which set, which rep. */
@ComponentV2
export struct SetView {
  @Require @Param session: WorkoutSession;
  /** The watch is counting these reps from the wrist. */
  @Param autoCounting: boolean = false;
  @Event onViewForm: () => void = () => {};
  /** Records the set; the screen that owns the rep counter adds its last rep first. */
  @Event onDoneSet: () => void = () => {};

  private isTimed(): boolean {
    return this.session.exercise.unit === 'seconds';
  }

  /** The count was set by hand and the wrist counted something else, so both are shown. */
  private showsCounted(): boolean {
    return this.session.manual && this.autoCounting && this.session.counted !== this.session.reps;
  }

  private caption(): string {
    const target = `of ${this.session.exercise.reps}${this.isTimed() ? ' s' : ' reps'}`;
    if (this.showsCounted()) {
      return `${target} · auto ${this.session.counted}`;
    }
    return this.autoCounting ? `${target} · auto` : target;
  }

  private spokenCount(): string {
    const unit = this.isTimed() ? 'seconds' : 'reps';
    const count = `${this.session.reps} of ${this.session.exercise.reps} ${unit}`;
    if (this.showsCounted()) {
      return `${count}, set by hand. Your wrist counted ${this.session.counted}`;
    }
    return this.autoCounting ? `${count}, counted from your wrist` : count;
  }

  /** Finished sets filled, the current one outlined in accent. */
  @Builder
  setDots() {
    Row({ space: 4 }) {
      ForEach(
        range(this.session.exercise.sets),
        (index: number) => {
          Circle({ width: 7, height: 7 })
            .fill(index < this.session.setIndex ? Palette.ACCENT : Palette.BACKGROUND)
            .stroke(index <= this.session.setIndex ? Palette.ACCENT : Palette.TRACK)
            .strokeWidth(1.5);
        },
        (index: number) => `${index}`,
      )
    }.accessibilityLevel('no');
  }

  /**
   * Laid out from the top of the round screen down, in fractions of its size: the header starts
   * where the edge is wide enough for it, the steppers stop short of the page dots on the right,
   * and Done set ends while the screen is still wider than the pill. A long name scrolls on one
   * line, as on the Hevy and Strong watch apps, since a second line would push Form off the edge.
   */
  build() {
    Column() {
      Column({ space: 2 }) {
        Text(this.session.exercise.name)
          .width('60%')
          .fontSize(Type.HEADLINE)
          .fontWeight(FontWeight.Bold)
          .fontColor(Palette.TEXT)
          .textAlign(TextAlign.Center)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.MARQUEE })
          .marqueeOptions({ start: true, fromStart: true, step: 4, loop: -1, delay: 1500 })
        Row({ space: 6 }) {
          Text(`Set ${this.session.setIndex + 1} of ${this.session.exercise.sets}`)
            .fontSize(Type.CAPTION)
            .fontWeight(FontWeight.Medium)
            .fontFeature(TABULAR)
            .fontColor(Palette.ACCENT)
          if (this.session.exercise.sets <= MAX_SET_DOTS) {
            this.setDots();
          }
        }
      }
      .accessibilityGroup(true)
      .accessibilityText(
        `${this.session.exercise.name}, set ${this.session.setIndex + 1} of ${this.session.exercise.sets}`,
      )
      // The caption sits under the whole row, so a long one never pushes the steppers out.
      Row() {
        IconButton({
          icon: $r('sys.symbol.minus'),
          label: this.isTimed() ? 'Minus 5 seconds' : 'One less rep',
          diameter: STEPPER_DIAMETER,
          onTap: () => adjustReps(this.session, this.isTimed() ? -5 : -1),
        })
        Text(`${this.session.reps}`)
          .layoutWeight(1)
          .fontSize(Type.HERO)
          .fontWeight(FontWeight.Bold)
          .fontFeature(TABULAR)
          .fontColor(Palette.TEXT)
          .lineHeight(Type.HERO)
          .textAlign(TextAlign.Center)
          .maxLines(1)
          .accessibilityText(this.spokenCount())
        IconButton({
          icon: $r('sys.symbol.plus'),
          label: this.isTimed() ? 'Plus 5 seconds' : 'One more rep',
          diameter: STEPPER_DIAMETER,
          onTap: () => adjustReps(this.session, this.isTimed() ? 5 : 1),
        })
      }
      .width('76%')
      .margin({ top: 6 })
      Text(this.caption())
        .width('70%')
        .fontSize(Type.CAPTION)
        .fontFeature(TABULAR)
        .fontColor(Palette.MUTED)
        .textAlign(TextAlign.Center)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .accessibilityLevel('no')
      WatchButton({
        label: 'Done set',
        kind: ButtonKind.PRIMARY,
        icon: $r('sys.symbol.checkmark'),
        onTap: () => {
          vibrate(HAPTIC_SIGNAL_MS);
          this.onDoneSet();
        },
      }).margin({ top: 8 })
      LinkButton({ label: 'Form', icon: $r('sys.symbol.eye'), onTap: () => this.onViewForm() })
    }
    .width('100%')
    .height('100%')
    .padding({ top: '11%' });
  }
}

/**
 * Rest replaces the set screen under the finger that tapped "Done set", so its
 * buttons ignore taps this soon after appearing. A late or bounced touch must
 * not skip the rest the wearer just earned.
 */
const REST_TAP_GUARD_MS: number = 600;

/** Each rest button; two of them and their gap fit the ring's inner width at that height. */
const REST_BUTTON_WIDTH: number = 68;

/** W2: rest countdown on a ring that follows the round screen's edge. */
@ComponentV2
export struct RestView {
  @Require @Param session: WorkoutSession;
  private shownAt: number = 0;

  aboutToAppear(): void {
    this.shownAt = Date.now();
  }

  private settled(): boolean {
    return Date.now() - this.shownAt >= REST_TAP_GUARD_MS;
  }

  /** Rest follows the previous set, which may belong to the previous exercise. */
  private restTotal(): number {
    return Math.max(this.session.exercise.rest, Math.ceil(this.session.restLeftMs / 1000), 1);
  }

  private countdown(): string {
    const seconds = Math.ceil(this.session.restLeftMs / 1000);
    const rest = seconds % 60;
    return `${Math.floor(seconds / 60)}:${rest < 10 ? '0' : ''}${rest}`;
  }

  private next(): string {
    // Set 1 after a rest means the previous exercise has just finished.
    return this.session.setIndex === 0
      ? this.session.exercise.name
      : `Set ${this.session.setIndex + 1} of ${this.session.exercise.sets}`;
  }

  build() {
    Stack() {
      Progress({
        value: Math.min(this.session.restLeftMs / 1000, this.restTotal()),
        total: this.restTotal(),
        type: ProgressType.Ring,
      })
        .width('94%')
        .aspectRatio(1)
        .color(Palette.ACCENT)
        .backgroundColor(Palette.SURFACE)
        .style({ strokeWidth: 8 })
        .accessibilityLevel('no')
      Column({ space: 12 }) {
        Column({ space: 2 }) {
          Text('Rest')
            .fontSize(Type.CAPTION)
            .fontWeight(FontWeight.Medium)
            .fontColor(Palette.ACCENT)
          Text(this.countdown())
            .fontSize(Type.HERO)
            .fontWeight(FontWeight.Bold)
            .fontFeature(TABULAR)
            .fontColor(Palette.TEXT)
            .lineHeight(Type.HERO + 2)
          Text(`Next: ${this.next()}`)
            .width('62%')
            .fontSize(Type.CAPTION)
            .fontColor(Palette.MUTED)
            .textAlign(TextAlign.Center)
            .maxLines(2)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }.accessibilityGroup(true)
        // Two equal capsules inside the ring, with a gap a moving thumb will not bridge.
        Row({ space: 12 }) {
          WatchButton({
            label: 'Skip',
            buttonWidth: REST_BUTTON_WIDTH,
            onTap: () => {
              if (this.settled()) {
                this.session.skipRest(Date.now());
              }
            },
          })
          WatchButton({
            label: '+15 s',
            buttonWidth: REST_BUTTON_WIDTH,
            onTap: () => {
              if (this.settled()) {
                this.session.extendRest(Date.now());
              }
            },
          })
        }
      }
    }
    .width('100%')
    .height('100%')
    .alignContent(Alignment.Center);
  }
}

/** W1d: shown while the workout is paused. */
@ComponentV2
export struct ControlsView {
  @Require @Param session: WorkoutSession;
  @Event onContinue: () => void = () => {};
  @Event onSkipExercise: () => void = () => {};
  @Event onEnd: () => void = () => {};

  /**
   * Continue stays the one capsule, in the middle where the screen is widest. Skip and End sit
   * side by side as round buttons below it instead of stacking two more capsules into the
   * curved bottom edge.
   */
  build() {
    Column({ space: 12 }) {
      Column({ space: 2 }) {
        Text('Paused')
          .fontSize(Type.HEADLINE)
          .fontWeight(FontWeight.Bold)
          .fontColor(Palette.TEXT)
        Text(
          `${this.session.plan.name} · ${this.session.exercisesDone}/${this.session.plan.exercises.length}`,
        )
          .width('64%')
          .fontSize(Type.CAPTION)
          .fontFeature(TABULAR)
          .fontColor(Palette.MUTED)
          .textAlign(TextAlign.Center)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }.accessibilityGroup(true)
      WatchButton({
        label: 'Continue',
        kind: ButtonKind.PRIMARY,
        icon: $r('sys.symbol.play_fill'),
        onTap: () => this.onContinue(),
      })
      Row({ space: 28 }) {
        RoundAction({
          icon: $r('sys.symbol.forward_end_fill'),
          label: 'Skip',
          onTap: () => this.onSkipExercise(),
        })
        RoundAction({
          icon: $r('sys.symbol.xmark'),
          label: 'End',
          kind: ButtonKind.DESTRUCTIVE,
          onTap: () => this.onEnd(),
        })
      }
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center);
  }
}

/** Two-answer question: "End workout?", "Still training?", "Pair phone?". */
@ComponentV2
export struct ConfirmView {
  @Require @Param title: string;
  @Require @Param message: string;
  @Require @Param keepLabel: string;
  @Param endLabel: string = 'End';
  /** The second answer throws something away. */
  @Param endDestructive: boolean = false;
  @Param icon: Resource | undefined = undefined;
  @Event onKeep: () => void = () => {};
  @Event onEnd: () => void = () => {};

  build() {
    Column({ space: 8 }) {
      if (this.icon !== undefined) {
        SymbolBadge({ icon: this.icon, diameter: 40 });
      }
      Column({ space: 3 }) {
        Text(this.title)
          .fontSize(Type.TITLE)
          .fontWeight(FontWeight.Bold)
          .fontColor(Palette.TEXT)
          .textAlign(TextAlign.Center)
        Text(this.message)
          .width('72%')
          .fontSize(Type.CAPTION)
          .fontColor(Palette.MUTED)
          .textAlign(TextAlign.Center)
      }
      .accessibilityGroup(true)
      .margin({ bottom: 2 })
      WatchButton({
        label: this.keepLabel,
        kind: ButtonKind.PRIMARY,
        onTap: () => this.onKeep(),
      })
      WatchButton({
        label: this.endLabel,
        kind: this.endDestructive ? ButtonKind.DESTRUCTIVE : ButtonKind.SECONDARY,
        onTap: () => this.onEnd(),
      })
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center);
  }
}

/** W4: totals for the workout. */
@ComponentV2
export struct SummaryView {
  @Require @Param session: WorkoutSession;
  @Param connected: boolean = false;
  @Event onDone: () => void = () => {};
  @Event onContinue: () => void = () => {};

  private early(): boolean {
    return this.session.status === WorkoutStatus.ENDED_EARLY;
  }

  @Builder
  stat(value: number, label: string) {
    Column() {
      Text(`${value}`)
        .fontSize(Type.METRIC)
        .fontWeight(FontWeight.Bold)
        .fontFeature(TABULAR)
        .fontColor(Palette.TEXT)
      Text(label)
        .fontSize(Type.CAPTION)
        .fontColor(Palette.MUTED)
    }
    .constraintSize({ minWidth: 44 })
    .accessibilityGroup(true)
    .accessibilityText(`${value} ${label}`);
  }

  build() {
    Column({ space: 6 }) {
      Row({ space: 6 }) {
        if (this.early()) {
          SymbolGlyph($r('sys.symbol.stopwatch'))
            .fontSize(Type.HEADLINE)
            .fontColor([Palette.ACCENT]);
        } else {
          SymbolGlyph($r('sys.symbol.checkmark_circle_fill'))
            .fontSize(Type.HEADLINE)
            .fontColor([Palette.ACCENT]);
        }
        Text(
          this.early()
            ? `Ended · ${this.session.exercisesDone}/${this.session.plan.exercises.length}`
            : 'Workout done',
        )
          .fontSize(Type.HEADLINE)
          .fontWeight(FontWeight.Bold)
          .fontFeature(TABULAR)
          .fontColor(Palette.TEXT)
      }.accessibilityGroup(true)
      Row({ space: 16 }) {
        this.stat(this.session.records.length, 'sets')
        this.stat(this.session.totalReps, 'reps')
        this.stat(Math.round(this.session.activeMs / 60000), 'min')
      }
      // The phone saves workouts to the account; the watch cannot.
      Text(this.connected ? 'Save it on your phone' : 'Open phone to save')
        .width('72%')
        .fontSize(Type.CAPTION)
        .fontColor(Palette.MUTED)
        .textAlign(TextAlign.Center)
      WatchButton({ label: 'Done', kind: ButtonKind.PRIMARY, onTap: () => this.onDone() })
      if (this.early()) {
        LinkButton({ label: 'Continue', onTap: () => this.onContinue() });
      }
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center);
  }
}
