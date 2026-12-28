import {
  createCntxtAgent,
  detectSiteBaseFromLocation,
  type CntxtDescribeResult,
  type PublicSessionEntry,
  type SessionInspection,
} from "./cntxt-agent-core.js";
import { registerCntxtWebMcpTools } from "./webmcp-register.js";

export interface CntxtAgentGlobal {
  version: string;
  siteBaseUrl: string;
  webmcpSurfaces: string[];
  describe(): CntxtDescribeResult;
  listPublicSessions(): Promise<PublicSessionEntry[]>;
  inspectSession(slug: string): Promise<SessionInspection>;
  resolveRoute(key: string): string | null;
  invokeTool(name: string, input?: Record<string, unknown>): Promise<unknown>;
}

declare global {
  interface Window {
    __cntxtAgent?: CntxtAgentGlobal;
  }
}

let booted = false;

export function initCntxtAgent(overrides?: { siteBaseUrl?: string }): CntxtAgentGlobal {
  if (booted && globalThis.window?.__cntxtAgent) {
    return globalThis.window.__cntxtAgent;
  }
  booted = true;

  const loc = globalThis.location;
  const canonical =
    globalThis.document?.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? null;
  const siteBaseUrl =
    overrides?.siteBaseUrl ??
    detectSiteBaseFromLocation(loc.href, loc.pathname, canonical);

  const core = createCntxtAgent({
    siteBaseUrl,
    getApiContext: async () => {
      let apiBase = "";
      try {
        const configUrl = new URL("app/api-config.json", siteBaseUrl).href;
        const response = await fetch(configUrl, { cache: "no-store" });
        if (response.ok) {
          const config = (await response.json()) as { apiBaseUrl?: string };
          apiBase = String(config.apiBaseUrl ?? "").trim();
        }
      } catch {
        apiBase = "";
      }
      let token: string | null = null;
      try {
        token = apiBase
          ? localStorage.getItem(`cntxt_session_bearer:${apiBase.replace(/\/$/, "")}`)
          : null;
      } catch {
        token = null;
      }
      return { apiBase, token };
    },
  });
  const { surfaces } = registerCntxtWebMcpTools((name, input) => core.invokeTool(name, input));

  const facade: CntxtAgentGlobal = {
    version: core.version,
    siteBaseUrl: core.siteBaseUrl,
    webmcpSurfaces: surfaces,
    describe: () => core.describe(),
    listPublicSessions: () => core.listPublicSessions(),
    inspectSession: (slug) => core.inspectSession(slug),
    resolveRoute: (key) => core.resolveRoute(key),
    invokeTool: (name, input) => core.invokeTool(name, input ?? {}),
  };

  if (globalThis.window) {
    globalThis.window.__cntxtAgent = facade;
  }

  return facade;
}