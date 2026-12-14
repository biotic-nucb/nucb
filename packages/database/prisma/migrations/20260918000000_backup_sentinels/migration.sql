CREATE TABLE "backup_sentinels" (
    "id" UUID NOT NULL,
    "value" VARCHAR(128) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backup_sentinels_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "backup_sentinels_value_key" ON "backup_sentinels"("value");
CREATE INDEX "backup_sentinels_created_at_idx" ON "backup_sentinels"("created_at");
