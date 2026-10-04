import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
export const opaque = () => randomBytes(32).toString("base64url");
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
/** A configured credential is a salted, memory-hard hash. Never persist plaintext. */
export function hashStaffPassword(password: string): string {
  if (password.length < 12)
    throw new Error("Use a password of at least 12 characters.");
  const salt = randomBytes(16).toString("hex");
  const key = scryptSync(password, salt, 32, {
    N: 65536,
    r: 8,
    p: 1,
    maxmem: 128 * 1024 * 1024,
  });
  return `scrypt$65536$8$1$${salt}$${key.toString("hex")}`;
}
export function verifyStaffPassword(
  password: string,
  encoded: string,
): boolean {
  try {
    const [algorithm, n, r, p, salt, key] = encoded.split("$");
    if (
      algorithm !== "scrypt" ||
      Number(n) !== 65536 ||
      Number(r) !== 8 ||
      Number(p) !== 1 ||
      !salt ||
      !key
    )
      return false;
    const actual = scryptSync(password, salt, 32, {
      N: 65536,
      r: 8,
      p: 1,
      maxmem: 128 * 1024 * 1024,
    });
    const expected = Buffer.from(key, "hex");
    return (
      expected.length === actual.length && timingSafeEqual(actual, expected)
    );
  } catch {
    return false;
  }
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public context?: unknown,
  ) {
    super(message);
  }
}
