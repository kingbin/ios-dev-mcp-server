import { spawn } from "node:child_process";
import { z } from "zod";
import { tool, textResult, errorResult, ServerTool } from "../tool.js";
import { callSimctlSilent, resolveSimulator } from "../simctl.js";
import { fileExists, ensureAbsolutePath } from "../utils.js";

export const addMedia = tool(
  {
    name: "add_media",
    description:
      "Adds photo or video files to the iOS Simulator's photo library. Supports PNG, JPEG, GIF, and video formats.",
    inputSchema: z.object({
      media_paths: z
        .array(z.string())
        .min(1)
        .describe("Array of file paths to add to the simulator's photo library."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ media_paths, udid }) => {
    const resolved = await resolveSimulator(udid);

    const absPaths: string[] = [];
    for (const p of media_paths) {
      const abs = ensureAbsolutePath(p);
      if (!(await fileExists(abs))) {
        return errorResult(`File not found: ${abs}`);
      }
      absPaths.push(abs);
    }

    await callSimctlSilent(["addmedia", resolved, ...absPaths]);
    return textResult(
      `Added ${absPaths.length} media file(s) to simulator photo library.`
    );
  }
);

export const clipboardCopy = tool(
  {
    name: "clipboard_copy",
    description:
      "Copies text to the iOS Simulator's clipboard (pasteboard).",
    inputSchema: z.object({
      text: z.string().describe("Text to copy to the clipboard."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ text, udid }) => {
    const resolved = await resolveSimulator(udid);

    // simctl pbcopy reads from stdin
    return new Promise((resolve) => {
      const child = spawn(
        "xcrun",
        ["simctl", "pbcopy", resolved],
        { stdio: ["pipe", "pipe", "pipe"] }
      );

      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d.toString()));

      child.on("close", (code) => {
        if (code !== 0) {
          resolve(errorResult(`Failed to copy to clipboard: ${stderr.trim()}`));
        } else {
          resolve(textResult("Text copied to simulator clipboard."));
        }
      });

      child.stdin.write(text);
      child.stdin.end();
    });
  }
);

export const clipboardPaste = tool(
  {
    name: "clipboard_paste",
    description:
      "Gets the current contents of the iOS Simulator's clipboard (pasteboard).",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ udid }) => {
    const resolved = await resolveSimulator(udid);
    const output = await callSimctlSilent(["pbpaste", resolved]);
    return textResult(output || "(clipboard is empty)");
  }
);

export const mediaContentTools: ServerTool[] = [
  addMedia,
  clipboardCopy,
  clipboardPaste,
];
