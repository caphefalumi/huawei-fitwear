ALTER TABLE `foods` ADD `searchName` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `foods` ADD `servingSize` real;--> statement-breakpoint
ALTER TABLE `foods` ADD `densityGMl` real;--> statement-breakpoint
-- The USDA catalogue is replaced by scripts/food_knowledge_base.sql. Logged meals keep their own copies.
DELETE FROM `foods` WHERE `id` LIKE 'usda-fdc-%';
