import { z } from "zod";
import { tool, textResult, errorResult, ServerTool } from "../tool.js";
import { callSimctlSilent, resolveSimulator } from "../simctl.js";
import { fileExists, ensureAbsolutePath } from "../utils.js";

export const addRootCert = tool(
  {
    name: "add_root_cert",
    description:
      "Adds a root certificate to the iOS Simulator's trusted certificate store. Useful for testing with self-signed certificates or custom CAs.",
    inputSchema: z.object({
      cert_path: z
        .string()
        .describe("Path to the certificate file (.pem or .der format)."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ cert_path, udid }) => {
    const resolved = await resolveSimulator(udid);
    const absPath = ensureAbsolutePath(cert_path);

    if (!(await fileExists(absPath))) {
      return errorResult(`Certificate file not found: ${absPath}`);
    }

    await callSimctlSilent(["keychain", resolved, "add-root-cert", absPath]);
    return textResult(`Root certificate added from ${absPath}.`);
  }
);

export const resetKeychain = tool(
  {
    name: "reset_keychain",
    description:
      "Resets the iOS Simulator's keychain, removing all stored credentials, certificates, and keys.",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ udid }) => {
    const resolved = await resolveSimulator(udid);
    await callSimctlSilent(["keychain", resolved, "reset"]);
    return textResult("Keychain reset successfully.");
  }
);

export const keychainTools: ServerTool[] = [
  addRootCert,
  resetKeychain,
];
