import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
// Namespace imports keep each test independent: a missing export fails that test, not the whole file.
import * as launch from "../server/launch";
import { atomicJson, hash, run } from "../server/policy";
import { prepareOpening, receiptPath, reload, routeCreation, setup, setWorkspaceRouting, status } from "../server/service";
import { launchMetadataKey } from "../shared/contracts";

// Optional: the built server of a Paseo host with the launch-wrap hook, to validate open results with its own schema.
const hostServer = process.env.PASEO_LAUNCH_WRAP_SERVER;
const host = hostServer
  ? await import(path.join(hostServer, "server/server/plugins/lifecycle/index.js")) as {
      validateBeforeResult(name: string, input: unknown, output: unknown): Promise<any>;
    }
  : null;
const routeKey = "paseo-safehouse.route";
const unsupported = (id: string) =>
  new RegExp(`^SafehouseLaunchError: ${id} is not supported by Safehouse yet; disable automatic Safehouse to run it unsandboxed\\.$`);
async function fixture(t: test.TestContext, snapshot?: () => Promise<unknown>, { setUp = true } = {}) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "safehouse-wrap-")));
  const previousHome = process.env.PASEO_HOME;
  process.env.PASEO_HOME = base;
  t.after(async () => {
    if (previousHome === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = previousHome;
    await fs.rm(base, { recursive: true, force: true });
  });
  const requirePlugin = (required: boolean) => atomicJson(path.join(base, "config.json"), {
    daemon: { listen: "127.0.0.1:45679" }, pluginsEnabled: true,
    plugins: { "paseo-safehouse": { path: base, enabled: true, required } },
  });
  await requirePlugin(true);
  const providers: Record<string, any> = {
    claude: { command: [process.execPath] }, codex: { command: [process.execPath] }, pi: { command: [process.execPath] },
  };
  const agents: { agent: { id: string; workspaceId: string; provider: string; title: string } }[] = [];
  const reloaded: string[] = [];
  const paseo = {
    workspaces: { ref: () => ({ refresh: async () => ({ workspaceDirectory: base }) }) },
    agents: {
      list: async () => ({ entries: agents }),
      ref: (id: string) => {
        const agent = agents.find((entry) => entry.agent.id === id)?.agent;
        return { workspaceId: agent?.workspaceId, refresh: async () => {}, current: () => agent, reload: async () => reloaded.push(id) };
      },
    },
    providers: { listModels: async () => ({ models: [{ id: "small", isDefault: true }] }), ...(snapshot ? { snapshot } : {}) },
    config: { get: async () => ({ config: { providers } }), patch: async (patch: any) => Object.assign(providers, patch.providers) },
  } as unknown as Parameters<typeof setup>[0];
  if (setUp) await setup(paseo);
  await fs.writeFile(path.join(base, ".safehouse"), "");
  const open = (agentId: string, provider: string, reason: string, metadata?: Record<string, unknown>) => ({
    agentId, workspaceId: "fixture", provider, cwd: base, reason, purpose: "interactive", title: null,
    labels: {}, tools: [], env: { FIXTURE_TOKEN_NAME: "value" }, mcpServers: {}, ...(metadata ? { metadata } : {}),
  }) as unknown as Parameters<typeof prepareOpening>[0];
  return { base, paseo, providers, agents, reloaded, open, requirePlugin };
}
// The snapshot shape of a host with the launch-wrap hook.
const supporting = async () => ({ entries: [
  { provider: "antigravity", status: "ready", launchWrap: true },
  { provider: "codex", status: "ready", launchWrap: true },
  { provider: "claude", status: "ready", launchWrap: true },
  { provider: "pi", status: "ready", launchWrap: true },
  { provider: "muse", status: "ready" },
] });

test("required Safehouse creates and opens built-in Codex through the hook", { skip: process.platform !== "darwin" }, async (t) => {
  const { base, paseo, providers, open, requirePlugin } = await fixture(t, supporting);
  const request = { config: { cwd: base, provider: "codex", model: "small" } };
  await requirePlugin(false);
  await assert.rejects(routeCreation(request as any, paseo), /paseo plugin require paseo-safehouse/);
  await requirePlugin(true);
  const routed = await routeCreation(request as any, paseo);
  assert.equal(routed.config.provider, "codex");
  assert.equal(routed.config.modeId, "full-access");
  assert.equal(providers["safehouse-codex"], undefined);
  const prepared = await prepareOpening(open("codex-fixture", "codex", "create", routed.metadata), paseo);
  assert.equal(prepared.wrap?.[0], "/bin/sh");
  assert.ok(prepared.env.SAFEHOUSE_WORKDIR);
});

test("hook wrapping passes configured provider environment names, including inherited names", { skip: process.platform !== "darwin" }, async (t) => {
  const { paseo, providers, open } = await fixture(t, async () => ({
    entries: [{ provider: "codex-custom", launchWrap: true }],
  }));
  providers["codex-custom"] = { extends: "codex", env: { CUSTOM_SETTING: "probe", PASEO_TOKEN: "fixture" } };
  providers.codex.env = { BASE_SETTING: "probe", NODE_OPTIONS: "--no-warnings" };
  const prepared = await prepareOpening(open("codex-custom", "codex-custom", "create", { [routeKey]: "wrap" }), paseo);
  const nameList = prepared.wrap?.[2]?.split(",") ?? [];
  for (const name of ["CUSTOM_SETTING", "BASE_SETTING", "CODEX_HOME", "FIXTURE_TOKEN_NAME"])
    assert.ok(nameList.includes(name), name);
  for (const name of ["PASEO_TOKEN", "NODE_OPTIONS"]) assert.ok(!nameList.includes(name), name);
});

test("an Off draft stays ordinary while an unsupported launch fails closed", { skip: process.platform !== "darwin" }, async (t) => {
  const { base, paseo, open } = await fixture(t, supporting);
  await assert.rejects(routeCreation({ config: { cwd: base, provider: "muse" } }, paseo), unsupported("muse"));
  const off = { config: { cwd: base, provider: "muse" }, metadata: { [launchMetadataKey]: false, [routeKey]: "wrap" } };
  const routed = await routeCreation(off, paseo);
  assert.deepEqual(routed.metadata, { [launchMetadataKey]: false });
  const request = open("ordinary", "muse", "create", routed.metadata);
  assert.equal(await prepareOpening(request, paseo), request);
});

test("a provider generated by Safehouse 0.5 is refused with removal guidance", { skip: process.platform !== "darwin" }, async (t) => {
  const { base, paseo, open } = await fixture(t, supporting);
  const guidance = /Remove it from the Paseo provider settings.*Fork in a new tab.*claude.*Safehouse On/;
  for (const metadata of [undefined, { [launchMetadataKey]: true }, { [launchMetadataKey]: false }])
    await assert.rejects(routeCreation({ config: { cwd: base, provider: "safehouse-claude" }, ...(metadata ? { metadata } : {}) }, paseo), guidance);
  await atomicJson(receiptPath("generated-with-receipt"), { agentId: "generated-with-receipt", provider: "safehouse-claude", cwd: base });
  for (const id of ["generated-without-receipt", "generated-with-receipt"])
    for (const reason of ["create", "resume", "refresh", "import"])
      await assert.rejects(prepareOpening(open(id, "safehouse-claude", reason), paseo), guidance);
});

test("a receipt left by a generated provider blocks every open without a route", { skip: process.platform !== "darwin" }, async (t) => {
  const { base, paseo, open } = await fixture(t, supporting);
  const id = "ordinary-after-generated";
  await atomicJson(receiptPath(id), { agentId: id, provider: "safehouse-claude", cwd: base });
  for (const reason of ["resume", "refresh", "import", "create"])
    await assert.rejects(prepareOpening(open(id, "claude", reason), paseo), /route record is missing/);
  const resume = open(id, "claude", "resume");
  const switchReceipt = path.join(base, "safehouse", "agents", `${hash(id)}.switch-${hash("claude")}.json`);
  await atomicJson(switchReceipt, { agentId: id, provider: "claude", cwd: base });
  await assert.rejects(prepareOpening(resume, paseo), /route record is missing/);
  await fs.unlink(switchReceipt);
  await assert.rejects(prepareOpening(open(id, "claude", "resume", { [routeKey]: "wrap" }), paseo), /route record is missing/);
  for (const provider of ["claude", "antigravity", "safehouse-", undefined]) {
    await atomicJson(receiptPath(id), { agentId: id, provider, cwd: base });
    await assert.rejects(prepareOpening(resume, paseo), /route record is missing/);
  }
});

test("a wrapped session keeps its route across reload, workspace Off and provider changes", { skip: process.platform !== "darwin" }, async (t) => {
  const { base, paseo, agents, open, reloaded, requirePlugin } = await fixture(t, supporting);
  const id = "switch-fixture";
  const input = { config: { cwd: base, provider: "antigravity" }, metadata: { retained: true } };
  const created = await routeCreation(input, paseo);
  assert.deepEqual(created.metadata, { retained: true, [routeKey]: "wrap" });
  assert.equal(created.config.provider, "antigravity");
  const prepared = await prepareOpening(open(id, "antigravity", "create", created.metadata), paseo);
  assert.equal(prepared.wrap?.[0], "/bin/sh");
  if (host) {
    const checked = await host.validateBeforeResult("agent.open.before", open(id, "antigravity", "create", created.metadata), prepared);
    assert.deepEqual(checked.wrap, prepared.wrap);
  }
  const agent = { id, provider: "antigravity", title: "fixture", workspaceId: "fixture" };
  agents.push({ agent });
  await setWorkspaceRouting(paseo, "fixture", false);
  const routeFile = path.join(base, "safehouse", "agents", `${hash(id)}.route.json`);
  const original = await fs.readFile(routeFile, "utf8");
  await assert.rejects(prepareOpening(open(id, "muse", "create"), paseo), /does not support launch wrapping/);
  assert.equal(await fs.readFile(routeFile, "utf8"), original);
  for (const provider of ["codex", "claude", "antigravity"]) {
    const target = await prepareOpening(open(id, provider, "create"), paseo);
    assert.equal(target.provider, provider);
    assert.ok(target.wrap);
    agent.provider = provider;
    assert.ok((await prepareOpening(open(id, provider, "resume"), paseo)).wrap);
  }
  await reload(paseo, "fixture", id);
  assert.deepEqual(reloaded, [id]);
  assert.equal((await status(paseo, "fixture")).agents[0]?.provider, "antigravity");
  await requirePlugin(false);
  await assert.rejects(prepareOpening(open(id, "antigravity", "resume"), paseo), /paseo plugin require paseo-safehouse/);
  assert.equal((await status(paseo, "fixture")).pluginRequired, false);
  await requirePlugin(true);
  await fs.writeFile(routeFile, "null");
  await assert.rejects(prepareOpening(open(id, "antigravity", "resume"), paseo), /route record is unreadable or invalid/);
  await fs.unlink(routeFile);
  await assert.rejects(prepareOpening(open(id, "antigravity", "resume"), paseo), /route record is missing/);
});

test("setup creates one hook launcher and leaves provider configuration untouched", { skip: process.platform !== "darwin" }, async (t) => {
  const { base, paseo, providers } = await fixture(t, supporting);
  assert.deepEqual(Object.keys(providers).sort(), ["claude", "codex", "pi"]);
  const installation = JSON.parse(await fs.readFile(path.join(base, "safehouse", "installation.json"), "utf8"));
  assert.equal(installation.launchMode, "hook");
  assert.equal(Object.hasOwn(installation, "entries"), false);
  assert.equal((await fs.readdir(path.dirname(installation.wrapLauncher))).length, 1);
  await setWorkspaceRouting(paseo, "fixture", true);
  assert.equal((await routeCreation({ config: { cwd: base, provider: "pi" } }, paseo)).config.provider, "pi");
});

test("the first sandboxed launch on a Required daemon with no record sets up launch wrapping", { skip: process.platform !== "darwin" }, async (t) => {
  const { base, paseo, open } = await fixture(t, supporting, { setUp: false });
  const saved = path.join(base, "safehouse", "installation.json");
  await assert.rejects(fs.access(saved), { code: "ENOENT" });
  const routed = await routeCreation({ config: { cwd: base, provider: "pi" } }, paseo);
  const prepared = await prepareOpening(open("first-launch", "pi", "create", routed.metadata), paseo);
  assert.equal(prepared.wrap?.[0], "/bin/sh");
  const installation = JSON.parse(await fs.readFile(saved, "utf8"));
  assert.equal(installation.launchMode, "hook");
  assert.equal(prepared.wrap?.[1], installation.wrapLauncher);
  await fs.access(installation.wrapLauncher);
  assert.equal((await status(paseo, "fixture")).configured, true);
});

test("a pre-0.6.0 record is replaced on the first sandboxed open", { skip: process.platform !== "darwin" }, async (t) => {
  const { base, paseo, open } = await fixture(t, supporting);
  const saved = path.join(base, "safehouse", "installation.json");
  const { launchMode: _, wrapLauncher: __, wrapProfiles: ___, ...older } = JSON.parse(await fs.readFile(saved, "utf8"));
  await atomicJson(saved, older);
  const routed = await routeCreation({ config: { cwd: base, provider: "pi" } }, paseo);
  const prepared = await prepareOpening(open("old-setup", "pi", "create", routed.metadata), paseo);
  const installation = JSON.parse(await fs.readFile(saved, "utf8"));
  assert.equal(installation.launchMode, "hook");
  assert.equal(prepared.wrap?.[1], installation.wrapLauncher);
});

test("the wrap launcher runs Safehouse around the literal harness argv in a prepared snapshot only", { skip: process.platform !== "darwin" }, async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "safehouse wrap ' $-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const capture = path.join(root, "capture.cjs");
  await fs.writeFile(capture, "console.log(JSON.stringify(process.argv.slice(2)))");
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const binary = path.join(root, "safehouse");
  await fs.writeFile(binary, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(capture)} "$@"\n`, { mode: 0o700 });
  const guard = path.join(root, "guard.sb"), profile = path.join(root, "provider.sb");
  const launcher = path.join(root, "wrap.sh");
  await fs.writeFile(launcher, launch.renderWrapLauncher({ root, binary, guard, features: ["keychain"] }));
  const snapshot = path.join(root, "snapshots", "one");
  await fs.mkdir(snapshot, { recursive: true });
  await fs.writeFile(path.join(snapshot, ".safehouse"), "");
  const harness = ["/bin/echo", "acp", "two words", "$(touch forbidden)"];
  const exec = (workdir: string, args: string[]) =>
    run("/bin/sh", [launcher, ...args], { cwd: root, env: { PATH: "/usr/bin:/bin", SAFEHOUSE_WORKDIR: workdir } });
  const argv = JSON.parse((await exec(snapshot, ["NAME_ONE,PASEO_HOME", profile, "keychain", "", ...harness])).stdout) as string[];
  const execProfile = argv[argv.indexOf("--append-profile", argv.indexOf(profile)) + 1];
  assert.equal(path.dirname(execProfile), snapshot);
  assert.deepEqual(argv, ["--env-pass=NAME_ONE,PASEO_HOME", "--enable=keychain", "--trust-workdir-config", "--append-profile", profile,
    "--append-profile", execProfile, "--append-profile", guard, "--", ...harness]);
  assert.equal(await fs.readFile(execProfile, "utf8"), '(deny file-write* (literal "/bin/echo") (literal "/bin/echo"))\n');
  await assert.rejects(fs.access(path.join(root, "forbidden")));
  // A bare command resolves through PATH; no provider profile and no features omit those arguments.
  const bare = JSON.parse((await exec(snapshot, ["PASEO_HOME", "", "", "", "echo", "x"])).stdout) as string[];
  assert.deepEqual(bare.slice(0, 2), ["--env-pass=PASEO_HOME", "--trust-workdir-config"]);
  assert.deepEqual(bare.slice(bare.indexOf("--")), ["--", "/bin/echo", "x"]);
  assert.equal(bare.some((arg) => arg === profile || arg.startsWith("--enable")), false);
  assert.equal(bare.at(bare.indexOf("--") - 1), guard);
  for (const [workdir, args, message] of [
    [path.join(root, "catalog"), ["PASEO_HOME", profile, "", "", ...harness], /prepared Safehouse snapshot is required/],
    [path.join(root, "snapshots", "missing"), ["PASEO_HOME", profile, "", "", ...harness], /prepared Safehouse snapshot is required/],
    [snapshot, ["BAD;NAME", profile, "", "", ...harness], /invalid environment names/],
    [snapshot, ["PASEO_HOME", "/tmp/other.sb", "", "", ...harness], /outside Safehouse state/],
    [snapshot, ["PASEO_HOME", profile, "docker", "", ...harness], /unsupported Safehouse features/],
    [snapshot, ["PASEO_HOME", profile, "keychain,docker", "", ...harness], /unsupported Safehouse features/],
    [snapshot, ["PASEO_HOME", "", "", "", "no-such-harness"], /command no-such-harness is unavailable/],
    [snapshot, ["PASEO_HOME", "", ""], /no command/],
  ] as const) {
    await assert.rejects(exec(workdir, [...args]), (error: any) =>
      error.code === 78 && message.test(error.stderr) && error.stdout === "");
  }
});
