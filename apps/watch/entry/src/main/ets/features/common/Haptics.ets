import { vibrator } from '@kit.SensorServiceKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

export const HAPTIC_TICK_MS: number = 30;
export const HAPTIC_SIGNAL_MS: number = 200;
export const HAPTIC_ALERT_MS: number = 600;

/**
 * The tick ArkUI's own lists play while the crown scrolls them (the effect ID is in the
 * system's libace_compatible), so the crown on our pages feels like the system app list.
 * `haptic.clock.timer`, the public timer-dial tick, is for a watch without it.
 */
const CROWN_EFFECTS: string[] = ['watchhaptic.feedback.crown.strength3', 'haptic.clock.timer'];

/** The first crown effect this watch supports, '' if none. Looked up once. */
let crownEffect: string | undefined = undefined;

export function vibrate(durationMs: number): void {
  try {
    vibrator.startVibration(
      { type: 'time', duration: durationMs },
      { usage: 'notification' },
      (err: BusinessError) => {
        if (err) {
          hilog.warn(0x0000, 'Haptics', 'Vibration failed: %{public}d', err.code);
        }
      },
    );
  } catch (err) {
    const e = err as BusinessError;
    hilog.warn(0x0000, 'Haptics', 'Vibration unavailable: %{public}d', e.code);
  }
}

function supportedCrownEffect(): string {
  if (crownEffect !== undefined) {
    return crownEffect;
  }
  let found = '';
  for (const effectId of CROWN_EFFECTS) {
    try {
      if (vibrator.isSupportEffectSync(effectId)) {
        found = effectId;
        break;
      }
    } catch (err) {
      const e = err as BusinessError;
      hilog.warn(0x0000, 'Haptics', 'Effect check failed: %{public}d', e.code);
    }
  }
  hilog.info(0x0000, 'Haptics', 'Crown effect: %{public}s', found === '' ? 'none' : found);
  crownEffect = found;
  return found;
}

/**
 * One crown detent, played the way the system app list plays it: touch usage, so it follows
 * the watch's haptic feedback setting. Silent on a watch with neither effect, since a plain
 * motor pulse is the buzz this replaces.
 */
export function crownTick(): void {
  const effectId = supportedCrownEffect();
  if (effectId === '') {
    return;
  }
  try {
    vibrator.startVibration(
      { type: 'preset', effectId: effectId, count: 1 },
      { usage: 'touch' },
      (err: BusinessError) => {
        if (err) {
          hilog.warn(0x0000, 'Haptics', 'Crown tick failed: %{public}d', err.code);
        }
      },
    );
  } catch (err) {
    const e = err as BusinessError;
    hilog.warn(0x0000, 'Haptics', 'Crown tick unavailable: %{public}d', e.code);
  }
}
