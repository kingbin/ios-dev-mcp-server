import { z } from "zod";
import path from "node:path";
import { readdir, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tool, textResult, errorResult, ServerTool } from "../tool.js";
import {
  callSimctl,
  callSimctlSilent,
  callCommand,
  resolveSimulator,
} from "../simctl.js";
import { fileExists, ensureAbsolutePath } from "../utils.js";
import { homedir } from "node:os";

export const installApp = tool(
  {
    name: "install_app",
    description:
      "Installs an app bundle (.app directory) on an iOS Simulator.",
    inputSchema: z.object({
      app_path: z
        .string()
        .describe("Absolute path to the .app bundle to install."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ app_path, udid }) => {
    const resolved = await resolveSimulator(udid);
    const absPath = ensureAbsolutePath(app_path);

    if (!(await fileExists(absPath))) {
      return errorResult(`App bundle not found: ${absPath}`);
    }

    await callSimctlSilent(["install", resolved, absPath]);
    return textResult(`Installed ${path.basename(absPath)} on simulator ${resolved}.`);
  }
);

export const uninstallApp = tool(
  {
    name: "uninstall_app",
    description: "Uninstalls an app from an iOS Simulator by bundle identifier.",
    inputSchema: z.object({
      bundle_id: z
        .string()
        .describe("The bundle identifier of the app to uninstall (e.g. 'com.example.app')."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ bundle_id, udid }) => {
    const resolved = await resolveSimulator(udid);
    await callSimctlSilent(["uninstall", resolved, bundle_id]);
    return textResult(`Uninstalled ${bundle_id} from simulator ${resolved}.`);
  }
);

export const launchApp = tool(
  {
    name: "launch_app",
    description:
      "Launches an app on an iOS Simulator by bundle identifier. Returns the process ID.",
    inputSchema: z.object({
      bundle_id: z
        .string()
        .describe("The bundle identifier of the app to launch."),
      terminate_running: z
        .boolean()
        .default(false)
        .describe("If true, terminate the app first if it's already running."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ bundle_id, terminate_running, udid }) => {
    const resolved = await resolveSimulator(udid);

    if (terminate_running) {
      await callSimctl(["terminate", resolved, bundle_id]);
    }

    const result = await callSimctl(["launch", resolved, bundle_id]);
    if (result.exitCode !== 0) {
      return errorResult(`Failed to launch ${bundle_id}: ${result.stderr.trim()}`);
    }

    // Output is like "com.example.app: 12345"
    const pidMatch = result.stdout.match(/:\s*(\d+)/);
    const pid = pidMatch ? pidMatch[1] : "unknown";

    return textResult(`Launched ${bundle_id} (PID: ${pid}) on simulator ${resolved}.`);
  }
);

export const terminateApp = tool(
  {
    name: "terminate_app",
    description: "Terminates a running app on an iOS Simulator.",
    inputSchema: z.object({
      bundle_id: z
        .string()
        .describe("The bundle identifier of the app to terminate."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ bundle_id, udid }) => {
    const resolved = await resolveSimulator(udid);
    const result = await callSimctl(["terminate", resolved, bundle_id]);
    if (result.exitCode !== 0) {
      return errorResult(`Failed to terminate ${bundle_id}: ${result.stderr.trim()}`);
    }
    return textResult(`Terminated ${bundle_id} on simulator ${resolved}.`);
  }
);

export const listApps = tool(
  {
    name: "list_apps",
    description:
      "Lists all installed apps on an iOS Simulator with their bundle identifiers and display names.",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ udid }) => {
    const resolved = await resolveSimulator(udid);
    const result = await callSimctl(["listapps", resolved]);
    if (result.exitCode !== 0) {
      return errorResult(`Failed to list apps: ${result.stderr.trim()}`);
    }
    return textResult(result.stdout);
  }
);

export const appInfo = tool(
  {
    name: "app_info",
    description:
      "Gets detailed information about an installed app on an iOS Simulator, including version, data container path, and more.",
    inputSchema: z.object({
      bundle_id: z
        .string()
        .describe("The bundle identifier of the app."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ bundle_id, udid }) => {
    const resolved = await resolveSimulator(udid);
    const result = await callSimctl(["appinfo", resolved, bundle_id]);
    if (result.exitCode !== 0) {
      return errorResult(`Failed to get app info for ${bundle_id}: ${result.stderr.trim()}`);
    }
    return textResult(result.stdout);
  }
);

export const getAppContainer = tool(
  {
    name: "get_app_container",
    description:
      "Gets the file system path to an app's container on an iOS Simulator. Can retrieve the app bundle, data directory, or shared group containers.",
    inputSchema: z.object({
      bundle_id: z
        .string()
        .describe("The bundle identifier of the app."),
      container_type: z
        .enum(["app", "data", "groups"])
        .default("app")
        .describe("Type of container to retrieve: 'app' (bundle), 'data' (sandbox), or 'groups' (shared group)."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ bundle_id, container_type, udid }) => {
    const resolved = await resolveSimulator(udid);
    const args = ["get_app_container", resolved, bundle_id];
    if (container_type !== "app") args.push(container_type);

    const result = await callSimctl(args);
    if (result.exitCode !== 0) {
      return errorResult(
        `Failed to get ${container_type} container for ${bundle_id}: ${result.stderr.trim()}`
      );
    }
    return textResult(result.stdout.trim());
  }
);

export const installFromArchive = tool(
  {
    name: "install_from_archive",
    description:
      "Installs an app from an Xcode archive (.xcarchive). Scans ~/Library/Developer/Xcode/Archives/ for the most recent archive, extracts the .app bundle, and installs it. Supports both simulator (via simctl) and physical device (via devicectl) targets.",
    inputSchema: z.object({
      date: z
        .string()
        .optional()
        .describe(
          "Archive date folder name (e.g. '2024-01-15'). If omitted, uses the most recent date."
        ),
      app_name: z
        .string()
        .default("FieldRoutes.app")
        .describe("Name of the .app bundle to look for inside the archive."),
      target: z
        .enum(["simulator", "device"])
        .default("simulator")
        .describe("Install target: 'simulator' uses simctl, 'device' uses devicectl."),
      udid: z
        .string()
        .optional()
        .describe(
          "For simulator target: simulator UDID (optional if only one booted). For device target: physical device UDID (optional if only one connected)."
        ),
    }),
  },
  async ({ date, app_name, target, udid }) => {
    const archivesDir = path.join(homedir(), "Library/Developer/Xcode/Archives");

    if (!(await fileExists(archivesDir))) {
      return errorResult(`Xcode archives directory not found: ${archivesDir}`);
    }

    // Find date folder
    let dateFolder: string;
    if (date) {
      dateFolder = date;
    } else {
      const entries = await readdir(archivesDir);
      const sorted = entries
        .filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e))
        .sort()
        .reverse();
      if (sorted.length === 0) {
        return errorResult("No archive date folders found.");
      }
      dateFolder = sorted[0];
    }

    const datePath = path.join(archivesDir, dateFolder);
    if (!(await fileExists(datePath))) {
      return errorResult(`Archive date folder not found: ${datePath}`);
    }

    // Find most recent .xcarchive
    const archiveEntries = await readdir(datePath);
    const xcarchives = archiveEntries
      .filter((e) => e.endsWith(".xcarchive"))
      .sort()
      .reverse();

    if (xcarchives.length === 0) {
      return errorResult(`No .xcarchive found in ${datePath}`);
    }

    const archivePath = path.join(datePath, xcarchives[0]);

    // Find the .app bundle inside Products/Applications/
    const productsPath = path.join(archivePath, "Products", "Applications");
    let appPath: string;

    if (await fileExists(path.join(productsPath, app_name))) {
      appPath = path.join(productsPath, app_name);
    } else {
      // Search deeper
      const findResult = await callCommand("find", [
        archivePath,
        "-name",
        app_name,
        "-maxdepth",
        "4",
        "-print",
        "-quit",
      ]);
      const found = findResult.stdout.trim();
      if (!found) {
        return errorResult(`No ${app_name} found in archive: ${archivePath}`);
      }
      appPath = found;
    }

    if (target === "simulator") {
      const resolved = await resolveSimulator(udid);

      // Copy to /tmp to avoid sandbox issues
      const tmpApp = `/tmp/${app_name}`;
      await callCommand("rm", ["-rf", tmpApp]);
      await callCommand("cp", ["-R", appPath, tmpApp]);

      try {
        await callSimctlSilent(["install", resolved, tmpApp]);
      } finally {
        await callCommand("rm", ["-rf", tmpApp]);
      }

      return textResult(
        `Installed ${app_name} from ${xcarchives[0]} on simulator ${resolved}.`
      );
    } else {
      // Physical device via devicectl
      let deviceId = udid;
      if (!deviceId) {
        // Find first connected device
        const listResult = await callCommand("xcrun", [
          "devicectl",
          "list",
          "devices",
        ]);
        const lines = listResult.stdout.split("\n");
        const deviceLine = lines.find(
          (l) =>
            !l.includes("unavailable") &&
            /[0-9A-Fa-f]{8}-/.test(l)
        );
        if (!deviceLine) {
          return errorResult(
            "No connected physical device found. Connect a device and try again."
          );
        }
        const match = deviceLine.match(
          /[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}/
        );
        if (!match) {
          return errorResult("Could not parse device UDID from devicectl output.");
        }
        deviceId = match[0];
      }

      // Copy to /tmp
      const tmpApp = `/tmp/${app_name}`;
      await callCommand("rm", ["-rf", tmpApp]);
      await callCommand("cp", ["-R", appPath, tmpApp]);

      try {
        const installResult = await callCommand("xcrun", [
          "devicectl",
          "device",
          "install",
          "app",
          "--device",
          deviceId,
          tmpApp,
        ]);
        if (installResult.exitCode !== 0) {
          return errorResult(
            `Failed to install on device ${deviceId}: ${installResult.stderr.trim()}`
          );
        }
      } finally {
        await callCommand("rm", ["-rf", tmpApp]);
      }

      return textResult(
        `Installed ${app_name} from ${xcarchives[0]} on device ${deviceId}.`
      );
    }
  }
);

export const appManagementTools: ServerTool[] = [
  installApp,
  uninstallApp,
  launchApp,
  terminateApp,
  listApps,
  appInfo,
  getAppContainer,
  installFromArchive,
];
