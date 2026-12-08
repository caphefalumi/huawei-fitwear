CREATE TABLE `coach_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`title` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `coach_conversations_userId_updatedAt_idx` ON `coach_conversations` (`userId`,`updatedAt`);--> statement-breakpoint
CREATE TABLE `coach_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversationId` text NOT NULL,
	`turnId` text NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	`payload` text,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`conversationId`) REFERENCES `coach_conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `coach_messages_conversation_turn_role_unique` ON `coach_messages` (`conversationId`,`turnId`,`role`);--> statement-breakpoint
CREATE INDEX `coach_messages_conversationId_createdAt_idx` ON `coach_messages` (`conversationId`,`createdAt`);--> statement-breakpoint
CREATE TABLE `coach_proposals` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`conversationId` text NOT NULL,
	`kind` text NOT NULL,
	`payload` text NOT NULL,
	`targetId` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`createdAt` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	`decidedAt` integer,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conversationId`) REFERENCES `coach_conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `coach_proposals_userId_idx` ON `coach_proposals` (`userId`);--> statement-breakpoint
CREATE INDEX `coach_proposals_conversationId_idx` ON `coach_proposals` (`conversationId`);