CREATE TABLE "editorial_workspaces" (
  "id" UUID PRIMARY KEY,
  "token_hash" CHAR(64) NOT NULL UNIQUE,
  "task_id" VARCHAR(15) NOT NULL,
  "user_id" UUID NOT NULL,
  "mcp_client_grant_id" UUID NOT NULL,
  "base_revision" INTEGER NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "claimed_at" TIMESTAMP(3),
  "submitted_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "editorial_workspaces_task_id_fkey"
    FOREIGN KEY ("task_id") REFERENCES "editorial_tasks"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "editorial_workspaces_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "editorial_workspaces_mcp_client_grant_id_fkey"
    FOREIGN KEY ("mcp_client_grant_id") REFERENCES "mcp_client_grants"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "editorial_workspaces_task_id_expires_at_idx"
  ON "editorial_workspaces"("task_id", "expires_at");
CREATE INDEX "editorial_workspaces_mcp_client_grant_id_expires_at_idx"
  ON "editorial_workspaces"("mcp_client_grant_id", "expires_at");
