import { z } from "zod";
import { spawn } from "node:child_process";
import { tool, textResult, errorResult, ServerTool } from "../tool.js";
import { callSimctl, callSimctlSilent, resolveSimulator } from "../simctl.js";

export const openUrl = tool(
  {
    name: "open_url",
    description:
      "Opens a URL in the iOS Simulator. Useful for testing deep links, universal links, and custom URL schemes.",
    inputSchema: z.object({
      url: z
        .string()
        .describe("The URL to open (e.g. 'https://example.com' or 'myapp://path')."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ url, udid }) => {
    const resolved = await resolveSimulator(udid);
    await callSimctlSilent(["openurl", resolved, url]);
    return textResult(`Opened URL: ${url}`);
  }
);

export const sendPushNotification = tool(
  {
    name: "send_push_notification",
    description:
      "Sends a push notification to an app on the iOS Simulator. The payload should be a valid APNs JSON payload.",
    inputSchema: z.object({
      bundle_id: z
        .string()
        .describe("The bundle identifier of the target app."),
      title: z.string().optional().describe("Notification title."),
      body: z.string().optional().describe("Notification body text."),
      badge: z.number().optional().describe("Badge number."),
      payload: z
        .string()
        .optional()
        .describe(
          "Full APNs JSON payload string. If provided, title/body/badge are ignored."
        ),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ bundle_id, title, body, badge, payload, udid }) => {
    const resolved = await resolveSimulator(udid);

    let jsonPayload: string;
    if (payload) {
      jsonPayload = payload;
    } else {
      const aps: Record<string, unknown> = {};
      const alert: Record<string, string> = {};
      if (title) alert.title = title;
      if (body) alert.body = body;
      if (Object.keys(alert).length > 0) aps.alert = alert;
      if (badge !== undefined) aps.badge = badge;
      jsonPayload = JSON.stringify({ aps });
    }

    // Pipe JSON payload to simctl push via stdin
    return new Promise((resolve) => {
      const child = spawn(
        "xcrun",
        ["simctl", "push", resolved, bundle_id, "-"],
        { stdio: ["pipe", "pipe", "pipe"] }
      );

      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d.toString()));
      child.stderr.on("data", (d) => (stderr += d.toString()));

      child.on("close", (code) => {
        if (code !== 0) {
          resolve(errorResult(`Failed to send push notification: ${stderr.trim()}`));
        } else {
          resolve(textResult(`Push notification sent to ${bundle_id}.`));
        }
      });

      child.stdin.write(jsonPayload);
      child.stdin.end();
    });
  }
);

export const setLocation = tool(
  {
    name: "set_location",
    description:
      "Sets the simulated GPS location of the iOS Simulator to the given latitude and longitude.",
    inputSchema: z.object({
      latitude: z.number().describe("Latitude value."),
      longitude: z.number().describe("Longitude value."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ latitude, longitude, udid }) => {
    const resolved = await resolveSimulator(udid);
    await callSimctlSilent([
      "location",
      resolved,
      "set",
      `${latitude},${longitude}`,
    ]);
    return textResult(`Location set to (${latitude}, ${longitude}).`);
  }
);

export const simulateRoute = tool(
  {
    name: "simulate_route",
    description:
      "Simulates GPS movement along a route of waypoints on the iOS Simulator. Interpolates between waypoints at the specified speed. Uses native simctl location start command with waypoint interpolation.",
    inputSchema: z.object({
      waypoints: z
        .array(
          z.object({
            latitude: z.number(),
            longitude: z.number(),
          })
        )
        .min(2)
        .describe("Array of waypoints to travel between. Minimum 2 points."),
      speed: z
        .number()
        .default(30)
        .describe("Speed in meters per second (default 30 m/s ≈ 67 mph)."),
      interval: z
        .number()
        .default(1)
        .describe("Update interval in seconds between location updates."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ waypoints, speed, interval, udid }) => {
    const resolved = await resolveSimulator(udid);

    // Build the waypoints as lat,lon pairs for the simctl location start command
    // simctl location <udid> start --speed <speed> --interval <interval> lat1,lon1 lat2,lon2 ...
    const waypointArgs = waypoints.map(
      (wp) => `${wp.latitude},${wp.longitude}`
    );

    const args = [
      "location",
      resolved,
      "start",
      "--speed",
      String(speed),
      "--interval",
      String(interval),
      ...waypointArgs,
    ];

    const result = await callSimctl(args);
    if (result.exitCode !== 0) {
      // Fallback: If the native waypoint command isn't supported, do manual interpolation
      return await manualRouteSimulation(resolved, waypoints, speed, interval);
    }

    return textResult(
      `Route simulation started with ${waypoints.length} waypoints at ${speed} m/s. Use clear_location to stop.`
    );
  }
);

async function manualRouteSimulation(
  udid: string,
  waypoints: Array<{ latitude: number; longitude: number }>,
  speed: number,
  interval: number
): Promise<ReturnType<typeof textResult>> {
  // Calculate total points needed based on distance and speed
  const points: Array<{ latitude: number; longitude: number }> = [];

  for (let i = 0; i < waypoints.length - 1; i++) {
    const start = waypoints[i];
    const end = waypoints[i + 1];

    // Approximate distance in meters using Haversine
    const R = 6371000;
    const dLat = ((end.latitude - start.latitude) * Math.PI) / 180;
    const dLon = ((end.longitude - start.longitude) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((start.latitude * Math.PI) / 180) *
        Math.cos((end.latitude * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const distance = R * c;

    const travelTime = distance / speed;
    const numSteps = Math.max(1, Math.ceil(travelTime / interval));

    for (let step = 0; step <= numSteps; step++) {
      const t = step / numSteps;
      points.push({
        latitude: start.latitude + (end.latitude - start.latitude) * t,
        longitude: start.longitude + (end.longitude - start.longitude) * t,
      });
    }
  }

  // Send location updates with intervals
  let sent = 0;
  for (const point of points) {
    await callSimctlSilent([
      "location",
      udid,
      "set",
      `${point.latitude},${point.longitude}`,
    ]);
    sent++;
    if (sent < points.length) {
      await new Promise((r) => setTimeout(r, interval * 1000));
    }
  }

  return textResult(
    `Route simulation complete. Sent ${sent} location updates across ${waypoints.length} waypoints.`
  );
}

export const clearLocation = tool(
  {
    name: "clear_location",
    description:
      "Clears any simulated GPS location from the iOS Simulator, reverting to default behavior. Also stops any active route simulation.",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ udid }) => {
    const resolved = await resolveSimulator(udid);

    // Stop any running route simulation
    await callSimctl(["location", resolved, "stop"]);
    // Clear the location
    await callSimctlSilent(["location", resolved, "clear"]);
    return textResult("Simulated location cleared.");
  }
);

export const managePrivacy = tool(
  {
    name: "manage_privacy",
    description:
      "Manages privacy permissions for an app on the iOS Simulator. Can grant, revoke, or reset permissions for services like location, photos, camera, etc.",
    inputSchema: z.object({
      action: z
        .enum(["grant", "revoke", "reset"])
        .describe("The privacy action to perform."),
      service: z
        .enum([
          "all",
          "calendar",
          "contacts-limited",
          "contacts",
          "location",
          "location-always",
          "photos-add",
          "photos",
          "media-library",
          "microphone",
          "motion",
          "reminders",
          "siri",
        ])
        .describe("The privacy service to manage."),
      bundle_id: z
        .string()
        .describe("The bundle identifier of the app."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ action, service, bundle_id, udid }) => {
    const resolved = await resolveSimulator(udid);
    await callSimctlSilent([
      "privacy",
      resolved,
      action,
      service,
      bundle_id,
    ]);
    return textResult(
      `Privacy: ${action} ${service} for ${bundle_id} on simulator ${resolved}.`
    );
  }
);

export const overrideStatusBar = tool(
  {
    name: "override_status_bar",
    description:
      "Overrides the status bar display on the iOS Simulator with custom values for time, battery, network, etc. Useful for consistent screenshots.",
    inputSchema: z.object({
      time: z
        .string()
        .optional()
        .describe("Status bar time string (e.g. '9:41')."),
      dataNetwork: z
        .enum(["wifi", "3g", "4g", "lte", "lte-a", "lte+", "5g", "5g+", "5g-uwb"])
        .optional()
        .describe("Cellular data network type."),
      wifiMode: z
        .enum(["searching", "failed", "active"])
        .optional()
        .describe("WiFi mode."),
      wifiBars: z
        .number()
        .min(0)
        .max(3)
        .optional()
        .describe("WiFi signal strength (0-3 bars)."),
      cellularMode: z
        .enum(["notSupported", "searching", "failed", "active"])
        .optional()
        .describe("Cellular mode."),
      cellularBars: z
        .number()
        .min(0)
        .max(4)
        .optional()
        .describe("Cellular signal strength (0-4 bars)."),
      batteryState: z
        .enum(["charging", "charged", "discharging"])
        .optional()
        .describe("Battery charge state."),
      batteryLevel: z
        .number()
        .min(0)
        .max(100)
        .optional()
        .describe("Battery level percentage (0-100)."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({
    time,
    dataNetwork,
    wifiMode,
    wifiBars,
    cellularMode,
    cellularBars,
    batteryState,
    batteryLevel,
    udid,
  }) => {
    const resolved = await resolveSimulator(udid);
    const args = ["status_bar", resolved, "override"];

    if (time) args.push("--time", time);
    if (dataNetwork) args.push("--dataNetwork", dataNetwork);
    if (wifiMode) args.push("--wifiMode", wifiMode);
    if (wifiBars !== undefined) args.push("--wifiBars", String(wifiBars));
    if (cellularMode) args.push("--cellularMode", cellularMode);
    if (cellularBars !== undefined) args.push("--cellularBars", String(cellularBars));
    if (batteryState) args.push("--batteryState", batteryState);
    if (batteryLevel !== undefined) args.push("--batteryLevel", String(batteryLevel));

    await callSimctlSilent(args);
    return textResult("Status bar overridden.");
  }
);

export const clearStatusBar = tool(
  {
    name: "clear_status_bar",
    description:
      "Clears any status bar overrides on the iOS Simulator, restoring the default status bar.",
    inputSchema: z.object({
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ udid }) => {
    const resolved = await resolveSimulator(udid);
    await callSimctlSilent(["status_bar", resolved, "clear"]);
    return textResult("Status bar restored to defaults.");
  }
);

export const setAppearance = tool(
  {
    name: "set_appearance",
    description:
      "Sets the iOS Simulator's UI appearance to light or dark mode.",
    inputSchema: z.object({
      appearance: z
        .enum(["light", "dark"])
        .describe("The appearance mode to set."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ appearance, udid }) => {
    const resolved = await resolveSimulator(udid);
    await callSimctlSilent(["ui", resolved, "appearance", appearance]);
    return textResult(`Appearance set to ${appearance} mode.`);
  }
);

export const setContentSize = tool(
  {
    name: "set_content_size",
    description:
      "Sets the Dynamic Type / preferred content size category on the iOS Simulator. Useful for testing how your app responds to different text size accessibility settings.",
    inputSchema: z.object({
      size: z
        .enum([
          "extra-small",
          "small",
          "medium",
          "large",
          "extra-large",
          "extra-extra-large",
          "extra-extra-extra-large",
          "accessibility-medium",
          "accessibility-large",
          "accessibility-extra-large",
          "accessibility-extra-extra-large",
          "accessibility-extra-extra-extra-large",
        ])
        .describe(
          "The content size category. 'large' is the system default. Categories prefixed with 'accessibility-' are the larger accessibility sizes."
        ),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ size, udid }) => {
    const resolved = await resolveSimulator(udid);
    const result = await callSimctl(["ui", resolved, "content_size", size]);
    if (result.exitCode !== 0) {
      return errorResult(`Failed to set content size: ${result.stderr.trim()}`);
    }
    return textResult(`Content size set to '${size}'.`);
  }
);

export const toggleAccessibility = tool(
  {
    name: "toggle_accessibility",
    description:
      "Enables or disables accessibility features on the iOS Simulator, such as Bold Text, Increase Contrast, Reduce Motion, or Reduce Transparency. Uses simctl spawn to write accessibility preferences.",
    inputSchema: z.object({
      feature: z
        .enum([
          "bold_text",
          "increase_contrast",
          "reduce_motion",
          "reduce_transparency",
        ])
        .describe("The accessibility feature to toggle."),
      enabled: z
        .boolean()
        .describe("Whether to enable (true) or disable (false) the feature."),
      udid: z
        .string()
        .optional()
        .describe("Target simulator UDID. Optional if only one simulator is booted."),
    }),
  },
  async ({ feature, enabled, udid }) => {
    const resolved = await resolveSimulator(udid);

    const prefMap: Record<string, { domain: string; key: string }> = {
      bold_text: {
        domain: "com.apple.Accessibility",
        key: "BoldTextEnabled",
      },
      increase_contrast: {
        domain: "com.apple.Accessibility",
        key: "DarkenSystemColors",
      },
      reduce_motion: {
        domain: "com.apple.Accessibility",
        key: "ReduceMotionEnabled",
      },
      reduce_transparency: {
        domain: "com.apple.Accessibility",
        key: "EnhancedBackgroundContrastEnabled",
      },
    };

    const pref = prefMap[feature];

    const result = await callSimctl([
      "spawn",
      resolved,
      "defaults",
      "write",
      pref.domain,
      pref.key,
      "-bool",
      enabled ? "true" : "false",
    ]);

    if (result.exitCode !== 0) {
      return errorResult(
        `Failed to toggle ${feature}: ${result.stderr.trim()}`
      );
    }

    // Notify the system of the change
    await callSimctl([
      "spawn",
      resolved,
      "notifyutil",
      "-p",
      "com.apple.accessibility.cache.app.ax",
    ]);

    return textResult(
      `${feature.replace(/_/g, " ")} ${enabled ? "enabled" : "disabled"}. Some changes may require restarting the app to take effect.`
    );
  }
);

export const testingHelperTools: ServerTool[] = [
  openUrl,
  sendPushNotification,
  setLocation,
  simulateRoute,
  clearLocation,
  managePrivacy,
  overrideStatusBar,
  clearStatusBar,
  setAppearance,
  setContentSize,
  toggleAccessibility,
];
