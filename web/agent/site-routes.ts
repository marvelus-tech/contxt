/** Known public CNTXT routes (keys are stable for agents). */
export const CNTXT_PUBLIC_ROUTES = {
  landing: { path: "/", label: "CNTXT home and product overview" },
  sessions_hub: { path: "sessions/", label: "Sessions list, recording start, and demo" },
  record_live: { path: "sessions/record/", label: "Live record workspace" },
  demo_1992: { path: "sessions/1992-debate/", label: "Public preloaded session demo" },
  play_deck: { path: "play/", label: "Play ingest lab (maintainer facing)" },
  app_sign_in: { path: "app/", label: "Sign in and account entry" },
  app_sessions: { path: "sessions/", label: "Private saved sessions list" },
  app_knowledge: { path: "app/knowledge.html", label: "Private knowledge bases" },
  app_settings: { path: "app/settings.html", label: "Account settings and knowledge" },
  help_faq: { path: "sessions/help/faq.html", label: "FAQ" },
  help_live_research: { path: "sessions/help/live-research.html", label: "How live research works" },
  help_saving: { path: "sessions/help/saving-sessions.html", label: "Saving sessions" },
  site_llms: { path: "llms.txt", label: "Agent and LLM site map (this document on the web)" },
} as const;

export type CntxtRouteKey = keyof typeof CNTXT_PUBLIC_ROUTES;

export function resolveCntxtRoute(
  siteBaseUrl: string,
  key: string,
): { key: CntxtRouteKey; url: string; label: string } | null {
  const route = CNTXT_PUBLIC_ROUTES[key as CntxtRouteKey];
  if (!route) return null;
  const base = siteBaseUrl.endsWith("/") ? siteBaseUrl : `${siteBaseUrl}/`;
  const url = new URL(route.path.replace(/^\//, ""), base).href;
  return { key: key as CntxtRouteKey, url, label: route.label };
}

export function listCntxtRouteKeys(): CntxtRouteKey[] {
  return Object.keys(CNTXT_PUBLIC_ROUTES) as CntxtRouteKey[];
}