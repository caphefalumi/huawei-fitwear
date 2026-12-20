DROP INDEX `daily_targets_userId_targetDate_idx`;--> statement-breakpoint
DROP INDEX `weight_logs_userId_loggedDate_idx`;--> statement-breakpoint
DROP INDEX `workout_sets_workoutSessionId_idx`;--> statement-breakpoint
CREATE INDEX `workout_sets_exerciseId_idx` ON `workout_sets` (`exerciseId`);--> statement-breakpoint
CREATE INDEX `coach_proposals_expiresAt_idx` ON `coach_proposals` (`expiresAt`);--> statement-breakpoint
CREATE INDEX `food_servings_region_idx` ON `food_servings` (`region`);--> statement-breakpoint
CREATE INDEX `meal_logs_userId_loggedAt_idx` ON `meal_logs` (`userId`,`loggedAt`);