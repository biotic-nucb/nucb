CREATE TABLE "email_delivery_preferences" (
    "email_key" CHAR(64) NOT NULL,
    "unsubscribe_token" UUID NOT NULL,
    "unsubscribed_at" TIMESTAMP(3),

    CONSTRAINT "email_delivery_preferences_pkey" PRIMARY KEY ("email_key")
);

CREATE UNIQUE INDEX "email_delivery_preferences_unsubscribe_token_key"
ON "email_delivery_preferences"("unsubscribe_token");
