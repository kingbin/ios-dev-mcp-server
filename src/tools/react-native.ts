import { z } from "zod";
import { tool, textResult, errorResult, ServerTool } from "../tool.js";
import { callCommand, resolveSimulator } from "../simctl.js";

export const rnOpenDevMenu = tool(
  {
    name: "rn_open_dev_menu",
    description:
      "Opens the React Native developer menu on the iOS Simulator by sending Cmd+D keystroke to the Simulator app. The Simulator app will be brought to the foreground.",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe(
          "Target simulator UDID. Optional if only one simulator is booted."
        ),
    }),
  },
  async ({ udid }) => {
    // Ensure a simulator is booted
    await resolveSimulator(udid);

    const result = await callCommand("osascript", [
      "-e",
      'tell application "Simulator" to activate',
      "-e",
      "delay 0.3",
      "-e",
      'tell application "System Events" to keystroke "d" using command down',
    ]);

    if (result.exitCode !== 0) {
      return errorResult(
        `Failed to open dev menu: ${result.stderr.trim()}. Ensure Simulator has Accessibility permissions in System Settings > Privacy & Security > Accessibility.`
      );
    }

    return textResult("React Native dev menu opened (sent Cmd+D to Simulator).");
  }
);

export const rnReload = tool(
  {
    name: "rn_reload",
    description:
      "Triggers a React Native reload on the iOS Simulator by sending Cmd+R keystroke to the Simulator app. The Simulator app will be brought to the foreground.",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe(
          "Target simulator UDID. Optional if only one simulator is booted."
        ),
    }),
  },
  async ({ udid }) => {
    await resolveSimulator(udid);

    const result = await callCommand("osascript", [
      "-e",
      'tell application "Simulator" to activate',
      "-e",
      "delay 0.3",
      "-e",
      'tell application "System Events" to keystroke "r" using command down',
    ]);

    if (result.exitCode !== 0) {
      return errorResult(
        `Failed to reload: ${result.stderr.trim()}. Ensure Simulator has Accessibility permissions in System Settings > Privacy & Security > Accessibility.`
      );
    }

    return textResult("React Native reload triggered (sent Cmd+R to Simulator).");
  }
);

export const reactNativeTools: ServerTool[] = [rnOpenDevMenu, rnReload];
