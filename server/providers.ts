import type { PluginHandlerContext } from "@getpaseo/plugin/server";

type Paseo = PluginHandlerContext["paseo"];
// Account switchers set these names at session open. The launcher validates and grants them.
export const accountEnvironment: Record<string, string[]> = {
  claude: ["CLAUDE_CONFIG_DIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR"],
  codex: ["CODEX_HOME", "CODEX_SQLITE_HOME"],
};
export const launchError = (id: string, reason: string) => Object.assign(new Error(
  `Safehouse provider ${id}: ${reason}. Repair the reported problem and retry. When a workspace header is available, Disable automatic Safehouse there permits a separate ordinary launch.`,
), { name: "SafehouseLaunchError" });
export const unsupportedError = (id: string) => Object.assign(new Error(
  `${id} is not supported by Safehouse yet; disable automatic Safehouse to run it unsandboxed.`,
), { name: "SafehouseLaunchError" });
export async function providerLaunchSettings(paseo: Paseo, id: string) {
  const providers = (await paseo.config.get()).config.providers ?? {};
  const seen = new Set<string>();
  const envNames = new Set<string>();
  for (;;) {
    const config = providers[id];
    for (const name of Object.keys(config?.env ?? {})) envNames.add(name);
    const base = config?.extends;
    if (typeof base !== "string" || seen.has(id)) return { family: id, envNames: [...envNames] };
    seen.add(id);
    id = base;
  }
}
/**
 * What a provider on the launch-wrap route needs for its own sign-in and configuration.
 * Folders are relative to the user home. `enable` lists Safehouse optional features.
 * A provider without an entry gets only the workspace policy.
 */
export const wrapGrants: Record<string, { readWrite?: string[]; readOnly?: string[]; enable?: string[] }> = {
  // agy keeps state, logs and conversations in ANTIGRAVITY_HOME (default ~/.gemini/antigravity-cli),
  // reads config.json and mcp_config.json from ~/.gemini/config, and loads its sign-in token from the
  // macOS keychain. Safehouse has no agy profile, so the keychain integration is enabled here.
  antigravity: { readWrite: [".gemini/antigravity-cli"], readOnly: [".gemini/config"], enable: ["keychain"] },
};
/**
 * The host's provider snapshot entries, with host support for the launch-wrap hook.
 * A host without the hook has no `launchWrap` field or no snapshot call. A failed read gives no entries.
 */
export async function providerSnapshot(paseo: Paseo, cwd?: string) {
  const providers = paseo.providers as unknown as {
    snapshot?: (options?: { cwd?: string }) => Promise<{ entries?: { provider?: unknown; launchWrap?: unknown }[] }>;
  } | undefined;
  if (typeof providers?.snapshot !== "function") return [];
  try {
    const { entries } = await providers.snapshot(cwd ? { cwd } : undefined);
    return Array.isArray(entries) ? entries.flatMap((entry) =>
      typeof entry?.provider === "string" ? [{ provider: entry.provider, launchWrap: entry.launchWrap === true }] : []) : [];
  } catch { return []; }
}
export async function launchWrapProviders(paseo: Paseo, cwd?: string) {
  return new Set((await providerSnapshot(paseo, cwd)).flatMap((entry) => entry.launchWrap ? [entry.provider] : []));
}
export async function launchWrapSupported(paseo: Paseo, id: string, cwd: string) {
  return (await launchWrapProviders(paseo, cwd)).has(id);
}
