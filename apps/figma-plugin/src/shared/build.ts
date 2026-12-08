declare const __SNOWYSHOT_BUILD__: string | undefined;

/**
 * Identifies the build that produced this bundle. The plugin UI and main
 * thread are built together and compare ids on startup, so a stale cached
 * half cannot silently run against a newer one.
 */
export const buildId: string =
  typeof __SNOWYSHOT_BUILD__ === "string" ? __SNOWYSHOT_BUILD__ : "dev";
