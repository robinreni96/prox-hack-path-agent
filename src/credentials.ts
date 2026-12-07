import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);

export function validUsername(username: string) {
  return username.length > 0 && username.length <= 254 && !/\s/.test(username);
}

export function validNewPassword(password: string) {
  return password.length >= 10 && password.length <= 256;
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = await derive(password, salt, 64) as Buffer;
  return salt + "." + hash.toString("hex");
}

export async function matchesPassword(password: string, encoded: string) {
  const [salt, stored] = encoded.split(".");
  const hash = await derive(password, salt, 64) as Buffer;
  return timingSafeEqual(hash, Buffer.from(stored, "hex"));
}
