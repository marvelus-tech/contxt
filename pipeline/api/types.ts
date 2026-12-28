export type SessionVisibility = "private" | "pending" | "published";

export interface UserRow {
  id: string;
  email: string | null;
  google_sub: string | null;
  created_at: string;
}

export interface SessionRow {
  id: string;
  user_id: string;
  title: string;
  slug: string;
  visibility: SessionVisibility;
  r2_key: string;
  share_token: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface SessionSnapshotPayload {
  exportedAt?: string;
  title?: string;
  pages: unknown[];
  timeline?: unknown[];
  meta?: Record<string, unknown>;
}

/** Minimal bindings for Worker; Cloudflare types attach at deploy time. */
export interface ApiEnv {
  DB: {
    prepare(query: string): {
      bind(...args: unknown[]): {
        run(): Promise<unknown>;
        first<T>(): Promise<T | null>;
        all<T>(): Promise<{ results?: T[] }>;
      };
    };
  };
  SNAPSHOTS: {
    get(key: string): Promise<{
      json(): Promise<unknown>;
      text(): Promise<string>;
      arrayBuffer(): Promise<ArrayBuffer>;
    } | null>;
    put(key: string, value: string | ArrayBuffer | Uint8Array, opts?: unknown): Promise<void>;
    delete(key: string): Promise<void>;
    list?(opts?: { prefix?: string; cursor?: string }): Promise<{
      objects: { key: string }[];
      truncated?: boolean;
      cursor?: string;
    }>;
  };
  SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  RESEND_API_KEY?: string;
  API_ALLOWED_ORIGINS?: string;
  API_PUBLIC_URL?: string;
  MAGIC_FROM_EMAIL?: string;
  GOOGLE_REDIRECT_PATH?: string;
  MAGIC_LINK_TTL_MINUTES?: string;
  SESSION_TTL_DAYS?: string;
  SNAPSHOT_MAX_BYTES?: string;
  TAVILY_API_KEY?: string;
  GOOGLE_FACT_CHECK_API_KEY?: string;
}