import type { SessionRow } from "./types.js";

/** Session belongs to user and is not soft-deleted. */
export function assertSessionOwned(
  row: SessionRow | null,
  userId: string,
): row is SessionRow {
  return Boolean(row && row.user_id === userId && !row.deleted_at);
}

export function canReadSnapshot(row: SessionRow, userId: string): boolean {
  return row.user_id === userId && !row.deleted_at;
}

export function visibilityLabel(visibility: string): string {
  switch (visibility) {
    case "private":
      return "Private";
    case "pending":
      return "Review pending";
    case "published":
      return "Published on hub";
    default:
      return visibility;
  }
}