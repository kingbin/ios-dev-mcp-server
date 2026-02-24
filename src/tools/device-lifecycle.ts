import { z } from "zod";
import { tool, textResult, errorResult, ServerTool } from "../tool.js";
import {
  callSimctl,
  callSimctlSilent,
  callCommand,
  getAllSimulators,
  getBootedSimulators,
  resolveSimulator,
} from "../simctl.js";

export const getBootedSimId = tool(
  {
    name: "get_booted_sim_id",
    description:
      "Returns the UDID and name of the currently booted iOS Simulator. If multiple simulators are booted, returns all of them.",
    inputSchema: z.object({}),
  },
  async () => {
    const booted = await getBootedSimulators();
    if (booted.length === 0) {
      return errorResult(
        "No booted simulator found. Use boot_simulator or open_simulator first."
      );
    }
    const result = booted.map((s) => ({ udid: s.udid, name: s.name, runtime: s.runtime }));
    return textResult(JSON.stringify(result, null, 2));
  }
);

export const openSimulator = tool(
  {
    name: "open_simulator",
    description:
      "Opens the iOS Simulator application. If a simulator is already booted, it brings it to the foreground.",
    inputSchema: z.object({}),
  },
  async () => {
    const result = await callCommand("open", ["-a", "Simulator"]);
    if (result.exitCode !== 0) {
      return errorResult(`Failed to open Simulator: ${result.stderr.trim()}`);
    }
    return textResult("Simulator app opened.");
  }
);

export const listSimulators = tool(
  {
    name: "list_simulators",
    description:
      "Lists all available iOS Simulators with their name, UDID, state (Booted/Shutdown), and runtime. Optionally filter by state.",
    inputSchema: z.object({
      state: z
        .enum(["Booted", "Shutdown", "all"])
        .default("all")
        .describe("Filter simulators by state. 'all' returns all simulators."),
    }),
  },
  async ({ state }) => {
    const all = await getAllSimulators();
    const filtered =
      state === "all"
        ? all.filter((s) => s.isAvailable)
        : all.filter((s) => s.isAvailable && s.state === state);

    if (filtered.length === 0) {
      return errorResult(
        state === "all"
          ? "No available simulators found. Create one in Xcode or use create_simulator."
          : `No simulators in state '${state}'.`
      );
    }

    const result = filtered.map((s) => ({
      udid: s.udid,
      name: s.name,
      state: s.state,
      runtime: s.runtime,
    }));
    return textResult(JSON.stringify(result, null, 2));
  }
);

export const bootSimulator = tool(
  {
    name: "boot_simulator",
    description:
      "Boots an iOS Simulator by UDID. Also opens the Simulator app to display it.",
    inputSchema: z.object({
      udid: z
        .string()
        .describe(
          "The UDID of the simulator to boot. Use list_simulators to find available UDIDs."
        ),
    }),
  },
  async ({ udid }) => {
    const result = await callSimctl(["boot", udid]);
    if (result.exitCode !== 0) {
      const msg = result.stderr.trim();
      if (msg.includes("Unable to boot device in current state: Booted")) {
        return textResult(`Simulator ${udid} is already booted.`);
      }
      return errorResult(`Failed to boot simulator: ${msg}`);
    }

    // Open Simulator app to display the booted device
    await callCommand("open", ["-a", "Simulator"]);

    return textResult(`Simulator ${udid} booted and Simulator app opened.`);
  }
);

export const shutdownSimulator = tool(
  {
    name: "shutdown_simulator",
    description: "Shuts down a booted iOS Simulator by UDID.",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe(
          "The UDID of the simulator to shut down. If omitted, uses the only booted simulator."
        ),
    }),
  },
  async ({ udid }) => {
    const resolved = await resolveSimulator(udid);
    const result = await callSimctl(["shutdown", resolved]);
    if (result.exitCode !== 0) {
      return errorResult(`Failed to shutdown simulator: ${result.stderr.trim()}`);
    }
    return textResult(`Simulator ${resolved} shut down.`);
  }
);

export const createSimulator = tool(
  {
    name: "create_simulator",
    description:
      "Creates a new iOS Simulator with the specified name, device type, and optional runtime. Returns the new simulator's UDID.",
    inputSchema: z.object({
      name: z.string().describe("Name for the new simulator (e.g. 'My iPhone 15')"),
      device_type: z
        .string()
        .describe(
          "Device type identifier (e.g. 'iPhone 15', 'iPhone 15 Pro', 'iPad Air'). Use 'xcrun simctl list devicetypes' to see options."
        ),
      runtime: z
        .string()
        .optional()
        .describe(
          "Runtime identifier (e.g. 'iOS-17-5'). If omitted, uses the latest available runtime."
        ),
    }),
  },
  async ({ name, device_type, runtime }) => {
    const args = ["create", name, device_type];
    if (runtime) args.push(runtime);

    const result = await callSimctl(args);
    if (result.exitCode !== 0) {
      return errorResult(`Failed to create simulator: ${result.stderr.trim()}`);
    }

    const newUdid = result.stdout.trim();
    return textResult(`Created simulator '${name}' with UDID: ${newUdid}`);
  }
);

export const eraseSimulator = tool(
  {
    name: "erase_simulator",
    description:
      "Erases all content and settings from an iOS Simulator, restoring it to factory defaults. The simulator must be shut down first.",
    inputSchema: z.object({
      udid: z
        .string()
        .describe("The UDID of the simulator to erase."),
    }),
  },
  async ({ udid }) => {
    // Check if simulator is booted
    const booted = await getBootedSimulators();
    if (booted.some((s) => s.udid === udid)) {
      return errorResult(
        `Simulator ${udid} is currently booted. Shut it down first with shutdown_simulator.`
      );
    }

    const result = await callSimctl(["erase", udid]);
    if (result.exitCode !== 0) {
      return errorResult(`Failed to erase simulator: ${result.stderr.trim()}`);
    }
    return textResult(`Simulator ${udid} erased to factory defaults.`);
  }
);

export const deviceLifecycleTools: ServerTool[] = [
  getBootedSimId,
  openSimulator,
  listSimulators,
  bootSimulator,
  shutdownSimulator,
  createSimulator,
  eraseSimulator,
];
