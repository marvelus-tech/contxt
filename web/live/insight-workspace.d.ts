export type LiveStatusState =
  | "idle"
  | "hearing"
  | "waitingSentence"
  | "skipped"
  | "noMatch"
  | "insight";

export interface LiveStatus {
  state: LiveStatusState;
  partial?: string;
  detail?: string;
}

export function deriveLiveStatus(
  snapshot: { pages?: unknown[]; timeline?: { type: string; mediaMs?: number; detail?: string; message?: string }[] } | null | undefined,
  ctx?: { partialText?: string; isLive?: boolean },
): LiveStatus;

export function createInsightWorkspace(
  refs: Record<string, HTMLElement | null | undefined>,
  options?: { mode?: "live" | "session"; presentation?: boolean },
): {
  applySnapshot: (snapshot: unknown, ctx?: { partialText?: string; isLive?: boolean }) => void;
  getLastSnapshot: () => unknown;
  revealWorkspace: () => void;
  selectPage: (pageId: string, writeHash?: boolean) => void;
  moveTopic: (delta: number) => void;
  updateLiveContext: (ctx?: { partialText?: string; isLive?: boolean }) => void;
  patchPagePresentation: (
    pageId: string,
    presentation: Record<string, unknown>,
  ) => void;
  deriveLiveStatus: (ctx?: { partialText?: string; isLive?: boolean }) => LiveStatus;
};