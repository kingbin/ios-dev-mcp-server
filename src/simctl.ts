import { execFile } from "node:child_process";

export interface SimctlResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface SimulatorInfo {
  udid: string;
  name: string;
  state: string;
  runtime: string;
  isAvailable: boolean;
}

export async function callSimctl(args: string[]): Promise<SimctlResult> {
  return new Promise((resolve) => {
    execFile("xcrun", ["simctl", ...args], { maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        stdout: stdout ?? "",
        stderr: stderr ?? "",
        exitCode: error?.code !== undefined ? (typeof error.code === "number" ? error.code : 1) : 0,
      });
    });
  });
}

export async function callSimctlSilent(args: string[]): Promise<string> {
  const result = await callSimctl(args);
  if (result.exitCode !== 0) {
    throw new Error(
      `xcrun simctl ${args.join(" ")} failed (exit ${result.exitCode}): ${result.stderr.trim()}`
    );
  }
  return result.stdout;
}

export async function callCommand(cmd: string, args: string[]): Promise<SimctlResult> {
  return new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        stdout: stdout ?? "",
        stderr: stderr ?? "",
        exitCode: error?.code !== undefined ? (typeof error.code === "number" ? error.code : 1) : 0,
      });
    });
  });
}

interface SimctlDeviceListJson {
  devices: Record<string, Array<{
    udid: string;
    name: string;
    state: string;
    isAvailable: boolean;
  }>>;
}

export async function getAllSimulators(): Promise<SimulatorInfo[]> {
  const result = await callSimctl(["list", "devices", "-j"]);
  if (result.exitCode !== 0) {
    throw new Error(`Failed to list simulators: ${result.stderr.trim()}`);
  }

  const json: SimctlDeviceListJson = JSON.parse(result.stdout);
  const sims: SimulatorInfo[] = [];

  for (const [runtime, devices] of Object.entries(json.devices)) {
    // Extract runtime name: "com.apple.CoreSimulator.SimRuntime.iOS-17-5" -> "iOS 17.5"
    const runtimeName = runtime
      .replace("com.apple.CoreSimulator.SimRuntime.", "")
      .replace(/-/g, " ")
      .replace(/(\w+)\s(\d+)\s(\d+)/, "$1 $2.$3");

    for (const device of devices) {
      sims.push({
        udid: device.udid,
        name: device.name,
        state: device.state,
        runtime: runtimeName,
        isAvailable: device.isAvailable,
      });
    }
  }

  return sims;
}

export async function getBootedSimulators(): Promise<SimulatorInfo[]> {
  const all = await getAllSimulators();
  return all.filter((s) => s.state === "Booted");
}

export async function resolveSimulator(udid?: string | null): Promise<string> {
  if (udid) return udid;

  const booted = await getBootedSimulators();

  if (booted.length === 1) return booted[0].udid;

  if (booted.length > 1) {
    const list = booted.map((s) => `  - ${s.name} (${s.udid})`).join("\n");
    throw new Error(
      `Multiple simulators are booted. Specify a udid:\n${list}\n\nUse the list_simulators tool to see all simulators.`
    );
  }

  throw new Error(
    "No booted simulator found. Use boot_simulator or open_simulator first."
  );
}
