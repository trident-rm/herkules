CREATE TABLE "rule_answers" (
	"id" bigint PRIMARY KEY NOT NULL,
	"season" integer NOT NULL,
	"number" integer NOT NULL,
	"competition" text NOT NULL,
	"manual" text NOT NULL,
	"school" text NOT NULL,
	"team" text NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"question_files" jsonb NOT NULL,
	"answer_files" jsonb NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rule_seasons" (
	"season" integer PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"synced_at" timestamp (3) with time zone NOT NULL
);
