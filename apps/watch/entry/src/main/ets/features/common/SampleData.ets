import { WorkoutPlan } from '../link/SyncProtocol';

/** Shown until the phone sends its plan. */
export const NO_PLAN: WorkoutPlan = { name: '', minutes: 0, exercises: [] };

/** Lets debug builds be tried without a phone. Release builds start with NO_PLAN. */
export const SAMPLE_PLAN: WorkoutPlan = {
  name: 'Chest',
  minutes: 40,
  exercises: [
    {
      key: 'machine-chest-press',
      name: 'Chest press',
      sets: 3,
      reps: 12,
      unit: 'reps',
      rest: 60,
      superset: '',
    },
    { key: 'push-up', name: 'Push-up', sets: 3, reps: 10, unit: 'reps', rest: 60, superset: '' },
    {
      key: 'cable-chest-fly',
      name: 'Chest fly',
      sets: 3,
      reps: 12,
      unit: 'reps',
      rest: 60,
      superset: '',
    },
    {
      key: 'incline-dumbbell-press',
      name: 'Incline press',
      sets: 3,
      reps: 10,
      unit: 'reps',
      rest: 90,
      superset: '',
    },
    { key: 'pec-deck', name: 'Pec deck', sets: 3, reps: 12, unit: 'reps', rest: 60, superset: '' },
  ],
};

