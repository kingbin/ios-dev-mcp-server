import { spawn } from "node:child_process";
import path from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import { tool, textResult, errorResult, ServerTool } from "../tool.js";
import { callSimctl, callSimctlSilent, resolveSimulator } from "../simctl.js";

export const streamLogs = tool(
  {
    name: "stream_logs",
    description:
      "Streams system logs from the iOS Simulator for a specified duration. Can filter by process name or predicate. Returns the captured log output.",
    inputSchema: z.object({
      duration: z
        .number()
        .min(1)
        .max(60)
        .default(10)
        .describe("Duration in seconds to capture logs (max 60)."),
      process: z
        .string()
        .optional()
        .describe("Filter logs by process name (e.g. 'SpringBoard')."),
      predicate: z
        .string()
        .optional()
        .describe(
          "NSPredicate filter for log messages (e.g. 'eventMessage contains \"error\"')."
        ),
      level: z
        .enum(["default", "info", "debug"])
        .default("default")
        .describe("Minimum log level to capture."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ duration, process: processName, predicate, level, udid }) => {
    const resolved = await resolveSimulator(udid);

    const args = ["simctl", "spawn", resolved, "log", "stream", "--level", level];
    if (processName) args.push("--process", processName);
    if (predicate) args.push("--predicate", predicate);

    return new Promise((resolve) => {
      let output = "";
      const child = spawn("xcrun", args, {
        stdio: ["ignore", "pipe", "pipe"],
      });

      child.stdout.on("data", (d) => (output += d.toString()));
      child.stderr.on("data", (d) => (output += d.toString()));

      // Stop after duration
      const timeout = setTimeout(() => {
        child.kill("SIGTERM");
      }, duration * 1000);

      child.on("close", () => {
        clearTimeout(timeout);
        if (!output.trim()) {
          resolve(textResult("No log entries captured in the specified duration."));
        } else {
          // Truncate if too large
          const maxLen = 50000;
          const truncated =
            output.length > maxLen
              ? output.slice(0, maxLen) + `\n... (truncated, ${output.length} total chars)`
              : output;
          resolve(textResult(truncated));
        }
      });
    });
  }
);

export const diagnose = tool(
  {
    name: "diagnose",
    description:
      "Collects diagnostic information from the iOS Simulator, including crash logs and system state. Generates a diagnostic archive.",
    inputSchema: z.object({
      output_path: z
        .string()
        .optional()
        .describe("Directory to save the diagnostic archive. Defaults to ~/Downloads."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ output_path, udid }) => {
    const resolved = await resolveSimulator(udid);
    const outDir = output_path ?? path.join(homedir(), "Downloads");

    const result = await callSimctl([
      "diagnose",
      "-b",
      "--output", outDir,
      "--udid", resolved,
    ]);

    if (result.exitCode !== 0) {
      return errorResult(`Diagnose failed: ${result.stderr.trim()}`);
    }
    return textResult(
      `Diagnostic archive created in ${outDir}\n${result.stdout.trim()}`
    );
  }
);

export const getDeviceLogPath = tool(
  {
    name: "get_device_log_path",
    description:
      "Returns the file system path to an iOS Simulator's log directory. Useful for accessing crash logs and other diagnostic files directly.",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ udid }) => {
    const resolved = await resolveSimulator(udid);
    const logPath = path.join(
      homedir(),
      "Library/Logs/DiagnosticReports"
    );
    const deviceLogPath = path.join(
      homedir(),
      `Library/Developer/CoreSimulator/Devices/${resolved}/data/Library/Logs`
    );

    return textResult(
      `Simulator device logs: ${deviceLogPath}\nSystem diagnostic reports: ${logPath}`
    );
  }
);

export const logsDebuggingTools: ServerTool[] = [
  streamLogs,
  diagnose,
  getDeviceLogPath,
];
