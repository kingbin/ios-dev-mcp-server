import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import path from "node:path";
import { homedir } from "node:os";

export async function which(binary: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("which", [binary], (error, stdout) => {
      if (error || !stdout.trim()) {
        resolve(null);
      } else {
        resolve(stdout.trim());
      }
    });
  });
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export function ensureAbsolutePath(inputPath: string, fallbackDir?: string): string {
  // Expand ~/ to home directory
  if (inputPath.startsWith("~/")) {
    return path.join(homedir(), inputPath.slice(2));
  }

  // Already absolute
  if (path.isAbsolute(inputPath)) {
    return inputPath;
  }

  // Use env-specified default output dir, or provided fallback, or ~/Downloads
  const baseDir =
    process.env.IOS_SIMULATOR_MCP_DEFAULT_OUTPUT_DIR ??
    fallbackDir ??
    path.join(homedir(), "Downloads");

  return path.join(baseDir, inputPath);
}
