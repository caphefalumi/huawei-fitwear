import { sensor } from '@kit.SensorServiceKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { HeartRateBatch } from '../link/SyncProtocol';
import { HeartRateAlarm, HeartRateBuffer, isPlausibleBpm } from './HeartRateAlarm';

/** The heart rate sensor's rate: one reading a second, in ns. */
const HR_INTERVAL_NS: number = 1000000000;

export interface HeartRateListener {
  /** Every plausible reading, for the screen. */
  onReading: (bpm: number) => void;
  /** The warning started or ended. */
  onAlarm: (high: boolean, bpm: number) => void;
  /** The sensor cannot be read: the code from the system, for the log. */
  onUnavailable: (code: number) => void;
}

/**
 * Reads the wrist heart rate sensor during a workout, keeps the readings for the phone and raises
 * the warning. Needs ohos.permission.READ_HEALTH_DATA, granted by the wearer.
 */
export class HeartRateMonitor {
  private listener: HeartRateListener;
  private alarm: HeartRateAlarm = new HeartRateAlarm(0);
  private buffer: HeartRateBuffer = new HeartRateBuffer('');
  private on: boolean = false;
  latest: number = 0;

  constructor(listener: HeartRateListener) {
    this.listener = listener;
  }

  isRunning(): boolean {
    return this.on;
  }

  isHigh(): boolean {
    return this.alarm.high;
  }

  /** Starts reading for this workout; calling it again for the same one only updates the limit. */
  start(sessionId: string, limit: number): void {
    if (this.on && this.buffer.sessionId === sessionId) {
      this.setLimit(limit);
      return;
    }
    this.stop();
    this.buffer = new HeartRateBuffer(sessionId);
    this.alarm = new HeartRateAlarm(limit);
    this.latest = 0;
    try {
      sensor.on(sensor.SensorId.HEART_RATE, this.onHeartRate, { interval: HR_INTERVAL_NS });
      this.on = true;
    } catch (err) {
      const e = err as BusinessError;
      hilog.warn(0x0000, 'HeartRate', 'Sensor unavailable: %{public}d', e.code);
      this.listener.onUnavailable(e.code);
    }
  }

  setLimit(limit: number): void {
    if (limit === this.alarm.getLimit()) {
      return;
    }
    this.alarm.setLimit(limit);
    // Turning the warning off ends one under way; a moved limit is judged by the next readings.
    if (limit === 0 && this.alarm.clear()) {
      this.listener.onAlarm(false, this.latest);
    }
  }

  /** Stops the sensor; the readings not yet taken stay for one last take(). */
  stop(): void {
    if (this.on) {
      try {
        sensor.off(sensor.SensorId.HEART_RATE, this.onHeartRate);
      } catch (err) {
        const e = err as BusinessError;
        hilog.warn(0x0000, 'HeartRate', 'Sensor off failed: %{public}d', e.code);
      }
      this.on = false;
    }
    if (this.alarm.clear()) {
      this.listener.onAlarm(false, this.latest);
    }
  }

  /** The readings since the last call, for the phone; undefined when there is nothing to say. */
  take(force: boolean = false): HeartRateBatch | undefined {
    return this.buffer.take(this.alarm.high, this.alarm.getLimit(), force);
  }

  private receive(bpm: number, at: number): void {
    const value = Math.round(bpm);
    if (!isPlausibleBpm(value)) {
      return;
    }
    this.latest = value;
    this.buffer.add(value, at);
    this.listener.onReading(value);
    if (this.alarm.push(value, at)) {
      this.listener.onAlarm(this.alarm.high, value);
    }
  }

  private onHeartRate = (data: sensor.HeartRateResponse): void => {
    this.receive(data.heartRate, Date.now());
  };
}
