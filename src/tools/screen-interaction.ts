import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { z } from "zod";
import { tool, textResult, errorResult, imageResult, ServerTool } from "../tool.js";
import { callSimctl, callSimctlSilent, callCommand, resolveSimulator } from "../simctl.js";
import { callIdb, callIdbSilent, checkIdbAvailable } from "../idb.js";
import { ensureAbsolutePath } from "../utils.js";

let tempDir = "/tmp/ios-sim-mcp";

export function setTempDir(dir: string) {
  tempDir = dir;
}

export const screenshot = tool(
  {
    name: "screenshot",
    description:
      "Takes a screenshot of the iOS Simulator and saves it to the specified path.",
    inputSchema: z.object({
      output_path: z
        .string()
        .describe(
          "File path where the screenshot will be saved. If relative, uses IOS_SIMULATOR_MCP_DEFAULT_OUTPUT_DIR or ~/Downloads."
        ),
      type: z
        .enum(["png", "tiff", "bmp", "gif", "jpeg"])
        .default("png")
        .describe("Image format."),
      display: z
        .enum(["internal", "external"])
        .optional()
        .describe("Display to capture (internal or external)."),
      mask: z
        .enum(["ignored", "alpha", "black"])
        .optional()
        .describe("For non-rectangular displays, handle the mask by policy."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ output_path, type, display, mask, udid }) => {
    const resolved = await resolveSimulator(udid);
    const absPath = ensureAbsolutePath(output_path);

    const args = ["io", resolved, "screenshot"];
    if (type) args.push("--type", type);
    if (display) args.push("--display", display);
    if (mask) args.push("--mask", mask);
    args.push(absPath);

    await callSimctlSilent(args);
    return textResult(`Screenshot saved to ${absPath}`);
  }
);

export const uiView = tool(
  {
    name: "ui_view",
    description:
      "Gets a compressed screenshot of the iOS Simulator as a base64-encoded JPEG image for visual inspection. Uses sips for compression.",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ udid }) => {
    const resolved = await resolveSimulator(udid);
    const pngPath = path.join(tempDir, "ui_view.png");
    const jpegPath = path.join(tempDir, "ui_view.jpg");

    try {
      // Take screenshot as PNG
      await callSimctlSilent([
        "io",
        resolved,
        "screenshot",
        "--type",
        "png",
        pngPath,
      ]);

      // Convert to JPEG and resize using sips (macOS built-in)
      await callCommand("sips", [
        "-s",
        "format",
        "jpeg",
        "-s",
        "formatOptions",
        "60",
        "-Z",
        "800",
        pngPath,
        "--out",
        jpegPath,
      ]);

      const data = await readFile(jpegPath);
      return imageResult(data.toString("base64"), "image/jpeg");
    } finally {
      await rm(pngPath, { force: true });
      await rm(jpegPath, { force: true });
    }
  }
);

export const recordVideo = tool(
  {
    name: "record_video",
    description:
      "Starts recording a video of the iOS Simulator. The recording runs in the background until stop_recording is called.",
    inputSchema: z.object({
      output_path: z
        .string()
        .optional()
        .describe(
          "File path for the recording. If omitted, saves to default output dir."
        ),
      codec: z
        .enum(["h264", "hevc"])
        .default("hevc")
        .describe("Video codec to use."),
      display: z
        .enum(["internal", "external"])
        .optional()
        .describe("Display to capture."),
      mask: z
        .enum(["ignored", "alpha", "black"])
        .optional()
        .describe("For non-rectangular displays, handle the mask by policy."),
      force: z
        .boolean()
        .default(false)
        .describe("If true, overwrite existing file."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ output_path, codec, display, mask, force, udid }) => {
    const resolved = await resolveSimulator(udid);
    const absPath = ensureAbsolutePath(
      output_path ?? `sim_recording_${Date.now()}.mov`
    );

    const args = ["simctl", "io", resolved, "recordVideo"];
    args.push("--codec", codec);
    if (display) args.push("--display", display);
    if (mask) args.push("--mask", mask);
    if (force) args.push("--force");
    args.push(absPath);

    // Spawn detached recording process
    const child = spawn("xcrun", args, {
      detached: true,
      stdio: "ignore",
    });
    child.unref();

    return textResult(
      `Recording started. Output: ${absPath}\nUse stop_recording to stop.`
    );
  }
);

export const stopRecording = tool(
  {
    name: "stop_recording",
    description:
      "Stops the active simulator video recording by sending SIGINT to the simctl recordVideo process.",
    inputSchema: z.object({}),
  },
  async () => {
    // pkill sends SIGINT to simctl processes running recordVideo
    const result = await callCommand("pkill", [
      "-SIGINT",
      "-f",
      "simctl.*recordVideo",
    ]);
    if (result.exitCode !== 0 && result.exitCode !== 1) {
      return errorResult(
        "No active recording found or failed to stop recording."
      );
    }
    return textResult("Recording stopped.");
  }
);

export const uiDescribeAll = tool(
  {
    name: "ui_describe_all",
    description:
      "Describes accessibility information for the entire screen in the iOS Simulator. Requires idb (iOS Development Bridge) to be installed.",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ udid }) => {
    if (!(await checkIdbAvailable())) {
      return errorResult(
        "idb is not installed. Install with: brew install idb-companion && pip install fb-idb"
      );
    }
    const resolved = await resolveSimulator(udid);
    const output = await callIdbSilent(["ui", "describe-all", "--udid", resolved]);
    return textResult(output);
  }
);

export const uiTap = tool(
  {
    name: "ui_tap",
    description:
      "Taps on the screen at the given coordinates in the iOS Simulator. Requires idb.",
    inputSchema: z.object({
      x: z.number().describe("The x-coordinate to tap."),
      y: z.number().describe("The y-coordinate to tap."),
      duration: z
        .number()
        .optional()
        .describe("Press duration in seconds (for long press)."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ x, y, duration, udid }) => {
    if (!(await checkIdbAvailable())) {
      return errorResult(
        "idb is not installed. Install with: brew install idb-companion && pip install fb-idb"
      );
    }
    const resolved = await resolveSimulator(udid);
    const args = ["ui", "tap", String(x), String(y), "--udid", resolved];
    if (duration !== undefined) args.push("--duration", String(duration));

    await callIdbSilent(args);
    return textResult(`Tapped at (${x}, ${y})`);
  }
);

export const uiType = tool(
  {
    name: "ui_type",
    description:
      "Types text into the focused element in the iOS Simulator. Requires idb.",
    inputSchema: z.object({
      text: z.string().describe("Text to type."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ text, udid }) => {
    if (!(await checkIdbAvailable())) {
      return errorResult(
        "idb is not installed. Install with: brew install idb-companion && pip install fb-idb"
      );
    }
    const resolved = await resolveSimulator(udid);
    await callIdbSilent(["ui", "text", text, "--udid", resolved]);
    return textResult(`Typed: ${text}`);
  }
);

export const uiSwipe = tool(
  {
    name: "ui_swipe",
    description:
      "Swipes on the screen in the iOS Simulator from a start point to an end point. Requires idb.",
    inputSchema: z.object({
      x_start: z.number().describe("Starting x-coordinate."),
      y_start: z.number().describe("Starting y-coordinate."),
      x_end: z.number().describe("Ending x-coordinate."),
      y_end: z.number().describe("Ending y-coordinate."),
      delta: z
        .number()
        .default(1)
        .describe("The size of each step in the swipe."),
      duration: z
        .number()
        .optional()
        .describe("Swipe duration in seconds."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ x_start, y_start, x_end, y_end, delta, duration, udid }) => {
    if (!(await checkIdbAvailable())) {
      return errorResult(
        "idb is not installed. Install with: brew install idb-companion && pip install fb-idb"
      );
    }
    const resolved = await resolveSimulator(udid);
    const args = [
      "ui",
      "swipe",
      String(x_start),
      String(y_start),
      String(x_end),
      String(y_end),
      "--udid",
      resolved,
    ];
    if (delta !== 1) args.push("--delta", String(delta));
    if (duration !== undefined) args.push("--duration", String(duration));

    await callIdbSilent(args);
    return textResult(
      `Swiped from (${x_start}, ${y_start}) to (${x_end}, ${y_end})`
    );
  }
);

export const uiDescribePoint = tool(
  {
    name: "ui_describe_point",
    description:
      "Returns the accessibility element at given coordinates on the iOS Simulator's screen. Requires idb.",
    inputSchema: z.object({
      x: z.number().describe("The x-coordinate."),
      y: z.number().describe("The y-coordinate."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ x, y, udid }) => {
    if (!(await checkIdbAvailable())) {
      return errorResult(
        "idb is not installed. Install with: brew install idb-companion && pip install fb-idb"
      );
    }
    const resolved = await resolveSimulator(udid);
    const output = await callIdbSilent([
      "ui",
      "describe-point",
      String(x),
      String(y),
      "--udid",
      resolved,
    ]);
    return textResult(output);
  }
);

export const inputKeySend = tool(
  {
    name: "input_key_send",
    description:
      "Sends a hardware button press or keyboard shortcut to the iOS Simulator. Supports hardware buttons (via idb) like HOME, LOCK, SIRI, and keyboard shortcuts (via AppleScript) like Cmd+D, Cmd+R.",
    inputSchema: z.object({
      key: z
        .string()
        .describe(
          "The key or button to press. Hardware buttons: 'HOME', 'LOCK', 'SIDE_BUTTON', 'SIRI'. " +
          "Keyboard shortcuts: 'CMD+D', 'CMD+R', 'CMD+SHIFT+H' (format: modifier+key). " +
          "Single keys: 'RETURN', 'DELETE', 'ESCAPE', 'TAB', 'SPACE', 'UP', 'DOWN', 'LEFT', 'RIGHT'."
        ),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ key, udid }) => {
    const resolved = await resolveSimulator(udid);
    const upperKey = key.toUpperCase();

    // Hardware buttons via idb
    const hardwareButtons = new Set(["HOME", "LOCK", "SIDE_BUTTON", "SIRI"]);
    if (hardwareButtons.has(upperKey)) {
      if (!(await checkIdbAvailable())) {
        return errorResult(
          "idb is not installed (required for hardware buttons). Install with: brew install idb-companion && pip install fb-idb"
        );
      }
      await callIdbSilent(["ui", "button", upperKey, "--udid", resolved]);
      return textResult(`Pressed hardware button: ${upperKey}`);
    }

    // Keyboard shortcuts via AppleScript
    if (upperKey.includes("+")) {
      const parts = upperKey.split("+").map((p) => p.trim());
      const keyChar = parts[parts.length - 1].toLowerCase();
      const modifiers: string[] = [];

      for (const mod of parts.slice(0, -1)) {
        switch (mod) {
          case "CMD":
          case "COMMAND":
            modifiers.push("command down");
            break;
          case "SHIFT":
            modifiers.push("shift down");
            break;
          case "ALT":
          case "OPTION":
            modifiers.push("option down");
            break;
          case "CTRL":
          case "CONTROL":
            modifiers.push("control down");
            break;
        }
      }

      const modStr = modifiers.length > 0 ? ` using {${modifiers.join(", ")}}` : "";
      const result = await callCommand("osascript", [
        "-e",
        'tell application "Simulator" to activate',
        "-e",
        "delay 0.3",
        "-e",
        `tell application "System Events" to keystroke "${keyChar}"${modStr}`,
      ]);

      if (result.exitCode !== 0) {
        return errorResult(
          `Failed to send keystroke: ${result.stderr.trim()}. Ensure Simulator has Accessibility permissions.`
        );
      }

      return textResult(`Sent keyboard shortcut: ${key}`);
    }

    // Single special keys via AppleScript key codes
    const keyCodeMap: Record<string, number> = {
      RETURN: 36,
      DELETE: 51,
      ESCAPE: 53,
      TAB: 48,
      SPACE: 49,
      UP: 126,
      DOWN: 125,
      LEFT: 123,
      RIGHT: 124,
    };

    const keyCode = keyCodeMap[upperKey];
    if (keyCode !== undefined) {
      const result = await callCommand("osascript", [
        "-e",
        'tell application "Simulator" to activate',
        "-e",
        "delay 0.3",
        "-e",
        `tell application "System Events" to key code ${keyCode}`,
      ]);

      if (result.exitCode !== 0) {
        return errorResult(
          `Failed to send key: ${result.stderr.trim()}. Ensure Simulator has Accessibility permissions.`
        );
      }

      return textResult(`Sent key: ${upperKey}`);
    }

    return errorResult(
      `Unknown key: '${key}'. Use hardware buttons (HOME, LOCK, SIDE_BUTTON, SIRI), ` +
      `keyboard shortcuts (CMD+D, CMD+R), or special keys (RETURN, DELETE, ESCAPE, TAB, SPACE, UP, DOWN, LEFT, RIGHT).`
    );
  }
);

export const screenInteractionTools: ServerTool[] = [
  screenshot,
  uiView,
  recordVideo,
  stopRecording,
  uiDescribeAll,
  uiTap,
  uiType,
  uiSwipe,
  uiDescribePoint,
  inputKeySend,
];
