import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { atomicJson } from "../server/policy";
import { availability, prepareOpening, preview, routeCreation, setup, status } from "../server/service";

const darwin = { skip: process.platform !== "darwin" };
const required = /paseo plugin require paseo-safehouse/;
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";

// A daemon home, a workspace, a plugin source and a fixture safehouse that records each run.
async function fixture(t: test.TestContext, { pluginRequired = true } = {}) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "safehouse-auto-")));
  const home = path.join(dir, "home"), bin = path.join(dir, "bin"), cwd = path.join(dir, "workspace");
  const source = path.join(dir, "plugin"), log = path.join(dir, "safehouse.log");
  for (const folder of [home, bin, cwd, source]) await fs.mkdir(folder);
  const previous = { PASEO_HOME: process.env.PASEO_HOME, PATH: process.env.PATH };
  process.env.PASEO_HOME = home;
  process.env.PATH = bin;
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const safehouse = `#!/bin/sh\nprintf '%s\\n' "$*" >> ${quote(log)}\n` +
    `[ "$1" = --help ] && printf 'Safehouse fixture\\n--trust-workdir-config\\nSupported values: network\\n'\nexit 0\n`;
  const install = (folder: string) => fs.writeFile(path.join(folder, "safehouse"), safehouse, { mode: 0o700 });
  await install(bin);
  const configure = ({ port = 41790, plugin = source, isRequired = pluginRequired } = {}) =>
    atomicJson(path.join(home, "config.json"), {
      daemon: { listen: `127.0.0.1:${port}` }, pluginsEnabled: true,
      plugins: { "paseo-safehouse": { path: plugin, enabled: true, required: isRequired } },
    });
  await configure();
  const paseo = {
    workspaces: { ref: () => ({ refresh: async () => ({ workspaceDirectory: cwd }) }) },
    agents: { list: async () => ({ entries: [] }), ref: () => ({ refresh: async () => {}, current: () => undefined }) },
    providers: { snapshot: async () => ({ entries: [{ provider: "pi", launchWrap: true }] }) },
    config: { get: async () => ({ config: { providers: {} } }), patch: async () => { throw new Error("no provider writes"); } },
  } as unknown as Parameters<typeof setup>[0];
  const create = () => routeCreation({ config: { cwd, provider: "pi" } } as Parameters<typeof routeCreation>[0], paseo);
  const open = (agentId: string) => prepareOpening({
    agentId, workspaceId: "workspace", provider: "pi", cwd, reason: "create", purpose: "interactive", title: null,
    labels: {}, tools: [], env: {}, mcpServers: {}, metadata: { "paseo-safehouse.route": "wrap" },
  } as unknown as Parameters<typeof prepareOpening>[0], paseo);
  const root = path.join(home, "safehouse"), saved = path.join(root, "installation.json");
  const record = async () => JSON.parse(await fs.readFile(saved, "utf8"));
  const probes = async () => (await fs.readFile(log, "utf8").catch(() => "")).split("\n").filter((line) => line === "--help").length;
  // Every file and folder under the daemon home, with its bytes and modification time.
  const tree = async () => {
    const entries: Record<string, string> = {};
    for (const name of await fs.readdir(home, { recursive: true })) {
      const file = path.join(home, name), stat = await fs.stat(file);
      entries[name] = `${stat.mtimeMs}:${stat.isFile() ? await fs.readFile(file, "utf8") : "dir"}`;
    }
    return entries;
  };
  return { dir, home, bin, cwd, source, root, saved, paseo, configure, install, create, open, record, probes, tree };
}

for (const [name, change, expected] of [
  ["a changed daemon port", async (f) => { await f.configure({ port: 41791 }); }, { port: 41791 }],
  ["a changed plugin path", async (f) => {
    await fs.mkdir(path.join(f.dir, "plugin-moved"));
    await f.configure({ plugin: path.join(f.dir, "plugin-moved") });
  }, { source: "plugin-moved" }],
  ["a removed saved safehouse with another on PATH", async (f) => {
    const replacement = path.join(f.dir, "replacement");
    await fs.mkdir(replacement);
    await f.install(replacement);
    process.env.PATH = replacement;
    await fs.rm(path.join(f.bin, "safehouse"));
  }, { binary: "replacement/safehouse" }],
  ["a deleted launcher", async (f) => { await fs.rm((await f.record()).wrapLauncher); }, {}],
  ["a launcher from another version", async (f) => {
    const current = await f.record(), other = path.join(path.dirname(current.wrapLauncher), "wrap-0000000000000000.sh");
    await fs.copyFile(current.wrapLauncher, other);
    await atomicJson(f.saved, { ...current, wrapLauncher: other });
  }, {}],
] as [string, (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>, { port?: number; source?: string; binary?: string }][]) {
  test(`the next sandboxed launch rewrites a record with ${name}`, darwin, async (t) => {
    const f = await fixture(t);
    await setup(f.paseo);
    const before = await f.record();
    await change(f);
    await f.create();
    const prepared = await f.open("after-change");
    const after = await f.record();
    assert.equal(after.launchMode, "hook");
    assert.equal(after.port, expected.port ?? before.port);
    assert.equal(after.source, expected.source ? path.join(f.dir, expected.source) : before.source);
    assert.equal(after.binary, expected.binary ? path.join(f.dir, expected.binary) : before.binary);
    assert.equal(prepared.wrap?.[1], after.wrapLauncher);
    assert.notEqual(path.basename(after.wrapLauncher), "wrap-0000000000000000.sh");
    for (const file of [after.wrapLauncher, after.guard, ...Object.values(after.wrapProfiles) as string[]]) await fs.access(file);
  });
}

test("a launch on a current record rewrites no setup file and runs no probe", darwin, async (t) => {
  const f = await fixture(t);
  await setup(f.paseo);
  const saved = await f.record(), probes = await f.probes();
  const files = [f.saved, saved.wrapLauncher, saved.guard, ...Object.values(saved.wrapProfiles) as string[]];
  const snapshot = () => Promise.all(files.map(async (file) => [file, (await fs.stat(file)).mtimeMs, await fs.readFile(file, "utf8")]));
  const before = await snapshot();
  await f.create();
  await f.open("steady");
  assert.deepEqual(await snapshot(), before);
  assert.equal(await f.probes(), probes);
});

test("a setup failure fails closed and names its cause", darwin, async (t) => {
  const f = await fixture(t);
  await fs.rm(path.join(f.bin, "safehouse"));
  const cause = /could not set up launch wrapping: agent-safehouse was not found on the daemon's PATH/;
  await assert.rejects(f.create(), cause);
  await assert.rejects(f.open("no-safehouse"), cause);
  await assert.rejects(fs.access(f.saved), { code: "ENOENT" });
});

test("without Required, launches and preview are refused and write no setup state", darwin, async (t) => {
  const f = await fixture(t, { pluginRequired: false });
  await assert.rejects(f.create(), required);
  await assert.rejects(f.open("not-required"), required);
  await assert.rejects(preview(f.paseo, f.cwd, ""), required);
  const written = await fs.readdir(f.root, { recursive: true }).catch(() => [] as string[]);
  assert.deepEqual(written.filter((name) => /installation\.json$|launchers|\.sb$/.test(name)), []);
  assert.equal(await f.probes(), 0);
});

test("concurrent first launches set up once and share one launcher", darwin, async (t) => {
  const f = await fixture(t);
  const launches = await Promise.all(Array.from({ length: 8 }, (_, i) => i % 2 ? f.open(`agent-${i}`) : f.create()));
  const launchers = new Set(launches.flatMap((launch) => "wrap" in launch && launch.wrap ? [launch.wrap[1]] : []));
  assert.equal(launchers.size, 1);
  assert.deepEqual([...launchers], [(await f.record()).wrapLauncher]);
  assert.equal(await f.probes(), 1);
  assert.equal((await fs.readdir(path.join(f.root, "launchers"))).length, 1);
});

test("status and availability on a fresh daemon write nothing and report the next launch", darwin, async (t) => {
  const f = await fixture(t);
  const before = await f.tree();
  const fresh = await status(f.paseo, "workspace");
  assert.equal((await availability()).availability, "available");
  assert.deepEqual(await f.tree(), before);
  assert.equal(fresh.configured, false);
  assert.equal(fresh.state, "ready");
  await f.configure({ isRequired: false });
  assert.equal((await status(f.paseo, "workspace")).state, "setup");
});

test("preview on a fresh Required daemon sets up and returns the resolved policy", darwin, async (t) => {
  const f = await fixture(t);
  const policy = await preview(f.paseo, f.cwd, "");
  assert.ok(policy.digest);
  assert.equal((await f.record()).launchMode, "hook");
  assert.equal(await f.probes(), 1);
});
