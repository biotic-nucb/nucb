import { prisma, type Prisma } from "@nucb/database";
import { sendAccessChangeEmail, type AccessChangeNotice } from "./email.js";
import { isSingleMailbox } from "./identifiers.js";

type Logger = Parameters<typeof sendAccessChangeEmail>[1] & {
  error(details: object, message: string): void;
};

export async function queueAccessChangeEmail(
  tx: Prisma.TransactionClient,
  notice: Omit<AccessChangeNotice, "recipient"> & { recipient: string | null },
) {
  if (notice.recipient && isSingleMailbox(notice.recipient)) {
    await tx.accessChangeEmail.create({
      data: { ...notice, recipient: notice.recipient },
    });
  }
}

export async function deliverAccessChangeEmails(log: Logger) {
  const jobs = await prisma.$queryRaw<
    (AccessChangeNotice & { id: bigint; attempts: number })[]
  >`
    WITH batch AS (
      SELECT email.id FROM access_change_emails email
      WHERE email.next_attempt_at <= CURRENT_TIMESTAMP
        AND NOT EXISTS (
          SELECT 1 FROM access_change_emails earlier
          WHERE earlier.recipient = email.recipient AND earlier.resource_id = email.resource_id
            AND earlier.id < email.id
        )
      ORDER BY email.next_attempt_at, email.id
      LIMIT 20
      FOR UPDATE SKIP LOCKED
    )
    UPDATE access_change_emails email
    SET next_attempt_at = CURRENT_TIMESTAMP + interval '15 minutes', attempts = email.attempts + 1
    FROM batch WHERE email.id = batch.id
    RETURNING email.id, email.recipient, email.kind::text, email.resource_id AS "resourceId",
      email.resource_name AS "resourceName", email.attempts
  `;

  await Promise.all(
    jobs.map(async (job) => {
      const where = { id: job.id, attempts: job.attempts };
      try {
        await sendAccessChangeEmail(job, log);
      } catch (error) {
        log.error(
          {
            emailId: String(job.id),
            kind: job.kind,
            attempt: job.attempts,
            errorName: error instanceof Error ? error.name : "UnknownError",
          },
          "access change email delivery failed",
        );
        if (job.attempts < 8) {
          const nextAttemptAt = new Date(
            Date.now() +
              Math.min(30_000 * 2 ** (job.attempts - 1), 60 * 60_000),
          );
          await prisma.accessChangeEmail.updateMany({
            where,
            data: { nextAttemptAt },
          });
          return;
        }
      }
      await prisma.accessChangeEmail.deleteMany({ where });
    }),
  );
}
