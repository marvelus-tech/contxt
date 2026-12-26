import {
  AGENT_TOOL_DEFINITIONS,
  type AgentToolDefinition,
} from "./cntxt-agent-core.js";

export type ToolExecutor = (
  name: string,
  input: Record<string, unknown>,
) => Promise<unknown>;

type RegisterToolArg = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (input: Record<string, unknown>, agent?: unknown) => Promise<unknown> | unknown;
};

type ModelContextHost = {
  registerTool?: (tool: RegisterToolArg, options?: { signal?: AbortSignal }) => void;
  unregisterTool?: (name: string) => void;
  provideContext?: (ctx: { tools: RegisterToolArg[] }) => void;
};

type ToolManagerHost = {
  registerTool?: (
    tool: {
      name: string;
      naturalLanguageProperties: {
        title?: string;
        description: string;
        inputSchema: Record<string, unknown>;
        outputSchema?: Record<string, unknown>;
        annotations?: { effectHint?: string };
      };
      execute: (input: Record<string, unknown>) => Promise<unknown>;
    },
    options?: { signal?: AbortSignal },
  ) => Promise<unknown> | unknown;
};

function toolDescriptor(defn: AgentToolDefinition, invoke: ToolExecutor): RegisterToolArg {
  return {
    name: defn.name,
    description: defn.description,
    inputSchema: defn.inputSchema,
    execute: async (input) => invoke(defn.name, input ?? {}),
  };
}

/** Register read-only discovery tools on every WebMCP surface exposed by the browser. */
export function registerCntxtWebMcpTools(
  invoke: ToolExecutor,
  options?: { signal?: AbortSignal },
): { surfaces: string[] } {
  const surfaces: string[] = [];
  const tools = AGENT_TOOL_DEFINITIONS.map((d) => toolDescriptor(d, invoke));

  const doc = globalThis.document as { modelContext?: ModelContextHost } | undefined;
  const nav = globalThis.navigator as { modelContext?: ModelContextHost } | undefined;
  const win = globalThis as {
    toolManager?: ToolManagerHost;
  };

  const modelHosts: ModelContextHost[] = [];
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
            annotations: { effectHint: "none" },
          },
          execute: async (input) => descriptor.execute(input),
        },
        options,
      );
    }
    surfaces.push("toolManager.registerTool");
  }

  return { surfaces };
}