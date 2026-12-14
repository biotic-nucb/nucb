import Fastify, { type FastifyInstance } from "fastify";
import { prisma } from "@nucb/database";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendProblemReportEmail } from "../../auth/email.js";
import { attachWebIdentity, type WebIdentity } from "../../auth/principal.js";
import { resetRateLimitsForTests } from "../../auth/rate-limit.js";
import { problemReportRoutes } from "./routes.js";

vi.mock("../../auth/email.js", () => ({ sendProblemReportEmail: vi.fn() }));

const reporter: WebIdentity = {
  userId: "00000000-0000-4000-8000-000000000001",
  displayName: "Reporter",
  email: "reporter@example.com",
  emailVerified: true,
  sessionId: "test-session",
  channel: "web",
  scopes: new Set(),
};
const report = {
  id: "00000000-0000-4000-8000-000000000002",
  reporterId: reporter.userId,
  message: "The page is blank.\nIt happens after editing.",
  createdAt: new Date(),
};
const sendEmail = vi.mocked(sendProblemReportEmail);
let app: FastifyInstance;

beforeEach(async () => {
  resetRateLimitsForTests();
  sendEmail.mockReset().mockResolvedValue(undefined);
  app = Fastify();
  app.addHook("onRequest", async (request) => {
    if (request.headers.cookie) attachWebIdentity(request, reporter);
  });
  await app.register(problemReportRoutes);
});

afterEach(async () => {
  await app.close();
  vi.restoreAllMocks();
});

function submit(message: string, signedIn = true, deploymentVersion?: string) {
  return app.inject({
    method: "POST",
    url: "/problem-reports",
    headers: signedIn ? { cookie: "test-session=valid" } : {},
    payload: { message, deploymentVersion },
  });
}

it("saves a report under the signed-in user's ID and sends the browser version in the notification", async () => {
  const create = vi
    .spyOn(prisma.problemReport, "create")
    .mockResolvedValue(report);
  const deploymentVersion = `prod · ${"a".repeat(40)} · 2026-12-14T12:34:56Z`;
  const response = await submit(
    `  ${report.message}  `,
    true,
    deploymentVersion,
  );

  expect(response.statusCode).toBe(201);
  expect(response.json()).toEqual({ id: report.id });
  expect(create).toHaveBeenCalledWith({
    data: { reporterId: reporter.userId, message: report.message },
  });
  expect(sendEmail).toHaveBeenCalledWith(
    { ...report, deploymentVersion },
    reporter,
    expect.anything(),
  );
  expect(create.mock.invocationCallOrder[0]).toBeLessThan(
    sendEmail.mock.invocationCallOrder[0]!,
  );
});

it("confirms the saved report even when email delivery fails", async () => {
  const create = vi
    .spyOn(prisma.problemReport, "create")
    .mockResolvedValue(report);
  sendEmail.mockRejectedValue(new Error("Mail unavailable"));

  const response = await submit(report.message);

  expect(response.statusCode).toBe(201);
  expect(response.json()).toEqual({ id: report.id });
  expect(create).toHaveBeenCalledTimes(1);
  expect(sendEmail).toHaveBeenCalledTimes(1);
});

it("rejects unsigned and invalid submissions without saving or emailing", async () => {
  const create = vi
    .spyOn(prisma.problemReport, "create")
    .mockResolvedValue(report);

  expect((await submit(report.message, false)).statusCode).toBe(401);
  expect((await submit(" \n ")).statusCode).toBe(400);
  expect((await submit("a".repeat(5001))).statusCode).toBe(400);
  expect((await submit("\u0000")).statusCode).toBe(400);
  expect(
    (await submit(report.message, true, "invalid version")).statusCode,
  ).toBe(400);
  expect(create).not.toHaveBeenCalled();
  expect(sendEmail).not.toHaveBeenCalled();
});
