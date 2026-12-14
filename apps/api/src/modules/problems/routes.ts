import type { FastifyInstance } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { prisma } from "@nucb/database";
import { sendProblemReportEmail } from "../../auth/email.js";
import { fail, optionalWebIdentity } from "../../auth/principal.js";
import { rateLimit } from "../../auth/rate-limit.js";

const ProblemReport = Type.Object({
  message: Type.String({
    minLength: 1,
    maxLength: 5000,
    pattern: "^[^\\u0000]+$",
  }),
  deploymentVersion: Type.Optional(
    Type.String({
      maxLength: 100,
      pattern:
        "^(prod|stag) · [0-9a-f]{40}([0-9a-f]{24})? · [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$",
    }),
  ),
});

export async function problemReportRoutes(app: FastifyInstance) {
  app.post<{ Body: Static<typeof ProblemReport> }>(
    "/problem-reports",
    { schema: { body: ProblemReport } },
    async (request, reply) => {
      const reporter = optionalWebIdentity(request);
      if (!reporter)
        throw fail("AUTHENTICATION_REQUIRED", "Sign in to continue", 401);

      const message = request.body.message.trim();
      if (!message)
        throw fail(
          "EMPTY_PROBLEM_REPORT",
          "Enter a problem, comment, or suggestion",
          400,
        );

      rateLimit("problem-report", reporter.userId, 5);
      const report = await prisma.problemReport.create({
        data: {
          reporterId: reporter.userId,
          message,
        },
      });

      try {
        await sendProblemReportEmail(
          { ...report, deploymentVersion: request.body.deploymentVersion },
          reporter,
          request.log,
        );
      } catch (error) {
        request.log.error(
          { err: error, reportId: report.id },
          "problem report email failed",
        );
      }

      return reply.code(201).send({ id: report.id });
    },
  );
}
