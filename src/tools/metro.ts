import { spawn } from "node:child_process";
import { z } from "zod";
import { tool, textResult, errorResult, ServerTool } from "../tool.js";
import { callCommand } from "../simctl.js";

const metroStart = tool(
  {
    name: "metro_start",
    description:
      "Start a Metro bundler instance on a specified port for a React Native project directory. Useful for running multiple simulators in parallel, each on its own Metro port.",
    inputSchema: z.object({
      project_dir: z
        .string()
        .describe("Absolute path to the React Native project directory"),
      port: z
        .number()
        .default(8081)
        .describe("Port for the Metro bundler (default 8081)"),
    }),
  },
  async ({ project_dir, port }) => {
    // Check if port is already in use
    const check = await callCommand("lsof", ["-i", `:${port}`, "-t"]);
    if (check.stdout.trim()) {
      return errorResult(
        `Port ${port} is already in use (PID: ${check.stdout.trim()}).`
      );
    }

    // Start Metro detached
    const child = spawn("npx", ["react-native", "start", "--port", String(port)], {
      cwd: project_dir,
      detached: true,
      stdio: "ignore",
    });
    child.unref();

    const spawnedPid = child.pid;

    // Wait briefly for Metro to start
    await new Promise((resolve) => setTimeout(resolve, 1000));

    // Verify it started
    const verify = await callCommand("lsof", ["-i", `:${port}`, "-t"]);
    if (!verify.stdout.trim()) {
      return errorResult(
        `Metro failed to start on port ${port}. Check the project directory and try again.`
      );
    }

    return textResult(
      `Metro bundler started on port ${port} (PID: ${spawnedPid ?? verify.stdout.trim().split("\n")[0]}).`
    );
  }
);

const metroStop = tool(
  {
    name: "metro_stop",
    description: "Stop a running Metro bundler instance by port number.",
    inputSchema: z.object({
      port: z
        .number()
        .default(8081)
        .describe("Port of the Metro bundler to stop (default 8081)"),
    }),
  },
  async ({ port }) => {
    // Find the PID on the port
    const result = await callCommand("lsof", ["-i", `:${port}`, "-t"]);
    const pid = result.stdout.trim();

    if (!pid) {
      return errorResult(`No Metro bundler found running on port ${port}.`);
    }

    // Kill the process
    await callCommand("kill", ["-SIGTERM", pid.split("\n")[0]]);

    return textResult(
      `Metro bundler on port ${port} (PID: ${pid.split("\n")[0]}) has been stopped.`
    );
  }
);

const metroStatus = tool(
  {
    name: "metro_status",
    description:
      "List all running Metro bundler instances with their ports and PIDs.",
    inputSchema: z.object({}),
  },
  async () => {
    const instances = new Map<string, string>(); // port -> pid

    // Check network connections for node LISTEN processes
    const result = await callCommand("lsof", ["-i", "-P", "-n"]);
    if (result.stdout.trim()) {
      const lines = result.stdout.trim().split("\n");
      for (const line of lines) {
        if (line.includes("node") && line.includes("LISTEN")) {
          const parts = line.split(/\s+/);
          const pid = parts[1];
          const nameCol = parts[8] ?? "";
          const portMatch = nameCol.match(/:(\d+)$/);
          if (pid && portMatch) {
            instances.set(portMatch[1], pid);
          }
        }
      }
    }

    // Also check common Metro ports 8081-8090 specifically
    for (let port = 8081; port <= 8090; port++) {
      const check = await callCommand("lsof", ["-i", `:${port}`, "-t"]);
      const pid = check.stdout.trim().split("\n")[0];
      if (pid) {
        instances.set(String(port), pid);
      }
    }

    if (instances.size === 0) {
      return textResult("No Metro instances running.");
    }

    const header = "PORT\tPID\tSTATUS";
    const rows = Array.from(instances.entries())
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([port, pid]) => `${port}\t${pid}\tLISTEN`);

    return textResult([header, ...rows].join("\n"));
  }
);

export const metroTools: ServerTool[] = [metroStart, metroStop, metroStatus];
