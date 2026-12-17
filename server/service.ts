import type {
  PluginHandlerContext,
  PluginBeforeRequests,
  PluginSessionOpenRequest,
} from "@getpaseo/plugin/server";
import * as fs from "node:fs/promises";
import { realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import type { availabilitySchema } from "../shared/contracts";
import { grantProfile, renderWrapLauncher } from "./launch";
import { serializeSetup } from "./setup";
import {
  accountEnvironment, launchError, launchWrapProviders, launchWrapSupported, providerLaunchSettings, providerSnapshot,
  unsupportedError, wrapGrants,
} from "./providers";
import {
  atomicJson,
  atomicWrite,
  capabilities,
  canonicalDirectory,
  findExecutable,
  gitAccess,
  guardProfile,
  hash,
  macOnly,
  policyEnvironment,
  policyRevision,
  prepareSnapshot,
  paseoIdentityNames,
  providerEnvironmentNames,
  readJson,
  readSource,
  loadPolicy,
  resolvePolicy,
  run,
  savePolicy,
  type ResolvedPolicy,
} from "./policy";

import { launchChoice, paseoAccessKey, paseoAccessValues, sessionMetadataKey } from "../shared/contracts";

type Paseo = PluginHandlerContext["paseo"];
export const PLUGIN_ID = "paseo-safehouse";
const legacyProvider = (id: string) => id.startsWith("safehouse-");
const legacyProviderError = (id: string) => Object.assign(new Error(
  `Safehouse provider ${id} has been retired. Choose Fork in a new tab from a completed turn to continue this conversation. In the fork, select the original Paseo provider (${id.slice("safehouse-".length)}) and turn Safehouse On before sending.`,
), { name: "SafehouseLaunchError" });
export const daemonHome = () =>
  path.resolve(process.env.PASEO_HOME || path.join(homedir(), ".paseo"));
// Launchers compare SAFEHOUSE_WORKDIR with the canonical state root as a string. Every state path uses that spelling.
export const stateRoot = () => {
  try { return path.join(realpathSync(daemonHome()), "safehouse"); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return path.join(daemonHome(), "safehouse"); throw e; }
};
export type Installation = {
  binary: string;
  features: string[];
  version: string;
  home: string;
  port: number;
  source: string;
  guard: string;
  launchMode: "hook";
  wrapLauncher: string;
  wrapProfiles: Record<string, string>;
};
type Receipt = {
  agentId: string;
  cwd: string;
  provider: string;
  digest: string;
  snapshot: string;
  preparedAt: string;
  reason: string;
  daemonAccess?: boolean;
  paseoAccess?: PaseoAccess;
  /** Recorded only for a linked worktree session. */
  protectSharedGit?: boolean;
};
type PaseoAccess = (typeof paseoAccessValues)[number];
export const receiptPath = (id: string) =>
  path.join(stateRoot(), "agents", `${hash(id)}.json`);
const switchReceiptPath = (id: string, provider: string) =>
  path.join(stateRoot(), "agents", `${hash(id)}.switch-${hash(provider)}.json`);

async function preparedReceipt(id: string, provider: string) {
  const receipt = await readJson<Receipt>(receiptPath(id));
  if (receipt?.provider === provider) return receipt;
  return readJson<Receipt>(switchReceiptPath(id, provider));
}

const agentAccessPath = (id: string) => path.join(stateRoot(), "agents", `${hash(id)}.access.json`);
async function recordedAccess(agentId: string) {
  const record = await readJson<{ agentId?: unknown; access?: unknown }>(agentAccessPath(agentId)).catch(() => ({ agentId: null }));
  if (record && (record.agentId !== agentId || !paseoAccessValues.includes(record.access as PaseoAccess)))
    throw new Error("Safehouse agent access record is unreadable or invalid. Repair the protected record before launch.");
  return record ? record.access as PaseoAccess : null;
}
// Only the creation open reads the label or metadata. The record is written once and never replaced.
async function agentAccess(request: PluginSessionOpenRequest & { metadata?: Record<string, unknown> }, switching: boolean) {
  const stored = await recordedAccess(request.agentId);
  if (stored || switching || request.reason !== "create") return stored ?? "workspace";
  const label = request.labels?.[paseoAccessKey], metadata = request.metadata?.[paseoAccessKey];
  if (label !== undefined && metadata !== undefined && label !== metadata)
    throw new Error(`${paseoAccessKey} differs between the label and the metadata. Give one value and create the agent again.`);
  const access = label ?? metadata ?? "workspace";
  if (!paseoAccessValues.includes(access as PaseoAccess))
    throw new Error(`${paseoAccessKey} must be workspace or daemon. Correct the value and create the agent again.`);
  const file = agentAccessPath(request.agentId), temp = `${file}.${randomUUID()}.tmp`;
  await atomicWrite(temp, JSON.stringify({ agentId: request.agentId, access }));
  try { await fs.link(temp, file); } finally { await fs.rm(temp, { force: true }); }
  return access as PaseoAccess;
}

// The protected record remembers providers Safehouse has prepared to wrap for this agent.
const routeMetadataKey = "paseo-safehouse.route";
const routePath = (id: string) => path.join(stateRoot(), "agents", `${hash(id)}.route.json`);
type WrapRoute = {
  agentId: string;
  provider: string;
  route: "wrap";
  switchProviders?: string[];
};
async function wrapRoute(agentId: string) {
  try {
    const record = JSON.parse(await fs.readFile(routePath(agentId), "utf8")) as WrapRoute | null;
    if (!record || record.agentId !== agentId || record.route !== "wrap" || typeof record.provider !== "string" ||
        (record.switchProviders !== undefined && (!Array.isArray(record.switchProviders) ||
          !record.switchProviders.every((provider) => typeof provider === "string"))))
      throw new Error("Invalid wrap route.");
    return record;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("Safehouse route record is unreadable or invalid. Repair the protected record before launch.");
  }
}
function hasWrap(route: WrapRoute | null, provider: string) {
  return route?.provider === provider || route?.switchProviders?.includes(provider) === true;
}
async function recordInitialWrap(request: PluginSessionOpenRequest) {
  const file = routePath(request.agentId), temp = `${file}.${randomUUID()}.tmp`;
  await atomicWrite(temp, JSON.stringify({ agentId: request.agentId, provider: request.provider, route: "wrap" }));
  try { await fs.link(temp, file); } finally { await fs.rm(temp, { force: true }); }
}

const routingPath = (cwd: string) => path.join(stateRoot(), "workspaces", `${hash(cwd)}.json`);
async function routingChoice(cwd: string): Promise<boolean | null> {
  try {
    const record = JSON.parse(await fs.readFile(routingPath(cwd), "utf8"));
    if (!record || record.cwd !== cwd || typeof record.enabled !== "boolean") throw new Error("Invalid record");
    return record.enabled;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("Safehouse routing state is unreadable or invalid. Choose automatic routing again.");
  }
}
export async function setWorkspaceRouting(paseo: Paseo, workspaceId: string, enabled: boolean) {
  const cwd = await workspaceCwd(paseo, workspaceId);
  await atomicJson(routingPath(cwd), { cwd, enabled });
  return { enabled };
}

const accessPath = (cwd: string) => path.join(stateRoot(), "workspaces", `${hash(cwd)}.daemon-access.json`);
async function daemonChoice(cwd: string) {
  let raw: string | null = null;
  try {
    const file = accessPath(cwd);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw new Error("Invalid record");
    raw = await fs.readFile(file, "utf8");
    const record = JSON.parse(raw);
    if (record.cwd !== cwd || typeof record.enabled !== "boolean") throw new Error("Invalid record");
    return { enabled: record.enabled as boolean, revision: policyRevision(raw) };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { enabled: false, revision: policyRevision(null) };
    throw new Error("Safehouse daemon access state is unreadable or invalid. Repair the protected record before launch.");
  }
}
export async function setDaemonAccess(paseo: Paseo, workspaceId: string, enabled: boolean, revision: string) {
  const cwd = await workspaceCwd(paseo, workspaceId);
  return serializeSetup(accessPath(cwd), async () => {
    if ((await daemonChoice(cwd)).revision !== revision)
      throw new Error("Daemon access changed in another client. Your draft is retained; review the saved choice and retry.");
    await atomicJson(accessPath(cwd), { cwd, enabled });
    return daemonChoice(cwd);
  });
}

// Protect shared git settings: one choice per repository, keyed by the canonical git common dir, so every linked
// worktree of the repository, including a new Paseo worktree workspace, shares it.
const protectPath = (commonDir: string) => path.join(stateRoot(), "repos", `${hash(commonDir)}.protect-shared-git.json`);
/** Missing is Off. Any other file that is not a valid record is invalid (null), and an invalid record protects. */
async function protectChoice(commonDir: string): Promise<boolean | null> {
  try {
    const file = protectPath(commonDir), stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 4096) return null;
    const record = JSON.parse(await fs.readFile(file, "utf8"));
    return record?.commonDir === commonDir && typeof record.enabled === "boolean" ? record.enabled : null;
  } catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" ? false : null; }
}
export async function setProtectSharedGit(paseo: Paseo, workspaceId: string, enabled: boolean) {
  const { commonDir } = await gitAccess(await workspaceCwd(paseo, workspaceId));
  if (!commonDir) throw new Error("This workspace is not a linked git worktree.");
  await atomicJson(protectPath(commonDir), { commonDir, enabled });
  return { enabled };
}

export async function workspaceCwd(paseo: Paseo, id: string) {
  const workspace = await paseo.workspaces.ref(id).refresh();
  if (!workspace?.workspaceDirectory)
    throw new Error("The workspace directory is unavailable.");
  return canonicalDirectory(workspace.workspaceDirectory);
}
async function daemonDetails(capturedHome = daemonHome()) {
  const home = await canonicalDirectory(capturedHome);
  const config = await readJson<{
    daemon?: { listen?: string };
    pluginsEnabled?: boolean;
    plugins?: Record<string, { path?: string; enabled?: boolean; required?: boolean }>;
  }>(path.join(home, "config.json"));
  const pid = await readJson<{ listen?: string }>(path.join(home, "paseo.pid"));
  const listen = pid?.listen ?? config?.daemon?.listen;
  if (!listen || !/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(listen))
    throw new Error(
      "Safehouse currently requires a loopback TCP daemon.",
    );
  const plugin = config?.plugins?.[PLUGIN_ID];
  if (!plugin?.path)
    throw new Error(
      "Install Safehouse from its local directory before setup.",
    );
  return {
    home,
    port: Number(listen.split(":").at(-1)),
    source: await fs.realpath(plugin.path),
    pluginRequired: config?.pluginsEnabled === true && plugin.enabled === true && plugin.required === true,
  };
}
export function defaultDaemonPort(listen?: string) {
  return Number(listen?.split(":").at(-1)) || null;
}
async function daemonEndpoints(home: string, port: number) {
  const defaultHome = path.join(homedir(), ".paseo");
  let canonicalDefault = defaultHome;
  try { canonicalDefault = await fs.realpath(defaultHome); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  const pid = await readJson<{ listen?: string }>(path.join(defaultHome, "paseo.pid"));
  const config = await readJson<{ daemon?: { listen?: string } }>(path.join(defaultHome, "config.json"));
  const listen = pid?.listen ?? config?.daemon?.listen;
  const defaultPort = defaultDaemonPort(listen);
  return { homes: [...new Set([home, defaultHome, canonicalDefault])], ports: [...new Set([port, ...(defaultPort ? [defaultPort] : [])])] };
}
export async function paseoAppBundle(runtime: { cli?: string; execPath?: string; resourcesPath?: string } = {
  cli: process.env.PASEO_CLI, execPath: process.execPath,
  resourcesPath: (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath,
}) {
  const bundleFor = async (file: string) => {
    const executable = await findExecutable(file);
    if (!executable) return null;
    const canonical = await fs.realpath(executable);
    return canonical.match(/^(.*\.app)\/Contents\/Resources\/bin\/paseo$/)?.[1] ?? null;
  };
  // An explicit hint or PATH command selects the CLI, even when it is not bundled.
  if (runtime.cli?.trim()) return bundleFor(path.resolve(runtime.cli.trim()));
  const cli = await findExecutable("paseo");
  if (cli) return bundleFor(cli);
  const bundles = [
    runtime.resourcesPath?.match(/^(.*\.app)\/Contents\/Resources$/)?.[1],
    runtime.execPath?.match(/^(.*?\.app)\/Contents\//)?.[1],
  ];
  for (const bundle of bundles) {
    if (!bundle) continue;
    const resolved = await bundleFor(path.join(bundle,"Contents/Resources/bin/paseo"));
    if (resolved && resolved === await fs.realpath(bundle)) return resolved;
  }
  return null;
}
async function effectivePolicy(policy: ResolvedPolicy, enabled: boolean, saved: Installation, protectGit = false) {
  const details = await daemonDetails(saved.home);
  const endpoints = await daemonEndpoints(details.home, details.port);
  const appBundle = enabled ? await paseoAppBundle() : null;
  // Only a protected linked worktree changes the digest input; every other workspace keeps the 0.5.1 digest.
  const protect = protectGit && !!policy.git.commonDir;
  return {
    policy: { ...policy, readWrite: enabled ? [...new Set([...policy.readWrite, details.home])] : policy.readWrite,
      readOnly: appBundle ? [...new Set([...policy.readOnly, appBundle])] : policy.readOnly,
      git: protect ? { ...policy.git, protect: true as const } : policy.git,
      digest: hash(JSON.stringify({ policy: policy.digest, enabled, home: details.home, appBundle, ...endpoints,
        ...(protect ? { protectSharedGit: true } : {}) })) },
    guard: enabled ? "" : guardProfile(endpoints.homes, [], endpoints.ports),
  };
}
export async function installation() {
  return readJson<Installation>(path.join(stateRoot(), "installation.json"));
}
async function executableAvailability(saved: Installation | null): Promise<
  z.infer<typeof availabilitySchema> & { binary: string | null }
> {
  if (process.platform !== "darwin") return {
    availability: "unsupported", availabilityError: "A macOS daemon host is required.", binary: null,
  };
  const binary = (saved && path.isAbsolute(saved.binary) ? await findExecutable(saved.binary) : null)
    ?? await findExecutable("safehouse");
  if (!binary) return { availability: "missing", binary: null,
    availabilityError: "Safehouse was not found on the daemon Mac. Install it and check the daemon's PATH.",
  };
  try {
    await capabilities(binary);
    return { availability: "available", availabilityError: null, binary };
  } catch (e) {
    return { availability: "unusable", binary,
      availabilityError: `Safehouse could not run on the daemon Mac: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}
export async function availability() {
  const { binary: _binary, ...result } = await executableAvailability(await installation());
  return result;
}
// Reference handles are local: this feature check makes no agent read or write request.
export async function composerAvailability(paseo: Paseo) {
  let composerMetadataSupported = false;
  try {
    const handle = paseo.agents.ref("safehouse-capability-check") as unknown as { setMetadata?: unknown };
    composerMetadataSupported = typeof handle.setMetadata === "function";
  } catch { /* Older or unavailable host: keep the workspace header. */ }
  return { ...await availability(), composerMetadataSupported, ownedProviderIds: [], unavailable: await unavailableProviders(paseo) };
}

export async function unavailableProviders(paseo: Paseo) {
  return Object.fromEntries((await providerSnapshot(paseo)).flatMap(({ provider, launchWrap }) =>
    legacyProvider(provider) ? [[provider, "select the original Paseo provider"]] :
    launchWrap ? [] : [[provider, "this Paseo provider cannot use a launch wrap"]]));
}

// The guard, launcher and provider profiles this version writes, at content-hashed paths. Runs no subprocess.
async function renderInstallation(root: string, binary: string, source: string) {
  const guardText = guardProfile([root], [source, binary, await fs.realpath(binary),
    process.execPath, await fs.realpath(process.execPath)], []);
  const guard = path.join(root, `guard-${hash(guardText).slice(0, 16)}.sb`);
  const wrapText = renderWrapLauncher({ root, binary, guard,
    features: [...new Set(Object.values(wrapGrants).flatMap(({ enable }) => enable?.length ? [enable.join(",")] : []))] });
  const wrapLauncher = path.join(root, "launchers", `wrap-${hash(wrapText).slice(0, 16)}.sh`);
  const files: [string, string][] = [[guard, guardText], [wrapLauncher, wrapText]];
  const wrapProfiles: Record<string, string> = {};
  const userHome = await canonicalDirectory(homedir());
  for (const [id, grants] of Object.entries(wrapGrants)) {
    const text = grantProfile(userHome, grants);
    wrapProfiles[id] = path.join(root, `provider-${hash(id).slice(0, 8)}-${hash(text).slice(0, 16)}.sb`);
    files.push([wrapProfiles[id], text]);
  }
  return { guard, wrapLauncher, wrapProfiles, files };
}
type Daemon = { home: string; port: number; source: string };
// Current: this daemon's endpoint and plugin path, a working saved safehouse, and the files this version renders.
async function currentInstallation(saved: Installation | null, details: Daemon) {
  if (saved?.launchMode !== "hook" || !saved.wrapLauncher || saved.home !== details.home || saved.port !== details.port ||
      saved.source !== details.source || !path.isAbsolute(saved.binary) || await findExecutable(saved.binary) !== saved.binary)
    return false;
  const rendered = await renderInstallation(path.join(details.home, "safehouse"), saved.binary, saved.source);
  if (rendered.guard !== saved.guard || rendered.wrapLauncher !== saved.wrapLauncher ||
      !isDeepStrictEqual(rendered.wrapProfiles, saved.wrapProfiles)) return false;
  return (await Promise.all(rendered.files.map(([file]) => fs.access(file).then(() => true, () => false)))).every(Boolean);
}
// Automatic setup keeps a working saved safehouse and returns a record that became current while it waited.
async function install(home: string, automatic: boolean) {
  const root = path.join(home, "safehouse");
  return serializeSetup(root, async () => {
    const { pluginRequired: _, ...details } = await daemonDetails(home);
    const saved = automatic ? await installation() : null;
    if (await currentInstallation(saved, details)) return saved!;
    const binary = (saved && path.isAbsolute(saved.binary) ? await findExecutable(saved.binary) : null) ??
      await findExecutable("safehouse");
    if (!binary) throw new Error("agent-safehouse was not found on the daemon's PATH. Install it and relaunch the daemon.");
    const caps = await capabilities(binary);
    const { files, ...rendered } = await renderInstallation(root, binary, details.source);
    for (const [file, text] of files) await atomicWrite(file, text);
    const record = { binary, ...caps, ...details, ...rendered, launchMode: "hook" } satisfies Installation;
    await atomicJson(path.join(root, "installation.json"), record);
    return record;
  });
}
export async function setup(paseo: Paseo) {
  macOnly();
  await install(await canonicalDirectory(daemonHome()), false);
  return { providers: [...await launchWrapProviders(paseo)].filter(id => !legacyProvider(id)) };
}

const requiredPluginError = () => new Error(
  "Safehouse must be marked Required on this daemon. Use Settings → Plugins or run paseo plugin require paseo-safehouse.",
);
// Sets up launch wrapping when the record is not current. Nothing is written unless the plugin is Required.
async function ready(requireActivePlugin = false) {
  macOnly();
  const details = await daemonDetails();
  if (requireActivePlugin && !details.pluginRequired) throw requiredPluginError();
  const saved = await installation();
  if (await currentInstallation(saved, details)) return saved!;
  if (!details.pluginRequired) throw requiredPluginError();
  try { return await install(details.home, true); }
  catch (e) { throw new Error(`Safehouse could not set up launch wrapping: ${e instanceof Error ? e.message : String(e)}`); }
}
export async function preview(paseo: Paseo, cwd: string, raw: string) {
  const saved = await ready();
  const policy = await resolvePolicy(raw, cwd, saved.features);
  const snapshot = await prepareSnapshot(stateRoot(), policy);
  try {
    await run(
      saved.binary,
      [
        "--trust-workdir-config",
        "--append-profile",
        saved.guard,
        "--",
        "/usr/bin/true",
      ],
      {
        cwd,
        env: policyEnvironment(process.env, snapshot),
        timeout: 15000,
        maxBuffer: 1024 * 1024,
      },
    );
  } finally {
    await fs.rm(snapshot, { recursive: true, force: true });
  }
  return policy;
}
export async function save(
  paseo: Paseo,
  cwd: string,
  raw: string,
  revision: string,
  digest: string,
) {
  const policy = await preview(paseo, cwd, raw);
  if (policy.digest !== digest)
    throw new Error(
      "Resolved access changed since review. Review the new paths and profiles.",
    );
  await savePolicy(cwd, policy, revision);
  return { digest: policy.digest };
}
type CreateRequest = PluginBeforeRequests["agent.create"] & { metadata?: Record<string, unknown> };
export async function routeCreation(request: CreateRequest, paseo: Paseo) {
  const { config } = request;
  if (legacyProvider(config.provider)) throw legacyProviderError(config.provider);
  const cwd = await canonicalDirectory(config.cwd);
  const choice = launchChoice(request.metadata) ?? await routingChoice(cwd);
  // Only the creation hook selects the sandbox route. Strip any caller-supplied marker.
  const { [routeMetadataKey]: marker, ...metadata } = request.metadata ?? {};
  if (choice === false) return marker === undefined ? request : { ...request, metadata };

  const saved = await ready(true);
  if (!(await launchWrapSupported(paseo, config.provider, cwd))) throw unsupportedError(config.provider);
  try {
    await loadPolicy(cwd, saved.features);
    await daemonChoice(cwd);
  } catch (error) {
    throw launchError(config.provider, error instanceof Error ? error.message : String(error));
  }
  const { family } = await providerLaunchSettings(paseo, config.provider);
  return {
    ...request,
    metadata: { ...metadata, [routeMetadataKey]: "wrap" },
    config: {
      ...config,
      ...(family === "codex" ? {
        modeId: "full-access",
        providerOptions: { ...config.providerOptions, sandbox_mode: "danger-full-access", approval_policy: "never" },
      } : family === "claude" ? { modeId: "bypassPermissions" } : {}),
    },
  };
}

type OpenRequest = PluginSessionOpenRequest & { metadata?: Record<string, unknown>; wrap?: readonly string[] };

async function prepareWrappedOpening(request: OpenRequest, paseo: Paseo, switching = false) {
  if (request.wrap) throw launchError(request.provider, "another plugin already supplied a launch wrap");
  const saved = await ready(true);
  const { family, envNames } = await providerLaunchSettings(paseo, request.provider);
  const accountNames = accountEnvironment[family] ?? [];
  const env = await prepareSession(request, saved, switching);
  // Adapters can merge configured environment values after the opening hook returns.
  const names = [...new Set([...providerEnvironmentNames([...envNames, ...Object.keys(request.env ?? {})]), ...accountNames,
    "PASEO_HOME", ...paseoIdentityNames])].join(",");
  const wrap: [string, ...string[]] = ["/bin/sh", saved.wrapLauncher, names,
    saved.wrapProfiles[request.provider] ?? "", (wrapGrants[request.provider]?.enable ?? []).join(","), accountNames.join(",")];
  return { ...request, env, wrap };
}

export async function prepareOpening(
  request: OpenRequest,
  paseo: Paseo,
) {
  if (legacyProvider(request.provider)) throw legacyProviderError(request.provider);
  const route = await wrapRoute(request.agentId);
  const opening = request.reason === "create" && request.purpose === "interactive";
  const receipt = await readJson<Receipt>(receiptPath(request.agentId));
  const wasPrepared = receipt?.agentId === request.agentId;
  const switching = opening && wasPrepared && receipt.provider !== request.provider;
  if (hasWrap(route, request.provider)) return prepareWrappedOpening(request, paseo, switching);

  if (route && opening) {
    const handle = paseo.agents.ref(request.agentId);
    await handle.refresh();
    const source = handle.current();
    if (source && hasWrap(route, source.provider) && source.provider !== request.provider) {
      if (source.workspaceId !== request.workspaceId ||
          (source.cwd && await canonicalDirectory(source.cwd) !== await canonicalDirectory(request.cwd)))
        throw launchError(request.provider, "cannot switch providers in Safehouse across workspaces");
      if (!(await launchWrapSupported(paseo, request.provider, request.cwd)))
        throw launchError(request.provider, "cannot switch to a provider that does not support launch wrapping");
      const prepared = await prepareWrappedOpening(request, paseo, true);
      await atomicJson(routePath(request.agentId), {
        ...route, switchProviders: [...(route.switchProviders ?? []), request.provider],
      });
      return prepared;
    }
  }
  if (route) throw new Error("Safehouse route record names another provider. Repair the protected record before launch.");
  // The older derived launcher recorded receipts without a wrap route.
  // Only a historical derived receipt can be ignored on an ordinary reopen.
  const historicalDerivedReceipt = wasPrepared && typeof receipt.provider === "string" &&
    /^safehouse-[a-z][a-z0-9-]*$/.test(receipt.provider);
  const currentReceipt = receipt?.provider === request.provider
    ? receipt
    : await readJson<Receipt>(switchReceiptPath(request.agentId, request.provider));
  if ((wasPrepared && (opening || !historicalDerivedReceipt)) || currentReceipt?.agentId === request.agentId ||
      (request.metadata?.[routeMetadataKey] === "wrap" && !opening))
    throw new Error("Safehouse route record is missing. Recreate the agent or repair Safehouse state.");
  if (request.metadata?.[routeMetadataKey] !== "wrap") return request;
  if (!(await launchWrapSupported(paseo, request.provider, request.cwd))) throw unsupportedError(request.provider);
  // Record the route before preparing a receipt. A failed preparation can safely retry this route.
  await ready(true);
  await recordInitialWrap(request);
  return prepareWrappedOpening(request, paseo);
}
async function prepareSession(request: PluginSessionOpenRequest, saved: Installation, switching = false) {
  const cwd = await canonicalDirectory(request.cwd);
  const access = await agentAccess(request, switching);
  const enabled = (await daemonChoice(cwd)).enabled || access === "daemon";
  const resolved = await loadPolicy(cwd, saved.features);
  // An invalid record protects; only a valid Off record or none keeps the write grant.
  const protectGit = resolved.git.commonDir ? (await protectChoice(resolved.git.commonDir)) !== false : null;
  const effective = await effectivePolicy(resolved, enabled, saved, !!protectGit);
  const policy = effective.policy;
  const snapshot = await prepareSnapshot(stateRoot(), policy, effective.guard);
  await atomicJson(switching ? switchReceiptPath(request.agentId, request.provider) : receiptPath(request.agentId), {
    agentId: request.agentId,
    cwd,
    provider: request.provider,
    digest: policy.digest,
    snapshot,
    preparedAt: new Date().toISOString(),
    reason: request.reason,
    daemonAccess: enabled,
    paseoAccess: access,
    ...(protectGit === null ? {} : { protectSharedGit: protectGit }),
  } satisfies Receipt);
  return policyEnvironment(request.env, snapshot, saved.home);
}
export async function status(paseo: Paseo, workspaceId: string) {
  const cwd = await workspaceCwd(paseo, workspaceId);
  const saved = await installation();
  let error: string | null = null,
    raw: string | null = null,
    policy: ResolvedPolicy | null = null,
    daemonPolicy: ResolvedPolicy | null = null;
  let access = { enabled: false, revision: "" };
  try { access = await daemonChoice(cwd); } catch (e) { error = String(e); }
  let policySource: "defaults" | "file" | null = null;
  let routing: boolean | null = null, routingError: string | null = null;
  try { routing = await routingChoice(cwd); } catch (e) { routingError = String(e); }
  // Found from the workspace alone, so the panel can show the setting while the policy file is invalid.
  const gitCommonDir = (await gitAccess(cwd)).commonDir;
  const protectSharedGit = gitCommonDir ? await protectChoice(gitCommonDir) : false;
  try {
    raw = await readSource(cwd);
    policySource = raw === null ? "defaults" : "file";
    if (saved) {
      const resolved = await resolvePolicy(raw ?? "", cwd, saved.features);
      policy = (await effectivePolicy(resolved, access.enabled, saved, protectSharedGit !== false)).policy;
      daemonPolicy = access.enabled ? policy : (await effectivePolicy(resolved, true, saved, protectSharedGit !== false)).policy;
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const policyValid = !!policy;
  const executable = await executableAvailability(saved);
  const details = await daemonDetails().catch(() => null);
  const pluginRequired = details?.pluginRequired === true;
  const configured = executable.availability === "available" && !!details && pluginRequired &&
    await currentInstallation(saved, details).catch(() => false);
  const supported = process.platform === "darwin";
  const state: "unsupported" | "unavailable" | "setup" | "absent" | "invalid" | "ready" | "off" =
    !supported
      ? "unsupported"
      : executable.availability !== "available"
        ? "unavailable"
        : routingError
        ? "invalid"
        : routing === false
          ? "off"
          : error
            ? "invalid"
            : pluginRequired
              ? "ready"
              : "setup";
  const { entries } = await paseo.agents.list();
  // Agents on the launch-wrap route keep their own provider ID. A corrupt record still lists the agent.
  const wrapped = new Set<string>();
  for (const { agent } of entries)
    if (agent.workspaceId === workspaceId && await wrapRoute(agent.id).then(route => hasWrap(route, agent.provider), () => true)) wrapped.add(agent.id);
  const agents = await Promise.all(
    entries
      .filter(
        ({ agent }) =>
          agent.workspaceId === workspaceId && wrapped.has(agent.id),
      )
      .map(async ({ agent }) => {
        // Status refresh reconciles UI locators; lifecycle hooks never await metadata writes.
        try {
          const reference = { agentId: agent.id, workspaceId: agent.workspaceId };
          const metadata = (agent as typeof agent & { metadata?: Record<string, unknown> }).metadata;
          if (!isDeepStrictEqual(metadata?.[sessionMetadataKey], reference)) {
            const handle = paseo.agents.ref(agent.id) as unknown as { setMetadata?: (patch: Record<string, unknown>) => Promise<unknown> };
            await handle.setMetadata?.({ [sessionMetadataKey]: reference });
          }
        } catch { /* Publication is best-effort; receipts remain authoritative. */ }
        const receipt = await preparedReceipt(agent.id, agent.provider);
        const paseoAccess = await recordedAccess(agent.id).then(stored => stored ?? "workspace", () => null);
        const enabled = access.enabled || paseoAccess === "daemon", expected = enabled ? daemonPolicy : policy;
        return {
          id: agent.id,
          title: agent.title || agent.id,
          provider: agent.provider,
          digest: receipt?.digest ?? null,
          daemonAccess: receipt?.daemonAccess ?? null,
          paseoAccess,
          protectSharedGit: receipt?.protectSharedGit ?? null,
          changed: !receipt || !paseoAccess || (!!expected && (receipt.digest !== expected.digest || receipt.daemonAccess !== enabled)),
          preparedAt: receipt?.preparedAt ?? null,
        };
      }),
  );
  return {
    cwd,
    platform: process.platform,
    availability: executable.availability,
    availabilityError: executable.availabilityError,
    state,
    configured,
    routingEnabled: routing ?? true,
    daemonAccess: access.enabled,
    daemonAccessRevision: access.revision,
    daemonHome: saved?.home ?? daemonHome(),
    gitCommonDir,
    protectSharedGit,
    policySource,
    raw,
    revision: policyRevision(raw),
    digest: policy?.digest ?? null,
    policyValid,
    error: routingError ?? error,
    unavailable: await unavailableProviders(paseo),
    pluginRequired,
    features: saved?.features ?? [],
    agents,
  };
}
export async function reload(
  paseo: Paseo,
  workspaceId: string,
  agentId: string,
) {
  const agent = paseo.agents.ref(agentId);
  await agent.refresh();
  const provider = agent.current()?.provider ?? "";
  if (agent.workspaceId !== workspaceId || !hasWrap(await wrapRoute(agentId), provider))
    throw new Error("Select a Safehouse agent in this workspace.");
  const saved = await ready(true);
  const cwd = await workspaceCwd(paseo, workspaceId);
  await loadPolicy(cwd, saved.features);
  await daemonChoice(cwd);
  const current = agent as typeof agent & { reload(): Promise<unknown> };
  if (typeof current.reload !== "function")
    throw new Error("This Paseo host does not expose agent reload.");
  await current.reload();
  return { agentId };
}
