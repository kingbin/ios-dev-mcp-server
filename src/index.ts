#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { ServerTool } from "./tool.js";
import { deviceLifecycleTools } from "./tools/device-lifecycle.js";
import { appManagementTools } from "./tools/app-management.js";
import { screenInteractionTools, setTempDir } from "./tools/screen-interaction.js";
import { testingHelperTools } from "./tools/testing-helpers.js";
import { logsDebuggingTools } from "./tools/logs-debugging.js";
import { mediaContentTools } from "./tools/media-content.js";
import { keychainTools } from "./tools/keychain.js";
import { reactNativeTools } from "./tools/react-native.js";
import { metroTools } from "./tools/metro.js";
import { crashTools } from "./tools/crash.js";

const allTools: ServerTool[] = [
  ...deviceLifecycleTools,
  ...appManagementTools,
  ...screenInteractionTools,
  ...testingHelperTools,
  ...logsDebuggingTools,
  ...mediaContentTools,
  ...keychainTools,
  ...reactNativeTools,
  ...metroTools,
  ...crashTools,
];

const toolMap = new Map(allTools.map((t) => [t.name, t]));

const server = new Server(
  {
    name: "ios-simulator-mcp-server",
    version: "0.1.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: allTools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    })),
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const t = toolMap.get(name);

  if (!t) {
    return {
      content: [{ type: "text", text: `Unknown tool: ${name}` }],
      isError: true,
    };
  }

  try {
    const parsed = t._zodSchema.parse(args);
    return await t.fn(parsed);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: message }],
      isError: true,
    };
  }
});

async function main() {
  const tempDir = await mkdtemp(path.join(tmpdir(), "ios-sim-mcp-"));
  setTempDir(tempDir);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("iOS Simulator MCP Server running on stdio");
}

// Graceful cleanup on stdin close
process.stdin.on("close", () => {
  console.error("stdin closed, shutting down");
  process.exit(0);
});

main().catch((error) => {
  console.error("Server error:", error);
  process.exit(1);
});
