import type { Prisma } from "@nucb/database";

export const normalizeEmail = (value: string) =>
  value.trim().toLocaleLowerCase("en-US");

export const normalizeDisplayName = (value: string) =>
  value.trim().replace(/\s+/g, " ");

export async function findActiveUsernameId(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  value: string,
) {
  const name = normalizeDisplayName(value);
  if (!name || name.includes("\0")) return undefined;
  const [user] = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM users
    WHERE nucb_username_key(display_name) = nucb_username_key(${name})
      AND password_hash IS NOT NULL AND email IS NOT NULL AND disabled_at IS NULL
  `;
  return user?.id;
}

export const validEmail = (value: string) =>
  value.length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) &&
  ![...value].some((character) => {
    const code = character.codePointAt(0)!;
    return code < 32 || code === 127;
  });

export const isSingleMailbox = (value: string) =>
  validEmail(value) && !/[(),;<>:"\\[\]]/.test(value);
