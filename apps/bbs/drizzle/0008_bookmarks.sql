CREATE TABLE "bookmark_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"public" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bookmarks" (
	"group_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target" text NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookmarks_group_id_kind_target_pk" PRIMARY KEY("group_id","kind","target"),
	CONSTRAINT "bookmarks_kind_ck" CHECK ("bookmarks"."kind" in ('article', 'document', 'rule'))
);
--> statement-breakpoint
ALTER TABLE "bookmarks" ADD CONSTRAINT "bookmarks_group_id_bookmark_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."bookmark_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bookmark_groups_user_name_uq" ON "bookmark_groups" USING btree ("user_id","name");