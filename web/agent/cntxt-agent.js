// web/agent/site-routes.ts
var CNTXT_PUBLIC_ROUTES = {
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
  site_llms: { path: "llms.txt", label: "Agent and LLM site map (this document on the web)" }
};
function resolveCntxtRoute(siteBaseUrl, key) {
  const route = CNTXT_PUBLIC_ROUTES[key];
  if (!route) return null;
  const base = siteBaseUrl.endsWith("/") ? siteBaseUrl : `${siteBaseUrl}/`;
  const url = new URL(route.path.replace(/^\//, ""), base).href;
  return { key, url, label: route.label };
}
function listCntxtRouteKeys() {
  return Object.keys(CNTXT_PUBLIC_ROUTES);
}

// web/agent/cntxt-agent-core.ts
var CNTXT_AGENT_VERSION = "1.0.0";
function detectSiteBaseFromLocation(href, pathname, canonicalHref) {
  if (canonicalHref) {
    try {
      const u = new URL(canonicalHref);
      const path = u.pathname;
      const marker = "/cntxt/";
      const idx = path.indexOf(marker);
      if (idx >= 0) {
        return `${u.origin}${path.slice(0, idx + marker.length)}`;
      }
      const trimmed = path.endsWith("/") ? path : `${path}/`;
      return `${u.origin}${trimmed}`;
    } catch {
    }
  }
  const parts = pathname.split("/").filter(Boolean);
  const cntxtIdx = parts.indexOf("cntxt");
  if (cntxtIdx >= 0) {
    return `${new URL(href).origin}/${parts.slice(0, cntxtIdx + 1).join("/")}/`;
  }
  const origin = new URL(href).origin;
  return `${origin}/`;
}
function joinBase(base, ...segments) {
  const root = base.endsWith("/") ? base : `${base}/`;
  const tail = segments.map((s) => s.replace(/^\/+/, "").replace(/\/+$/, "")).filter(Boolean).join("/");
  return new URL(tail, root).href;
}
function createCntxtAgent(options) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const siteBaseUrl = options.siteBaseUrl.endsWith("/") ? options.siteBaseUrl : `${options.siteBaseUrl}/`;
  async function apiCall(path, init = {}) {
    if (!options.getApiContext) {
      throw new Error("Account API is not available in this agent context.");
    }
    const ctx = await options.getApiContext();
    if (!ctx.apiBase) throw new Error("Account API is not configured on this site.");
    if (!ctx.token) throw new Error("Sign in required.");
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${ctx.token}`);
    if (init.body && !headers.has("content-type") && !(init.body instanceof FormData)) {
      headers.set("content-type", "application/json");
    }
    const response = await fetchImpl(`${ctx.apiBase.replace(/\/$/, "")}${path}`, {
      ...init,
      headers
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body?.error ?? `API ${response.status}`);
    return body;
  }
  async function listPublicSessions() {
    const url = joinBase(siteBaseUrl, "sessions/sessions.json");
    const response = await fetchImpl(url, { headers: { accept: "application/json" } });
    if (!response.ok) {
      if (response.status === 404) return [];
      throw new Error(`sessions manifest ${response.status}`);
    }
    const data = await response.json();
    if (!Array.isArray(data)) return [];
    return data.filter((row) => {
      return Boolean(row && typeof row === "object" && "slug" in row && "title" in row);
    });
  }
  async function inspectSession(slugInput) {
    const slug = slugInput.trim().replace(/^\/+|\/+$/g, "");
    if (!slug || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(slug)) {
      throw new Error("invalid session slug");
    }
    const sessionUrl = joinBase(siteBaseUrl, `sessions/${slug}/`);
    const [sessionRes, pagesRes] = await Promise.all([
      fetchImpl(joinBase(sessionUrl, "session.json")),
      fetchImpl(joinBase(sessionUrl, "pages.json"))
    ]);
    if (!sessionRes.ok) throw new Error(`session.json ${sessionRes.status}`);
    if (!pagesRes.ok) throw new Error(`pages.json ${pagesRes.status}`);
    const session = await sessionRes.json();
    const pages = await pagesRes.json();
    const title = session.ingest?.title ?? slug;
    const topics = (pages ?? []).map((page) => {
      const citedFacts = (page.facts ?? []).filter((f) => typeof f.sourceUrl === "string" && /^https?:\/\//i.test(f.sourceUrl)).map((f) => ({
        text: f.text,
        sourceUrl: f.sourceUrl,
        sourceTitle: f.sourceTitle,
        publisher: f.publisher
      }));
      return {
        id: page.id,
        title: page.title,
        currentClaim: page.currentClaim ?? "",
        currentSpeaker: page.currentSpeaker,
        citedFacts,
        claimSnippets: (page.claims ?? []).map((c) => ({
          id: c.id,
          text: c.text,
          speaker: c.speaker
        }))
      };
    });
    return {
      slug,
      title,
      durationMs: session.ingest?.durationMs,
      speakerCount: session.ingest?.speakers?.length,
      topicCount: topics.length,
      ingestKind: session.ingest?.kind,
      researcher: session.researcher,
      researchRequests: session.researchRequests,
      topics,
      sessionUrl
    };
  }
  function describe() {
    return {
      product: "CNTXT is a general-purpose spoken-context companion for meetings, conversations, and debates. It transcribes speech, extracts checkable claims, sources cited facts, and builds topic pages while you talk.",
      version: CNTXT_AGENT_VERSION,
      siteBaseUrl,
      liveSourcing: "Live Record sends audio to a short-lived transcription grant, runs the same claim and research pipeline as replay, and keeps cited facts that include a valid http or https source URL. Public demos may use offline fixture research with zero outbound research requests.",
      publicRoutes: listCntxtRouteKeys().map((key) => ({
        key,
        path: CNTXT_PUBLIC_ROUTES[key].path,
        label: CNTXT_PUBLIC_ROUTES[key].label
      })),
      tools: AGENT_TOOL_DEFINITIONS.map((t) => ({
        name: t.name,
        description: t.description
      })),
      fallback: "When WebMCP is unavailable, call the same operations on window.__cntxtAgent (describe, listPublicSessions, inspectSession, resolveRoute, invokeTool)."
    };
  }
  function resolveRoute(key) {
    return resolveCntxtRoute(siteBaseUrl, key)?.url ?? null;
  }
  async function invokeTool(name, input = {}) {
    switch (name) {
      case "cntxt_describe":
        return describe();
      case "cntxt_list_public_sessions":
        return listPublicSessions();
      case "cntxt_inspect_session": {
        const slug = String(input.slug ?? input.session ?? "");
        return inspectSession(slug);
      }
      case "cntxt_resolve_route": {
        const key = String(input.key ?? input.route ?? "");
        const resolved = resolveCntxtRoute(siteBaseUrl, key);
        if (!resolved) return { ok: false, key, url: null };
        return { ok: true, key: resolved.key, url: resolved.url, label: resolved.label };
      }
      case "cntxt_list_knowledge_bases":
        return apiCall("/api/knowledge-bases");
      case "cntxt_create_knowledge_base":
        return apiCall("/api/knowledge-bases", {
          method: "POST",
          body: JSON.stringify({ name: String(input.name ?? "") })
        });
      case "cntxt_import_website": {
        const id = String(input.knowledgeBaseId ?? input.id ?? "");
        const created = await apiCall(`/api/knowledge-bases/${encodeURIComponent(id)}/sources/website`, {
          method: "POST",
          body: JSON.stringify({ url: String(input.url ?? "") })
        });
        const sourceId = created.source?.id;
        if (!sourceId) return created;
        let last = created;
        for (let i = 0; i < 4e3; i += 1) {
          last = await apiCall(
            `/api/knowledge-bases/${encodeURIComponent(id)}/sources/${encodeURIComponent(sourceId)}/crawl-step`,
            { method: "POST", body: "{}" }
          );
          if (last.done) break;
        }
        return last;
      }
      case "cntxt_start_file_session": {
        const start = globalThis.__cntxtStartFileSession;
        if (typeof start !== "function") {
          return { ok: false, error: "Open the record page to play an audio file." };
        }
        return start(String(input.audioUrl ?? input.url ?? ""));
      }
      case "cntxt_retrieve_knowledge":
        return apiCall("/api/knowledge/retrieve", {
          method: "POST",
          body: JSON.stringify({
            text: String(input.text ?? ""),
            knowledgeBaseIds: Array.isArray(input.knowledgeBaseIds) ? input.knowledgeBaseIds : []
          })
        });
      default:
        throw new Error(`unknown tool: ${name}`);
    }
  }
  return {
    version: CNTXT_AGENT_VERSION,
    siteBaseUrl,
    describe,
    listPublicSessions,
    inspectSession,
    resolveRoute,
    invokeTool
  };
}
var AGENT_TOOL_DEFINITIONS = [
  {
    name: "cntxt_describe",
    description: "Describe CNTXT capabilities, public routes, live sourcing behavior, and available agent tools.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    readOnly: true
  },
  {
    name: "cntxt_list_public_sessions",
    description: "List sessions published on the public hub (sessions.json manifest).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    readOnly: true
  },
  {
    name: "cntxt_inspect_session",
    description: "Load a public session by slug and return topic titles, claims, and cited facts with source URLs.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "Session folder slug, for example 1992-debate." }
      },
      required: ["slug"],
      additionalProperties: false
    },
    readOnly: true
  },
  {
    name: "cntxt_resolve_route",
    description: "Resolve a stable route key (landing, sessions_hub, record_live, demo_1992, app_sign_in, ...) to an absolute URL.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "Route key from cntxt_describe publicRoutes." }
      },
      required: ["key"],
      additionalProperties: false
    },
    readOnly: true
  },
  {
    name: "cntxt_list_knowledge_bases",
    description: "List the signed-in user's private knowledge bases.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    readOnly: true
  },
  {
    name: "cntxt_create_knowledge_base",
    description: "Create a named private knowledge base for the signed-in user.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Knowledge base name." } },
      required: ["name"],
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: "cntxt_import_website",
    description: "Import a website into a knowledge base by crawling same-site pages, then return included links and counts.",
    inputSchema: {
      type: "object",
      properties: {
        knowledgeBaseId: { type: "string" },
        url: { type: "string", description: "Public http or https website address." }
      },
      required: ["knowledgeBaseId", "url"],
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: "cntxt_start_file_session",
    description: "Start a record session by playing an audio file URL through the same live transcription path as the microphone.",
    inputSchema: {
      type: "object",
      properties: {
        audioUrl: { type: "string", description: "http or https URL of an mp3, wav, m4a, or opus file." }
      },
      required: ["audioUrl"],
      additionalProperties: false
    },
    readOnly: false
  },
  {
    name: "cntxt_retrieve_knowledge",
    description: "Retrieve cited passages from selected private knowledge bases for a spoken topic.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        knowledgeBaseIds: { type: "array", items: { type: "string" } }
      },
      required: ["text", "knowledgeBaseIds"],
      additionalProperties: false
    },
    readOnly: true
  }
];

// web/agent/webmcp-register.ts
function toolDescriptor(defn, invoke) {
  return {
    name: defn.name,
    description: defn.description,
    inputSchema: defn.inputSchema,
    execute: async (input) => invoke(defn.name, input ?? {})
  };
}
function registerCntxtWebMcpTools(invoke, options) {
  const surfaces = [];
  const tools = AGENT_TOOL_DEFINITIONS.map((d) => toolDescriptor(d, invoke));
  const doc = globalThis.document;
  const nav = globalThis.navigator;
  const win = globalThis;
  const modelHosts = [];
  if (doc?.modelContext) modelHosts.push(doc.modelContext);
  if (nav?.modelContext && nav.modelContext !== doc?.modelContext) {
    modelHosts.push(nav.modelContext);
  }
  for (const host of modelHosts) {
    if (typeof host.registerTool === "function") {
      for (const tool of tools) {
        host.registerTool(tool, options);
      }
      surfaces.push("modelContext.registerTool");
    } else if (typeof host.provideContext === "function") {
      host.provideContext({ tools });
      surfaces.push("modelContext.provideContext");
      break;
    }
  }
  if (win.toolManager && typeof win.toolManager.registerTool === "function") {
    for (const defn of AGENT_TOOL_DEFINITIONS) {
      const descriptor = toolDescriptor(defn, invoke);
      void win.toolManager.registerTool(
        {
          name: descriptor.name,
          naturalLanguageProperties: {
            title: descriptor.name,
            description: descriptor.description,
            inputSchema: descriptor.inputSchema,
            annotations: { effectHint: "none" }
          },
          execute: async (input) => descriptor.execute(input)
        },
        options
      );
    }
    surfaces.push("toolManager.registerTool");
  }
  return { surfaces };
}

// web/agent/browser.ts
var booted = false;
function initCntxtAgent(overrides) {
  if (booted && globalThis.window?.__cntxtAgent) {
    return globalThis.window.__cntxtAgent;
  }
  booted = true;
  const loc = globalThis.location;
  const canonical = globalThis.document?.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? null;
  const siteBaseUrl = overrides?.siteBaseUrl ?? detectSiteBaseFromLocation(loc.href, loc.pathname, canonical);
  const core = createCntxtAgent({
    siteBaseUrl,
    getApiContext: async () => {
      let apiBase = "";
      try {
        const configUrl = new URL("app/api-config.json", siteBaseUrl).href;
        const response = await fetch(configUrl, { cache: "no-store" });
        if (response.ok) {
          const config = await response.json();
          apiBase = String(config.apiBaseUrl ?? "").trim();
        }
      } catch {
        apiBase = "";
      }
      let token = null;
      try {
        token = apiBase ? localStorage.getItem(`cntxt_session_bearer:${apiBase.replace(/\/$/, "")}`) : null;
      } catch {
        token = null;
      }
      return { apiBase, token };
    }
  });
  const { surfaces } = registerCntxtWebMcpTools((name, input) => core.invokeTool(name, input));
  const facade = {
    version: core.version,
    siteBaseUrl: core.siteBaseUrl,
    webmcpSurfaces: surfaces,
    describe: () => core.describe(),
    listPublicSessions: () => core.listPublicSessions(),
    inspectSession: (slug) => core.inspectSession(slug),
    resolveRoute: (key) => core.resolveRoute(key),
    invokeTool: (name, input) => core.invokeTool(name, input ?? {})
  };
  if (globalThis.window) {
    globalThis.window.__cntxtAgent = facade;
  }
  return facade;
}
export {
  initCntxtAgent
};
