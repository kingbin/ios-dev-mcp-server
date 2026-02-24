import { execFile } from "node:child_process";
import { which } from "./utils.js";

let idbPath: string | null | undefined = undefined; // undefined = not checked yet

export async function getIdbPath(): Promise<string | null> {
  if (idbPath !== undefined) return idbPath;

  // Check env override first
  const envPath = process.env.IOS_SIMULATOR_MCP_IDB_PATH;
  if (envPath) {
    idbPath = envPath;
    return idbPath;
  }

  // Search PATH for idb
  idbPath = await which("idb");
  return idbPath;
}

export async function checkIdbAvailable(): Promise<boolean> {
  const path = await getIdbPath();
  return path !== null;
}

export interface IdbResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export async function callIdb(args: string[]): Promise<IdbResult> {
  const idb = await getIdbPath();
  if (!idb) {
    throw new Error(
      "idb (iOS Development Bridge) is not installed or not on PATH. " +
      "Install it with: brew install idb-companion && pip install fb-idb " +
      "Or set IOS_SIMULATOR_MCP_IDB_PATH to the idb binary path."
    );
  }

  return new Promise((resolve) => {
    execFile(idb, args, { maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        stdout: stdout ?? "",
        stderr: stderr ?? "",
        exitCode: error?.code !== undefined ? (typeof error.code === "number" ? error.code : 1) : 0,
      });
    });
  });
}

export async function callIdbSilent(args: string[]): Promise<string> {
  const result = await callIdb(args);
  if (result.exitCode !== 0) {
    throw new Error(
      `idb ${args.join(" ")} failed (exit ${result.exitCode}): ${result.stderr.trim()}`
    );
  }
  return result.stdout;
}
