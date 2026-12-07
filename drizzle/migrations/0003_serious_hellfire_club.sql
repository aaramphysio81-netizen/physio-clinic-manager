CREATE TABLE "opd_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"sessions_included" integer DEFAULT 1 NOT NULL,
	"price" numeric(12, 2) DEFAULT '0' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opd_patient_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"opd_visit_id" uuid,
	"item_type" text NOT NULL,
	"service_id" uuid,
	"package_id" uuid,
	"item_name" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price" numeric(12, 2) DEFAULT '0' NOT NULL,
	"line_total" numeric(12, 2) DEFAULT '0' NOT NULL,
	"bill_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opd_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"rate" numeric(12, 2) DEFAULT '0' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bills" ADD COLUMN "bill_type" text DEFAULT 'ipd' NOT NULL;--> statement-breakpoint
ALTER TABLE "opd_packages" ADD CONSTRAINT "opd_packages_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opd_patient_items" ADD CONSTRAINT "opd_patient_items_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opd_patient_items" ADD CONSTRAINT "opd_patient_items_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opd_patient_items" ADD CONSTRAINT "opd_patient_items_opd_visit_id_opd_visits_id_fk" FOREIGN KEY ("opd_visit_id") REFERENCES "public"."opd_visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opd_patient_items" ADD CONSTRAINT "opd_patient_items_service_id_opd_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."opd_services"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opd_patient_items" ADD CONSTRAINT "opd_patient_items_package_id_opd_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."opd_packages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opd_patient_items" ADD CONSTRAINT "opd_patient_items_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opd_services" ADD CONSTRAINT "opd_services_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "opd_packages_owner_idx" ON "opd_packages" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "opd_patient_items_owner_idx" ON "opd_patient_items" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "opd_patient_items_patient_idx" ON "opd_patient_items" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "opd_patient_items_bill_idx" ON "opd_patient_items" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "opd_services_owner_idx" ON "opd_services" USING btree ("owner_id");