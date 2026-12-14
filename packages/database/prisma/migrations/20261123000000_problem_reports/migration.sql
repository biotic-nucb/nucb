CREATE TABLE "problem_reports" (
    "id" UUID NOT NULL,
    "reporter_id" UUID,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "problem_reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "problem_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "problem_reports_reporter_id_idx" ON "problem_reports"("reporter_id");
CREATE INDEX "problem_reports_created_at_idx" ON "problem_reports"("created_at");
