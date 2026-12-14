import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setup, status, prepareOpening, setDaemonAccess, receiptPath } from "../server/service";
import { hash } from "../server/policy";

// Paseo 0.15.3 recursively merges objects, replacing arrays and scalar values.
function merge(before: any, patch: any): any {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const next = { ...before };
  for (const [key, value] of Object.entries(patch)) next[key] = merge(next[key], value);
  return next;
}
async function fixture(t: any) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "safehouse-setup-")));
  const home = path.join(dir, "home"), bin = path.join(dir, "bin");
  await fs.mkdir(home); await fs.mkdir(bin);
  await fs.writeFile(path.join(home, "config.json"), JSON.stringify({
    daemon: { listen: "127.0.0.1:41789" }, pluginsEnabled: true,
    plugins: { "paseo-safehouse": { path: process.cwd(), enabled: true, required: true } },
  }));
  await fs.writeFile(path.join(bin, "safehouse"), "#!/bin/sh\nprintf 'Safehouse fixture\\n--trust-workdir-config\\nSupported values: network\\n'\n", { mode: 0o700 });
  await fs.writeFile(path.join(bin, "pi"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  const oldHome = process.env.PASEO_HOME, oldPath = process.env.PATH;
  process.env.PASEO_HOME = home; process.env.PATH = bin;
  t.after(async () => {
    if (oldHome === undefined) delete process.env.PASEO_HOME; else process.env.PASEO_HOME = oldHome;
    process.env.PATH = oldPath;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const configFile = path.join(dir, "providers.json");
  const initial = { providers: { pi: { paseoTools: { enabled: true }, env: { USER_OPTION: "kept" }, models: [{ id: "native", label: "Native" }] }, peer: { label: "Peer", extends: "pi", command: ["peer"] } }, plugins: { peer: { enabled: true } } };
  await fs.writeFile(configFile, JSON.stringify(initial));
  let patches = 0;
  const get = async () => JSON.parse(await fs.readFile(configFile, "utf8"));
  const host = { providers: { snapshot: async () => ({ entries: [{ provider: "pi", launchWrap: true }] }) }, config: {
    get: async () => ({ config: await get() }),
    patch: async (patch: any) => { patches++; await fs.writeFile(configFile, JSON.stringify(merge(await get(), patch))); },
  } } as unknown as Parameters<typeof setup>[0];
  return { dir, home, bin, host, get, initial, configFile, patches: () => patches, root: path.join(home, "safehouse") };
}

async function accessFixture(t: any) {
  const f = await fixture(t), listed: string[] = [];
  Object.assign(f.host, {
    workspaces: { ref: () => ({ refresh: async () => ({ workspaceDirectory: f.dir }) }) },
    agents: { ref: () => ({}), list: async () => ({ entries: listed.map(id => ({ agent: { id, title: id, provider: "pi", workspaceId: "workspace" } })) }) },
  });
  await setup(f.host);
  const open = (agentId: string, reason: string, labels: Record<string, string> = {}, metadata?: Record<string, unknown>) =>
    prepareOpening({ agentId, provider: "pi", cwd: f.dir, reason, workspaceId: "workspace", purpose: "interactive",
      title: null, labels, env: {}, tools: [], mcpServers: {}, metadata: { ...metadata, "paseo-safehouse.route": "wrap" } } as Parameters<typeof prepareOpening>[0], f.host);
  return { f, listed, open, receipt: async (id: string) => JSON.parse(await fs.readFile(receiptPath(id), "utf8")),
    record: (id: string) => path.join(f.root, "agents", `${hash(id)}.access.json`),
    workspaceRecord: path.join(f.root, "workspaces", `${hash(f.dir)}.daemon-access.json`) };
}
const accessKey = "paseo-safehouse.paseo-access";

test("per-agent paseo access is read once at creation and recorded", { skip: process.platform !== "darwin" }, async t => {
  const { f: { root: fixtureRoot }, open, receipt, record } = await accessFixture(t), key = accessKey;
  await open("label", "create", { [key]: "daemon" });
  await open("meta", "create", {}, { [key]: "daemon" });
  await open("both", "create", { [key]: "daemon" }, { [key]: "daemon" });
  await open("plain", "create");
  for (const [id, access] of [["label", "daemon"], ["meta", "daemon"], ["both", "daemon"], ["plain", "workspace"]]) {
    assert.equal((await receipt(id)).paseoAccess, access, id);
    assert.equal((await receipt(id)).daemonAccess, access === "daemon", id);
  }
  const recorded = await fs.readFile(record("label"), "utf8"), plainRecord = await fs.readFile(record("plain"), "utf8");
  for (const reason of ["resume", "refresh", "import", "create"]) {
    await open("label", reason, { [key]: "workspace" }, { [key]: "workspace" }); // no de-escalation
    assert.equal((await receipt("label")).paseoAccess, "daemon", reason);
    await open("plain", reason, { [key]: "daemon" }, { [key]: "daemon" }); // no escalation
    assert.equal((await receipt("plain")).paseoAccess, "workspace", reason);
    assert.equal((await receipt("plain")).daemonAccess, false, reason);
  }
  assert.equal(await fs.readFile(record("label"), "utf8"), recorded);
  assert.equal(await fs.readFile(record("plain"), "utf8"), plainRecord);
  for (const reason of ["resume", "refresh", "import"]) {
    await fs.writeFile(path.join(fixtureRoot, "agents", `${hash("legacy")}.route.json`),
      JSON.stringify({ agentId: "legacy", provider: "pi", route: "wrap" }));
    await open("legacy", reason, { [key]: "daemon" }, { [key]: "daemon" });
    assert.equal((await receipt("legacy")).paseoAccess, "workspace", reason);
    assert.equal((await receipt("legacy")).daemonAccess, false, reason);
  }
  await assert.rejects(fs.access(record("legacy")), { code: "ENOENT" });
  for (const contents of ["invalid", JSON.stringify({ agentId: "label", access: "tools" }), JSON.stringify({ agentId: "other", access: "daemon" })]) {
    await fs.writeFile(record("label"), contents);
    await assert.rejects(open("label", "resume"), /access record is unreadable or invalid/);
  }
  await fs.writeFile(record("label"), recorded);
  for (const [labels, metadata] of [[{ [key]: "tools" }], [{ [key]: "Daemon" }], [{}, { [key]: true }], [{ [key]: "daemon" }, { [key]: "workspace" }]] as const) {
    await assert.rejects(open("bad", "create", labels, metadata), /paseo-safehouse\.paseo-access/);
    await assert.rejects(fs.access(record("bad")), { code: "ENOENT" });
    await assert.rejects(fs.access(receiptPath("bad")), { code: "ENOENT" });
  }
});

test("per-agent daemon access grants only that agent while the workspace stays Off", { skip: process.platform !== "darwin" }, async t => {
  const { f, open, workspaceRecord } = await accessFixture(t);
  const snapshot = async (agentId: string, labels?: Record<string, string>) => {
    const dir = (await open(agentId, "create", labels)).env.SAFEHOUSE_WORKDIR;
    return { home: (await fs.readFile(path.join(dir, ".safehouse"), "utf8")).split("\n").includes(`add-dirs=${f.home}`),
      guard: await fs.access(path.join(dir, "daemon.sb")).then(() => true, () => false) };
  };
  assert.deepEqual(await snapshot("daemon", { [accessKey]: "daemon" }), { home: true, guard: false });
  assert.deepEqual(await snapshot("plain"), { home: false, guard: true });
  await assert.rejects(fs.access(workspaceRecord), { code: "ENOENT" });
});

test("status reports each agent's access against that agent's effective digest", { skip: process.platform !== "darwin" }, async t => {
  const { f, listed, open } = await accessFixture(t);
  await open("daemon", "create", { [accessKey]: "daemon" });
  await open("plain", "create");
  listed.push("daemon", "plain");
  const rows = async () => (await status(f.host, "workspace")).agents.map(a => [a.id, a.paseoAccess, a.daemonAccess, a.changed]);
  assert.deepEqual(await rows(), [["daemon", "daemon", true, false], ["plain", "workspace", false, false]]);
  await setDaemonAccess(f.host, "workspace", true, (await status(f.host, "workspace")).daemonAccessRevision);
  assert.deepEqual(await rows(), [["daemon", "daemon", true, false], ["plain", "workspace", false, true]]);
  await open("plain", "resume");
  assert.deepEqual(await rows(), [["daemon", "daemon", true, false], ["plain", "workspace", true, false]]);
});
