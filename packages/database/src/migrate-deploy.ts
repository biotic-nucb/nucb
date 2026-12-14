import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Prisma, prisma } from "./index.js";

const renamedMigrations = [
  {
    name: "20261023000000_transfer_legacy_system_documents",
    previousChecksums: [
      "28f0fd3b06e882948ba2fa95a57d032f0ac6a31a431f28eff67d9c36d6d15587",
    ],
  },
  {
    name: "20261024000000_retire_legacy_seed_account",
    previousChecksums: [
      "ad5a2513b91096a6f9dc27fbd43340b4d5b3caf9e12c24eb1403cbbf767f5d36",
      "ec239bdc3b5237568cb6c336adfc85ad65b3937e6cb86dfc04d6c4bd001a6f69",
    ],
  },
  {
    name: "20261024010000_retired_account_draft_comment_bindings",
    previousChecksums: [
      "56d6691d4869e473d54140b76ce04fec1879f34e321036f476d62c411a462943",
    ],
  },
];

const schema = fileURLToPath(
  new URL("../prisma/schema.prisma", import.meta.url),
);
const cli = fileURLToPath(
  new URL("../node_modules/.bin/prisma", import.meta.url),
);

function migrate(...args: string[]) {
  execFileSync(cli, ["migrate", ...args, "--schema", schema], {
    stdio: "inherit",
  });
}

try {
  const [history] = await prisma.$queryRaw<{ exists: boolean }[]>`
    SELECT to_regclass('_prisma_migrations') IS NOT NULL AS "exists"
  `;
  if (history?.exists) {
    const timestamps = renamedMigrations.map(({ name }) => name.slice(0, 14));
    const rows = await prisma.$queryRaw<
      {
        migration_name: string;
        checksum: string;
        finished_at: Date | null;
      }[]
    >`
      SELECT migration_name, checksum, finished_at
      FROM "_prisma_migrations"
      WHERE rolled_back_at IS NULL
        AND left(migration_name, 14) IN (${Prisma.join(timestamps)})
    `;
    const aliases = renamedMigrations.filter(({ name, previousChecksums }) => {
      const prior = rows.filter(
        (row) =>
          row.migration_name !== name &&
          row.migration_name.startsWith(name.slice(0, 15)),
      );
      if (!prior.length) return false;
      if (
        prior.length !== 1 ||
        !prior[0]?.finished_at ||
        !previousChecksums.includes(prior[0].checksum)
      ) {
        throw new Error(
          `Unrecognized or incomplete legacy migration at ${name.slice(0, 14)}. Review migration history before deploying.`,
        );
      }
      return !rows.some(
        (row) => row.migration_name === name && row.finished_at,
      );
    });
    // The old SQL already made these schema changes. Record the public names
    // through Prisma so it skips the SQL and preserves the existing records.
    for (const { name } of aliases) migrate("resolve", "--applied", name);
  }
  migrate("deploy");
} finally {
  await prisma.$disconnect();
}
