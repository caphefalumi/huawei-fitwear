CREATE TABLE `food_servings` (
	`foodId` text NOT NULL,
	`region` text NOT NULL,
	`servingSize` real NOT NULL,
	PRIMARY KEY(`foodId`, `region`),
	FOREIGN KEY (`foodId`) REFERENCES `foods`(`id`) ON UPDATE no action ON DELETE cascade
);
