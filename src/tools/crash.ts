import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import { tool, textResult, errorResult, ServerTool } from "../tool.js";
import { resolveSimulator } from "../simctl.js";
import { fileExists } from "../utils.js";

interface CrashFile {
  name: string;
  path: string;
  mtime: Date;
}

async function findCrashFiles(directories: string[]): Promise<CrashFile[]> {
  const crashFiles: CrashFile[] = [];
  const crashExtensions = new Set([".crash", ".ips"]);

  for (const dir of directories) {
    if (!(await fileExists(dir))) continue;

    try {
      const entries = await readdir(dir);
      for (const entry of entries) {
        const ext = path.extname(entry).toLowerCase();
        if (!crashExtensions.has(ext)) continue;

        const fullPath = path.join(dir, entry);
        try {
          const stats = await stat(fullPath);
          crashFiles.push({
            name: entry,
            path: fullPath,
            mtime: stats.mtime,
          });
        } catch {
          // Skip files we can't stat
        }
      }
    } catch {
      // Skip directories we can't read
    }
  }

  // Sort by modification time, most recent first
  crashFiles.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
  return crashFiles;
}

export const logCrashDump = tool(
  {
    name: "log_crash_dump",
    description:
      "Retrieves recent crash reports from the iOS Simulator. Reads crash logs from ~/Library/Logs/DiagnosticReports/ and the simulator's device-specific crash directory. Returns the most recent crash reports.",
    inputSchema: z.object({
      lines: z
        .number()
        .int()
        .min(1)
        .max(5000)
        .default(500)
        .describe("Maximum number of lines to return from crash logs (default 500)."),
      count: z
        .number()
        .int()
        .min(1)
        .max(20)
        .default(3)
        .describe("Number of most recent crash files to include (default 3)."),
      udid: z
        .string()
        .optional()
        .describe(
          "Target simulator UDID. Optional if only one simulator is booted."
        ),
    }),
  },
  async ({ lines, count, udid }) => {
    const resolved = await resolveSimulator(udid);

    const crashDirs = [
      path.join(homedir(), "Library/Logs/DiagnosticReports"),
      path.join(
        homedir(),
        `Library/Developer/CoreSimulator/Devices/${resolved}/data/Library/Logs/CrashReporter`
      ),
    ];

    const crashFiles = await findCrashFiles(crashDirs);

    if (crashFiles.length === 0) {
      return textResult("No crash reports found.");
    }

    const outputParts: string[] = [];
    const filesToRead = crashFiles.slice(0, count);

    for (const file of filesToRead) {
      try {
        const content = await readFile(file.path, "utf-8");
        const fileLines = content.split("\n");
        const truncated =
          fileLines.length > lines
            ? fileLines.slice(0, lines).join("\n") +
              `\n... truncated (${fileLines.length} total lines)`
            : content;

        outputParts.push(
          `=== ${file.name} (${file.mtime.toISOString()}) ===\n${truncated}`
        );
      } catch {
        outputParts.push(`=== ${file.name} === (could not read file)`);
      }
    }

    return textResult(
      `Found ${crashFiles.length} crash report(s). Showing ${filesToRead.length} most recent:\n\n${outputParts.join("\n\n")}`
    );
  }
);

export const logCrashDumpForApp = tool(
  {
    name: "log_crash_dump_for_app",
    description:
      "Retrieves crash reports filtered to a specific app from the iOS Simulator. Searches crash logs for entries matching the given process name or bundle identifier.",
    inputSchema: z.object({
      app_identifier: z
        .string()
        .describe(
          "The process name or bundle identifier to filter crash logs for (e.g. 'FieldRoutes' or 'com.fieldroutes.app'). Matches against crash report filenames and content."
        ),
      lines: z
        .number()
        .int()
        .min(1)
        .max(5000)
        .default(500)
        .describe("Maximum number of lines to return per crash file (default 500)."),
      count: z
        .number()
        .int()
        .min(1)
        .max(20)
        .default(3)
        .describe("Number of most recent matching crash files to include (default 3)."),
      udid: z
        .string()
        .optional()
        .describe(
          "Target simulator UDID. Optional if only one simulator is booted."
        ),
    }),
  },
  async ({ app_identifier, lines, count, udid }) => {
    const resolved = await resolveSimulator(udid);

    const crashDirs = [
      path.join(homedir(), "Library/Logs/DiagnosticReports"),
      path.join(
        homedir(),
        `Library/Developer/CoreSimulator/Devices/${resolved}/data/Library/Logs/CrashReporter`
      ),
    ];

    const allFiles = await findCrashFiles(crashDirs);

    if (allFiles.length === 0) {
      return textResult("No crash reports found.");
    }

    // Filter by app identifier in filename first
    const searchTerm = app_identifier.toLowerCase();
    const matchingFiles: CrashFile[] = [];

    for (const file of allFiles) {
      // Check filename
      if (file.name.toLowerCase().includes(searchTerm)) {
        matchingFiles.push(file);
        continue;
      }

      // Check file content (first 50 lines for performance)
      try {
        const content = await readFile(file.path, "utf-8");
        const header = content.split("\n").slice(0, 50).join("\n").toLowerCase();
        if (header.includes(searchTerm)) {
          matchingFiles.push(file);
        }
      } catch {
        // Skip unreadable files
      }
    }

    if (matchingFiles.length === 0) {
      return textResult(
        `No crash reports found for '${app_identifier}'. Total crash reports available: ${allFiles.length}.`
      );
    }

    const outputParts: string[] = [];
    const filesToRead = matchingFiles.slice(0, count);

    for (const file of filesToRead) {
      try {
        const content = await readFile(file.path, "utf-8");
        const fileLines = content.split("\n");
        const truncated =
          fileLines.length > lines
            ? fileLines.slice(0, lines).join("\n") +
              `\n... truncated (${fileLines.length} total lines)`
            : content;

        outputParts.push(
          `=== ${file.name} (${file.mtime.toISOString()}) ===\n${truncated}`
        );
      } catch {
        outputParts.push(`=== ${file.name} === (could not read file)`);
      }
    }

    return textResult(
      `Found ${matchingFiles.length} crash report(s) for '${app_identifier}'. Showing ${filesToRead.length} most recent:\n\n${outputParts.join("\n\n")}`
    );
  }
);

export const crashTools: ServerTool[] = [logCrashDump, logCrashDumpForApp];
