import { randomBytes } from "node:crypto";

export function newId(prefix: string): string {
  const hex = randomBytes(16).toString("hex");
  return `${prefix}_${hex}`;
}