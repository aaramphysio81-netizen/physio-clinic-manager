ALTER TABLE "opd_visits" ADD COLUMN "package_id" uuid;--> statement-breakpoint
ALTER TABLE "opd_visits" ADD COLUMN "session_number" integer;--> statement-breakpoint
ALTER TABLE "opd_visits" ADD CONSTRAINT "opd_visits_package_id_opd_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."opd_packages"("id") ON DELETE set null ON UPDATE no action;