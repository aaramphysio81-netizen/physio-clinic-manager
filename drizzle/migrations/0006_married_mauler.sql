CREATE TABLE "sales_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"return_no" text NOT NULL,
	"sales_id" uuid NOT NULL,
	"customer_name" text NOT NULL,
	"returned_at" date NOT NULL,
	"refund_method" text NOT NULL,
	"total" numeric(12, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_return_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"sales_item_id" uuid NOT NULL,
	"item_id" uuid,
	"item_name" text NOT NULL,
	"unit" text DEFAULT 'pcs' NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price" numeric(12, 2) DEFAULT '0' NOT NULL,
	"line_total" numeric(12, 2) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_sales_id_sales_bills_id_fk" FOREIGN KEY ("sales_id") REFERENCES "public"."sales_bills"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_return_id_sales_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."sales_returns"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_sales_item_id_sales_items_id_fk" FOREIGN KEY ("sales_item_id") REFERENCES "public"."sales_items"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_item_id_trade_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."trade_items"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "sales_returns_owner_idx" ON "sales_returns" USING btree ("owner_id");
--> statement-breakpoint
CREATE INDEX "sales_returns_sales_idx" ON "sales_returns" USING btree ("sales_id");
--> statement-breakpoint
CREATE INDEX "sales_returns_date_idx" ON "sales_returns" USING btree ("owner_id","returned_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "sales_returns_owner_no_uq" ON "sales_returns" USING btree ("owner_id","return_no");
--> statement-breakpoint
CREATE INDEX "sales_return_items_owner_idx" ON "sales_return_items" USING btree ("owner_id");
--> statement-breakpoint
CREATE INDEX "sales_return_items_return_idx" ON "sales_return_items" USING btree ("return_id");
--> statement-breakpoint
CREATE INDEX "sales_return_items_sales_item_idx" ON "sales_return_items" USING btree ("sales_item_id");
