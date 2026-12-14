import {
  randomBytes,
  scrypt as nodeScrypt,
  timingSafeEqual,
} from "node:crypto";
const scrypt = (
  password: string,
  salt: Buffer,
  keyLength: number,
  options: { N: number; r: number; p: number; maxmem: number },
) =>
  new Promise<Buffer>((resolve, reject) =>
    nodeScrypt(password, salt, keyLength, options, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
const KEY_LENGTH = 64;
const PARAMS = { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const PREFIX = "scrypt";

export function validatePassword(password: string) {
  if (password.length < 12)
    throw Object.assign(
      new Error("Use at least 12 characters for your password"),
      { code: "PASSWORD_TOO_SHORT", statusCode: 400 },
    );
  if (password.length > 128)
    throw Object.assign(new Error("Password cannot exceed 128 characters"), {
      code: "PASSWORD_TOO_LONG",
      statusCode: 400,
    });
}

export async function hashPassword(password: string) {
  validatePassword(password);
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEY_LENGTH, PARAMS);
  return [
    PREFIX,
    PARAMS.N,
    PARAMS.r,
    PARAMS.p,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password: string, stored: string) {
  const [prefix, n, r, p, saltValue, keyValue] = stored.split("$");
  if (
    prefix !== PREFIX ||
    !n ||
    !r ||
    !p ||
    !saltValue ||
    !keyValue ||
    !Number.isSafeInteger(Number(n)) ||
    !Number.isSafeInteger(Number(r)) ||
    !Number.isSafeInteger(Number(p)) ||
    Number(n) !== PARAMS.N ||
    Number(r) !== PARAMS.r ||
    Number(p) !== PARAMS.p
  )
    return false;
  try {
    const expected = Buffer.from(keyValue, "base64url");
    if (expected.length !== KEY_LENGTH) return false;
    const actual = await scrypt(
      password,
      Buffer.from(saltValue, "base64url"),
      expected.length,
      {
        N: Number(n),
        r: Number(r),
        p: Number(p),
        maxmem: 64 * 1024 * 1024,
      },
    );
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// Login performs the same expensive work for unknown users to reduce account
// enumeration through response timing.
export const DUMMY_PASSWORD_HASH =
  "scrypt$32768$8$1$rT4KUfV9ehFbJzcBfoD4Nw$BDzaK_AgtrW4aD26Dm49bbx5U8iFSQZ_aZcQGxJO0lzfvW0fcmcv20LzApR2hBzjMhvaRhQdbrUMgvC6dF_2g";
