import test from "node:test";
import { z } from "zod";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { emptyPolicy, parsePolicy, renderPolicy } from "../shared/policy";
import {
  atomicJson,
  gitAccess,
  hash,
  macOnly,
  policyEnvironment,
  policyRevision,
  prepareSnapshot,
  readSource,
  loadPolicy,
  resolvePolicy,
  run,
  savePolicy,
  type ResolvedPolicy,
} from "../server/policy";
import {
  routeCreation,
  setWorkspaceRouting,
  setup,
  variant,
  prepareOpening,
  status,
  reload,
  preview,
  save,
} from "../server/service";

test("policy parser rejects unknown directives and preserves custom profile names", () => {
  assert.deepEqual(
    parsePolicy("enable=ssh,xcode\nappend-profile=speech.sb\n").enable,
    ["ssh", "xcode"],
  );
  assert.throws(() => parsePolicy("env-pass=SECRET"), /unsupported setting/);
  assert.throws(() => parsePolicy("enable="), /empty value/);
  assert.throws(() => macOnly("linux"), /macOS/);
});
test("session policy masks inherited policy and daemon controls", () => {
  const env = policyEnvironment(
    {
      SAFEHOUSE_ADD_DIRS: "/",
      SAFEHOUSE_ENV_PASS: "PASEO_TOKEN",
      PASEO_TOKEN: "secret",
      NODE_OPTIONS: "--import=bad",
      PATH: "/usr/bin",
    },
    "/protected/snapshot",
  );
  assert.equal(env.SAFEHOUSE_ADD_DIRS, "");
  assert.equal(env.PASEO_TOKEN, "");
  assert.equal(env.NODE_OPTIONS, "");
  assert.equal(env.SAFEHOUSE_WORKDIR, "/protected/snapshot");
  assert.equal(env.PATH, "/usr/bin");
});
test("existing policies authorize launch and snapshots preserve their captured bytes", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "safehouse-policy-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, "workspace"),
    root = path.join(dir, "state");
  await fs.mkdir(cwd);
  const canonical = await fs.realpath(cwd);
  const profile = path.join(cwd, "speech.sb");
  await fs.writeFile(profile, "; reviewed profile\n");
  const raw = "append-profile=speech.sb\n";
  const policy = await resolvePolicy(raw, cwd, []);
  await fs.writeFile(path.join(cwd, ".safehouse"), raw);
  assert.equal((await loadPolicy(canonical, [])).digest, policy.digest);
  const snapshot = await prepareSnapshot(root, policy);
  assert.match(
    await fs.readFile(path.join(snapshot, ".safehouse"), "utf8"),
    new RegExp("add-dirs="),
  );
  await fs.writeFile(profile, "; changed profile\n");
  assert.notEqual((await loadPolicy(canonical, [])).digest, policy.digest);
  assert.equal(
    await fs.readFile(path.join(snapshot, "profile-0.sb"), "utf8"),
    "; reviewed profile\n",
  );
  await fs.rm(path.join(cwd, ".safehouse"));
  assert.equal((await loadPolicy(canonical, [])).raw, "");
});
test("concurrent save rejects stale review and symlink policy sources", async (t) => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "safehouse-source-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const policy = await resolvePolicy("", cwd, []);
  await fs.writeFile(path.join(cwd, ".safehouse"), "# another editor\n");
  await assert.rejects(savePolicy(cwd, policy, policyRevision(null)), /changed on disk/);
  await fs.rm(path.join(cwd, ".safehouse"));
  const snapshot = await prepareSnapshot(path.join(cwd, "state"), policy);
  const captured = await fs.readFile(path.join(snapshot, ".safehouse"), "utf8");
  await fs.writeFile(path.join(cwd, ".safehouse"), "");
  await assert.rejects(savePolicy(cwd, policy, policyRevision(null)), /changed on disk/);
  await fs.rm(path.join(cwd, ".safehouse"));
  await assert.rejects(savePolicy(cwd, policy, policyRevision("")), /changed on disk/);
  await savePolicy(cwd, policy, policyRevision(null));
  assert.equal(await readSource(cwd), "");
  assert.equal(await fs.readFile(path.join(snapshot, ".safehouse"), "utf8"), captured);
  await fs.rm(path.join(cwd, ".safehouse"));
  await fs.symlink("target", path.join(cwd, ".safehouse"));
  await assert.rejects(readSource(cwd), /regular file/);
});

test(
  "default routing and policy transitions preserve provider identity",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "safehouse-routing-"));
    const home = path.join(base, "daemon"),
      root = path.join(home, "safehouse");
    const previousHome = process.env.PASEO_HOME;
    process.env.PASEO_HOME = home;
    t.after(async () => {
      if (previousHome === undefined) delete process.env.PASEO_HOME;
      else process.env.PASEO_HOME = previousHome;
      await fs.rm(base, { recursive: true, force: true });
    });
    await fs.mkdir(home);
    const canonicalHome = await fs.realpath(home);
    await atomicJson(path.join(home, "config.json"), {
      daemon: { listen: "127.0.0.1:45678" },
      plugins: { "paseo-safehouse": { path: base } },
    });
    const entry = {
      extends: "pi",
      label: "Pi · Safehouse",
      command: ["/fixture/safehouse", "--", "/fixture/pi"],
      env: {},
      paseoTools: { enabled: false },
    };
    const entries = {
      [variant("pi")]: entry,
      [variant("codex")]: {
        ...entry,
        extends: "codex",
        label: "Codex · Safehouse",
      },
      [variant("claude")]: {
        ...entry,
        extends: "claude",
        label: "Claude · Safehouse",
      },
    };
    const binary = path.join(await fs.realpath(base), "safehouse");
    await fs.writeFile(binary, "#!/bin/sh\nprintf 'Fixture\\nSupported values: ssh\\n--trust-workdir-config\\n'\n", { mode: 0o700 });
    await atomicJson(path.join(root, "installation.json"), {
      binary,
      features: [],
      version: "test",
      home: canonicalHome,
      port: 45678,
      source: await fs.realpath(base),
      entries,
      guard: "/fixture/guard.sb",
    });
    const plugins = { peer: { enabled: true } };
    const pluginsBefore = structuredClone(plugins);
    const requestedCatalogs: string[] = [];
    const running = [{ agent: { id: "existing", workspaceId: "fixture", provider: "safehouse-pi", providerOptions: { keep: true } } }];
    const runningBefore = JSON.stringify(running);
    const paseo = {
      workspaces: {
        ref: (cwd: string) => ({
          refresh: async () => ({ workspaceDirectory: cwd }),
        }),
      },
      agents: { list: async () => ({ entries: running }) },
      config: {
        get: async () => ({
          config: { providers: entries, plugins },
        }),
      },
      providers: {
        listModels: async (provider: string) => {
          requestedCatalogs.push(provider);
          return { models: [{ id: "fixture/model", isDefault: true }] };
        },
      },
    } as unknown as Parameters<typeof routeCreation>[1];
    const workspaces: string[] = [];
    for (const name of ["first", "second"]) {
      const cwd = path.join(base, name);
      await fs.mkdir(cwd);
      const canonical = await fs.realpath(cwd);

      workspaces.push(canonical);
    }
    // Old review records cannot gate a workspace's current policy.
    await atomicJson(
      path.join(root, "approvals", `${hash(workspaces[0])}.json`),
      {
        cwd: workspaces[0],
        digest: "outdated",
        raw: "# old policy",
        approvedAt: "old",
      },
    );
    const noHeader = { ...paseo, workspaces: { ref() { throw new Error("No workspace exists yet"); } } } as unknown as typeof paseo;
    const firstLaunch = await routeCreation({ config: { cwd: workspaces[0], provider: "pi", model: "chosen" } }, noHeader);
    assert.equal(firstLaunch.config.provider, "safehouse-pi");
    assert.equal(firstLaunch.config.model, "chosen");
    assert.equal(await readSource(workspaces[0]), null);
    await assert.rejects(fs.access(path.join(root, "workspaces")));
    const initialStatus = await status(paseo, workspaces[0]);
    assert.equal(initialStatus.state, "ready");
    assert.equal(initialStatus.policyValid, true);
    assert.equal(initialStatus.routingEnabled, true);
    assert.equal(initialStatus.policySource, "defaults");
    assert.ok(initialStatus.digest);
    await fs.writeFile(path.join(workspaces[0], ".safehouse"), "");
    const emptyStatus = await status(paseo, workspaces[0]);
    assert.equal(emptyStatus.digest, initialStatus.digest);
    assert.notEqual(emptyStatus.revision, initialStatus.revision);
    assert.equal(emptyStatus.policySource, "file");
    assert.equal((await status(paseo, workspaces[1])).state, "ready");
    const routed = await routeCreation(
      { config: { cwd: workspaces[0], provider: "pi" } },
      paseo,
    );
    assert.equal(routed.config.provider, variant("pi"));
    assert.equal(routed.config.model, "fixture/model");
    assert.deepEqual(requestedCatalogs, ["pi"]);
    await t.test("explicit MCP creation preserves external authority", async () => {
      const mcpServers = { peer: { type: "http" as const, url: "http://127.0.0.1:41800/mcp" } };
      for (const provider of ["pi", variant("pi")]) {
        const result = await routeCreation({ config: {
          cwd: workspaces[0], provider, model: "fixture/model", mcpServers,
        } }, paseo);
        assert.equal(result.config.provider, "safehouse-pi");
        assert.equal(result.config.mcpServers, mcpServers);
        assert.deepEqual(result.config.mcpServers, { peer: { type: "http", url: "http://127.0.0.1:41800/mcp" } });
      }
      assert.deepEqual(plugins, pluginsBefore);
    });
    const options = [
      undefined,
      { sandbox_mode: "read-only" },
      { approval_policy: "on-request" },
      ...["read-only", "workspace-write", "danger-full-access"].flatMap((sandbox_mode) =>
        ["on-request", "untrusted", "on-failure", "never", { reject: { sandbox_approval: true, rules: false, mcp_elicitations: true } }]
          .map((approval_policy) => ({ sandbox_mode, approval_policy,
            features: { multi_agent: true }, model_reasoning_effort: "low" }))),
    ];
    for (const provider of ["codex", variant("codex")]) {
      for (const modeId of [undefined, "auto", "read-only", "full-access"]) {
        for (const providerOptions of options) {
          const request: Parameters<typeof routeCreation>[0] = {
            config: { cwd: workspaces[0], provider, model: "fixture/model", modeId, providerOptions },
          };
          const original = structuredClone(request);
          const codex = await routeCreation(request, paseo);
          assert.equal(codex.config.modeId, "full-access");
          assert.equal(codex.config.provider, variant("codex"));
          assert.equal(codex.config.model, "fixture/model");
          assert.deepEqual(codex.config.providerOptions, {
            ...providerOptions, sandbox_mode: "danger-full-access", approval_policy: "never",
          });
          assert.notEqual(codex.config.providerOptions, providerOptions);
          assert.deepEqual(request, original);
        }
      }
    }
    for (const provider of ["pi", variant("pi")]) {
      const providerOptions = { sandbox_mode: "read-only", approval_policy: "untrusted", features: { example: true } };
      const result = await routeCreation(
        { config: { cwd: workspaces[0], provider, modeId: "auto", model: "fixture/model", providerOptions } }, paseo,
      );
      assert.equal(result.config.modeId, "auto");
      assert.equal(result.config.providerOptions, providerOptions);
      assert.deepEqual(result.config.providerOptions, { sandbox_mode: "read-only", approval_policy: "untrusted", features: { example: true } });
    }
    for (const provider of ["claude", variant("claude")]) {
      for (const modeId of [undefined, "default", "plan", "acceptEdits", "auto", "bypassPermissions"]) {
        const providerOptions = { allowedTools: ["Read"], disallowedTools: ["WebFetch"] };
        const request = { config: { cwd: workspaces[0], provider, modeId, model: "fixture/model", providerOptions } };
        const original = structuredClone(request);
        const result = await routeCreation(request, paseo);
        assert.equal(result.config.modeId, "bypassPermissions");
        assert.equal(result.config.provider, variant("claude"));
        assert.equal(result.config.model, "fixture/model");
        assert.deepEqual(result.config.providerOptions, providerOptions);
        assert.deepEqual(request, original);
      }
    }
    const codexRequest = {
      config: {
        cwd: workspaces[0],
        provider: "codex",
        modeId: "auto",
        providerOptions: { sandbox_mode: "workspace-write", approval_policy: "on-request" },
        model: "fixture/model",
      },
    };
    await fs.writeFile(path.join(workspaces[0], ".safehouse"), "# changed\n");
    assert.equal(
      (await routeCreation(codexRequest, paseo)).config.provider,
      variant("codex"),
    );
    await fs.writeFile(
      path.join(workspaces[0], ".safehouse"),
      "enable=unknown-capability\n",
    );
    await assert.rejects(
      routeCreation(codexRequest, paseo),
      /Unsupported Safehouse capability/,
    );
    assert.equal((await status(paseo, workspaces[0])).state, "invalid");
    assert.equal(codexRequest.config.modeId, "auto");
    await fs.writeFile(path.join(workspaces[0], ".safehouse"), "");
    // Persistent shared selection never changes a running agent or provider entry.
    const originalProviders = JSON.stringify(entries);
    const originalPolicy = await fs.readFile(path.join(workspaces[0], ".safehouse"), "utf8");
    await setWorkspaceRouting(paseo, workspaces[0], false);
    for (const provider of ["claude", "codex", "pi"]) {
      const ordinary = { config: { cwd: workspaces[0], provider, modeId: "default", model: "fixture/model", providerOptions: { keep: true } } };
      assert.equal(await routeCreation(ordinary, paseo), ordinary);
      const explicit = await routeCreation({ config: { ...ordinary.config, provider: variant(provider) } }, paseo);
      assert.equal(explicit.config.provider, variant(provider));
      assert.equal(explicit.config.modeId, provider === "claude" ? "bypassPermissions" : provider === "codex" ? "full-access" : "default");
    }
    const alias = path.join(base, "alias");
    await fs.symlink(workspaces[0], alias);
    assert.equal((await status(paseo, alias)).routingEnabled, false);
    const secondClient = { ...paseo };
    const freshModulePath = "../server/service.ts?second-client";
    const freshService = await import(freshModulePath);
    assert.equal((await freshService.status(secondClient, workspaces[0])).routingEnabled, false);
    assert.equal((await status(secondClient, workspaces[0])).routingEnabled, false);
    assert.equal((await status(secondClient, workspaces[1])).routingEnabled, true);
    assert.equal(await routeCreation(codexRequest, secondClient), codexRequest);
    assert.equal((await routeCreation({ config: { ...codexRequest.config, provider: variant("codex") } }, paseo)).config.provider, variant("codex"));
    await fs.writeFile(path.join(workspaces[0], ".safehouse"), "invalid=policy\n");
    assert.equal(await routeCreation(codexRequest, paseo), codexRequest);
    assert.equal((await status(paseo, workspaces[0])).state, "off");
    assert.match((await status(paseo, workspaces[0])).error!, /unsupported setting/);
    await fs.writeFile(path.join(workspaces[0], ".safehouse"), originalPolicy);
    await setWorkspaceRouting(paseo, workspaces[0], true);
    assert.equal((await routeCreation(codexRequest, paseo)).config.provider, variant("codex"));
    assert.equal(JSON.stringify(entries), originalProviders);
    assert.equal(JSON.stringify(running), runningBefore);
    assert.equal(await fs.readFile(path.join(workspaces[0], ".safehouse"), "utf8"), originalPolicy);
    const choiceFile = path.join(root, "workspaces", `${hash(workspaces[0])}.json`);
    for (const corrupt of [null, {}, { enabled: "false" }]) {
      await atomicJson(choiceFile, corrupt);
      await assert.rejects(routeCreation(codexRequest, paseo), /routing state/);
    }
    await setWorkspaceRouting(paseo, workspaces[0], false);
    await setWorkspaceRouting(paseo, workspaces[0], true);
    const originalEntry = entries[variant("codex")];
    entries[variant("codex")] = {
      ...originalEntry,
      command: ["/fixture/codex"],
    };
    await assert.rejects(
      routeCreation(codexRequest, paseo),
      /configuration changed/,
    );
    assert.equal(codexRequest.config.modeId, "auto");
    entries[variant("codex")] = originalEntry;
    await setWorkspaceRouting(paseo, workspaces[0], false);
    const opening = (cwd: string, id: string) => ({
      agentId: id,
      workspaceId: null,
      provider: variant("pi"),
      cwd,
      reason: "create" as const,
      purpose: "interactive" as const,
      background: false,
      metadata: {},
      title: null,
      labels: {},
      tools: [],
      mcpServers: {},
      env: { SAFEHOUSE_WORKDIR: "/untrusted", SAFEHOUSE_ADD_DIRS: "/" },
    });
    await t.test("local MCP and tools preserve sandbox preparation on create, resume and history", async () => {
      const mcpServers = { peer: { type: "http" as const, url: "http://127.0.0.1:41800/mcp" } };
      const tools = [{ name: "peer_read", description: "Peer capability", input: z.object({}), execute: () => { throw new Error("Not invoked by preparation"); } }];
      for (const reason of ["create", "resume"] as const) {
        for (const purpose of ["interactive", "history"] as const) {
          const request = { ...opening(workspaces[0], `peer-${reason}-${purpose}`), reason, purpose, mcpServers, tools };
          const result = await prepareOpening(request, paseo);
          assert.equal(result.mcpServers, mcpServers);
          assert.equal(result.tools, tools);
          assert.deepEqual(result.mcpServers, { peer: { type: "http", url: "http://127.0.0.1:41800/mcp" } });
          assert.equal(result.env.SAFEHOUSE_ADD_DIRS, "");
          assert.notEqual(result.env.SAFEHOUSE_WORKDIR, "/untrusted");
          assert.ok((await fs.stat(path.join(result.env.SAFEHOUSE_WORKDIR, ".safehouse"))).isFile());
        }
      }
      assert.deepEqual(plugins, pluginsBefore);
    });
    const [first, second] = await Promise.all(
      workspaces.map((cwd, i) =>
        prepareOpening(opening(cwd, `agent-${i}`), paseo),
      ),
    );
    assert.notEqual(first.env.SAFEHOUSE_WORKDIR, second.env.SAFEHOUSE_WORKDIR);
    const firstRaw = await fs.readFile(
      path.join(first.env.SAFEHOUSE_WORKDIR, ".safehouse"),
      "utf8",
    );
    assert.ok(firstRaw.includes(workspaces[0]));
    assert.ok(!firstRaw.includes(workspaces[1]));
    assert.equal(first.env.SAFEHOUSE_ADD_DIRS, "");
    await fs.rm(path.join(workspaces[0], ".safehouse"));
    assert.equal((await status(paseo, workspaces[0])).state, "off");
    assert.equal((await routeCreation({ config: { ...codexRequest.config, provider: variant("codex") } }, paseo)).config.provider, variant("codex"));
    const ordinary = {
      config: { cwd: workspaces[0], provider: "pi", model: "fixture/model" },
    };
    assert.equal(await routeCreation(ordinary, paseo), ordinary);
    await setWorkspaceRouting(paseo, workspaces[0], true);
    assert.equal((await routeCreation(ordinary, paseo)).config.provider, variant("pi"));
    assert.equal((await status(paseo, workspaces[0])).state, "ready");
    const ordinaryOpening = { ...opening(workspaces[0], "ordinary"), provider: "pi", reason: "resume" as const };
    assert.equal(await prepareOpening(ordinaryOpening, paseo), ordinaryOpening);
    const resumed = await prepareOpening({ ...opening(workspaces[0], "agent-0"), reason: "resume" }, paseo);
    assert.equal(resumed.agentId, "agent-0");
    assert.equal(resumed.provider, variant("pi"));
    running.push({ agent: { id: "agent-0", workspaceId: workspaces[0], provider: "safehouse-pi", providerOptions: { keep: true } } });
    assert.equal((await status(paseo, workspaces[0])).agents[0].changed, false);
    await t.test("status repairs UI locators without lifecycle writes or receipt dependence", async () => {
      const metadata: Record<string, unknown> = { unrelated: "keep" }, patches: unknown[] = [];
      const owned = { ...running[1].agent, metadata };
      let reject = false, supported = true;
      const publishing = { ...paseo, agents: {
        list: async () => ({ entries: [{ agent: owned }, { agent: { ...owned, id: "ordinary", provider: "pi" } }, { agent: { ...owned, id: "elsewhere", workspaceId: workspaces[1] } }] }),
        ref: (id: string) => supported ? { setMetadata: async (patch: Record<string, unknown>) => {
          assert.equal(id, "agent-0"); patches.push(patch); if (reject) throw Error("write rejected"); Object.assign(metadata, patch);
        } } : {},
      } } as unknown as typeof paseo;
      await routeCreation(ordinary, publishing); await prepareOpening(opening(workspaces[0], "agent-0"), publishing);
      assert.equal(patches.length, 0, "creation and opening never publish metadata");
      const before = await status(publishing, workspaces[0]);
      assert.deepEqual(patches, [{ "paseo-safehouse.session": { agentId: "agent-0", workspaceId: workspaces[0] } }]);
      assert.equal(metadata.unrelated, "keep"); await status(publishing, workspaces[0]); assert.equal(patches.length, 1);
      metadata["paseo-safehouse.session"] = { agentId: "stale", workspaceId: "wrong" };
      await status(publishing, workspaces[0]); assert.equal(patches.length, 2);
      delete metadata["paseo-safehouse.session"]; reject = true;
      assert.deepEqual((await status(publishing, workspaces[0])).agents, before.agents);
      assert.equal(patches.length, 3); supported = false;
      assert.deepEqual((await status(publishing, workspaces[0])).agents, before.agents);
    });
    await fs.writeFile(path.join(workspaces[0], ".safehouse"), `add-dirs-ro=${workspaces[1]}\n`);
    assert.equal((await status(paseo, workspaces[0])).agents[0].changed, true);
    await fs.rm(path.join(workspaces[0], ".safehouse"));
    let reloads = 0;
    const reloadPaseo = { ...paseo, agents: { ...paseo.agents, ref: () => ({
      workspaceId: workspaces[0], refresh: async () => {}, current: () => ({ provider: variant("pi") }), reload: async () => { reloads++; },
    }) } } as unknown as typeof paseo;
    await setWorkspaceRouting(paseo, workspaces[0], false);
    await reload(reloadPaseo, workspaces[0], "agent-0");
    assert.equal(reloads, 1);
    await fs.rm(choiceFile); // Exercise errors on the no-choice first-launch path.
    const sourceFile = path.join(workspaces[0], ".safehouse");
    for (const [kind, create] of Object.entries({
      syntax: () => fs.writeFile(sourceFile, "invalid=policy"),
      capability: () => fs.writeFile(sourceFile, "enable=unsupported"),
      directory: () => fs.mkdir(sourceFile),
      oversized: () => fs.writeFile(sourceFile, "#".repeat(1024 * 1024 + 1)),
      dangling: () => fs.symlink("missing", sourceFile),
      symlink: () => fs.symlink(path.join(home, "config.json"), sourceFile),
      unreadable: async () => { await fs.writeFile(sourceFile, ""); await fs.chmod(sourceFile, 0); },
    })) {
      await create();
      await assert.rejects(routeCreation(ordinary, noHeader), { name: "SafehouseLaunchError" }, kind);
      await assert.rejects(prepareOpening(opening(workspaces[0], "agent-0"), paseo));
      await assert.rejects(reload(reloadPaseo, workspaces[0], "agent-0"));
      const failed = await status(paseo, workspaces[0]);
      assert.equal(failed.state, "invalid"); assert.equal(failed.policyValid, false);
      assert.equal(failed.agents[0].changed, false);
      assert.ok(failed.agents[0].preparedAt);
      assert.equal(failed.policySource, ["syntax", "capability"].includes(kind) ? "file" : null);
      await fs.rm(sourceFile, { recursive: true, force: true });
    }
    assert.equal(reloads, 1);
    await routeCreation(ordinary, noHeader);
    await fs.writeFile(sourceFile, "# created between create and open");
    const updated = await prepareOpening(opening(workspaces[0], "agent-0"), paseo);
    assert.notEqual(updated.env.SAFEHOUSE_WORKDIR, resumed.env.SAFEHOUSE_WORKDIR);
    assert.equal((await status(paseo, workspaces[0])).agents[0].changed, false);
    await fs.rm(sourceFile);
    assert.equal((await status(paseo, workspaces[0])).agents[0].changed, true);
    await fs.writeFile(sourceFile, "invalid=between-hooks");
    await assert.rejects(prepareOpening(opening(workspaces[0], "agent-0"), paseo), /unsupported setting/);
    await fs.rm(sourceFile);
    assert.equal(
      (await prepareOpening(opening(workspaces[1], "agent-1"), paseo)).provider,
      variant("pi"),
    );
    await fs.rm(path.join(root, "installation.json"));
    assert.equal((await status(paseo, workspaces[0])).state, "setup");
    assert.equal((await status(paseo, workspaces[0])).policySource, "defaults");
    await assert.rejects(routeCreation(ordinary, noHeader), /Repair the reported problem and retry/);
    await setWorkspaceRouting(paseo, workspaces[0], true);
    assert.equal((await status(paseo, workspaces[0])).state, "setup");
    assert.equal((await status(paseo, workspaces[0])).routingEnabled, true);
    await setWorkspaceRouting(paseo, workspaces[0], false);
    assert.equal(await routeCreation(ordinary, noHeader), ordinary);
  },
);

for (const delimiter of [":", "\r", "\n", "\0"]) {
  test(`policy paths reject ${JSON.stringify(delimiter)} without snapshot residue`, async (t) => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "safehouse-delimiter-"));
    t.after(() => fs.rm(base, { recursive: true, force: true }));
    const policy = await resolvePolicy("", base, []);
    const bad = path.join(base, `unsafe${delimiter}path`);
    const root = path.join(base, "state");
    const rejects = async (input: typeof policy, state = root) => {
      await assert.rejects(prepareSnapshot(state, input), /Safehouse paths cannot contain/);
      assert.deepEqual(await fs.readdir(path.join(root, "snapshots")).catch(() => []), []);
      if (delimiter !== "\0")
        assert.deepEqual(await fs.readdir(path.join(state, "snapshots")).catch(() => []), []);
    };
    for (const [role, input] of Object.entries({
      workspace: { ...policy, cwd: bad },
      readOnly: { ...policy, readOnly: [bad] },
      readWrite: { ...policy, readWrite: [bad] },
      profile: { ...policy, profiles: [{ path: bad, content: "; profile\n" }] },
    })) await t.test(`direct ${role}`, () => rejects(input));
    for (const profiles of [[], [{ path: path.join(base, "safe.sb"), content: "; profile\n" }]])
      await t.test(`state path with ${profiles.length} profiles`, () => rejects({ ...policy, profiles }, `${bad}-state`));
    // A forged digest also reaches generated paths independently of the state root.
    await t.test("generated snapshot path", () => rejects({ ...policy, digest: `bad${delimiter}digest` }));
    if (delimiter === "\0") return; // Filesystem names cannot contain NUL.
    await fs.mkdir(bad);
    const alias = path.join(base, "alias");
    await fs.symlink(bad, alias);
    await t.test("canonical workspace", async () => {
      for (const cwd of [bad, alias])
        await assert.rejects(resolvePolicy("", cwd, []), /Safehouse paths cannot contain/);
    });
    for (const directive of ["add-dirs", "add-dirs-ro", "append-profile"]) {
      const target = directive === "append-profile" ? path.join(bad, "custom.sb") : bad;
      if (directive === "append-profile") await fs.writeFile(target, "; profile\n");
      const link = path.join(base, directive);
      await fs.symlink(target, link);
      await t.test(`canonical ${directive}`, () => assert.rejects(
        resolvePolicy(`${directive}=${link}\n`, base, []), /Safehouse paths cannot contain/,
      ));
    }
  });
}

test("ordinary path bytes and symlink targets retain isolated snapshots", async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "safehouse-ordinary-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const cwd = path.join(base, "workspace 空間's"), root = path.join(base, "state 空間's");
  await fs.mkdir(cwd);
  const alias = path.join(base, "alias");
  await fs.symlink(cwd, alias);
  const profile = path.join(cwd, "custom 空間's.sb");
  const content = "; exact profile bytes\n";
  await fs.writeFile(profile, content);
  const raw = `# source bytes\nadd-dirs-ro=${alias}\nadd-dirs=${alias}\nappend-profile=${profile}\n`;
  await fs.writeFile(path.join(cwd, ".safehouse"), raw);
  const policy = await resolvePolicy(raw, alias, []);
  const canonical = await fs.realpath(cwd);
  assert.deepEqual([policy.cwd, ...policy.readOnly, ...policy.readWrite], [canonical, canonical, canonical]);
  const first = await prepareSnapshot(root, policy), second = await prepareSnapshot(root, policy);
  assert.notEqual(first, second);
  assert.equal(await fs.readFile(path.join(first, ".safehouse"), "utf8"),
    `add-dirs=${canonical}\nadd-dirs-ro=${canonical}\nadd-dirs=${canonical}\nappend-profile=${path.join(first, "profile-0.sb")}\nappend-profile=${path.join(first, "workspace.sb")}\n`);
  await fs.writeFile(profile, "; changed\n");
  assert.equal(await fs.readFile(path.join(first, "profile-0.sb"), "utf8"), content);
  assert.equal(await fs.readFile(path.join(second, "profile-0.sb"), "utf8"), content);
  assert.equal(await fs.readFile(path.join(cwd, ".safehouse"), "utf8"), raw);
});

test("paths with edge whitespace are rejected instead of trimmed", async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "safehouse-whitespace-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const spaced = path.join(base, "grant "), plain = path.join(base, "grant"), link = path.join(base, "link"), root = path.join(base, "state");
  for (const dir of [spaced, plain]) await fs.mkdir(dir);
  await fs.symlink(spaced, link);
  const names = (e: Error) => /whitespace/.test(e.message) && e.message.includes(JSON.stringify(spaced));
  await assert.rejects(resolvePolicy("", spaced, []), names);
  for (const directive of ["add-dirs", "add-dirs-ro"])
    await assert.rejects(resolvePolicy(`${directive}=${link}\n`, plain, []), names);
  const policy = await resolvePolicy("", plain, []);
  for (const input of [{ ...policy, cwd: spaced }, { ...policy, readOnly: [spaced] }, { ...policy, readWrite: [spaced] }])
    await assert.rejects(prepareSnapshot(root, input), names);
  assert.deepEqual(await fs.readdir(path.join(root, "snapshots")).catch(() => []), []);
  // A profile is copied into the snapshot, so its own name is never serialized as a config value.
  const profile = path.join(base, "profile.sb ");
  await fs.writeFile(profile, "; profile\n");
  await fs.symlink(profile, path.join(base, "profile-link"));
  const copied = await resolvePolicy(`append-profile=${path.join(base, "profile-link")}\n`, plain, []);
  assert.equal(copied.profiles[0].path, profile);
  assert.equal(await fs.readFile(path.join(await prepareSnapshot(root, copied), "profile-0.sb"), "utf8"), "; profile\n");
  // Formatting whitespace keeps its meaning. Quoted or editor-supplied edge whitespace is significant.
  assert.deepEqual(parsePolicy("add-dirs = /a : /b \nappend-profile = x.sb \n"), { ...emptyPolicy(), readWrite: ["/a", "/b"], profiles: ["x.sb"] });
  for (const raw of ['add-dirs="/a "', "add-dirs-ro=' /a'", 'append-profile="x.sb "'])
    assert.throws(() => parsePolicy(raw), /Line 1: .*whitespace/);
  assert.throws(() => renderPolicy({ ...emptyPolicy(), readWrite: ["/a "] }), /whitespace/);
  // An invisible edge character is escaped, so the quoted path shows it.
  assert.throws(() => renderPolicy({ ...emptyPolicy(), readWrite: ["/a\u00a0"] }), /whitespace: "\/a\\u00a0"$/);
  await assert.rejects(prepareSnapshot(root, { ...policy, readWrite: ["/a\ufeff"] }), /whitespace: "\/a\\ufeff"$/);
  assert.equal(renderPolicy({ ...emptyPolicy(), readWrite: ["/a b"] }), "# Safehouse access for this workspace.\nadd-dirs=/a b\n");
});

test("setup wraps configured providers, preserves ordinary entries and rejects drift", { skip: process.platform !== "darwin" }, async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "safehouse-setup-"));
  const previousHome = process.env.PASEO_HOME;
  process.env.PASEO_HOME = base;
  t.after(async () => {
    if (previousHome === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = previousHome;
    await fs.rm(base, { recursive: true, force: true });
  });
  await atomicJson(path.join(base, "config.json"), { daemon: { listen: "127.0.0.1:45678" }, plugins: { "paseo-safehouse": { path: base } } });
  const providers: Record<string, any> = {
    copilot: { command: [process.execPath, "two words"], env: { BASE: "yes" }, disallowedTools: ["base-tool"], options: { key: "base" } },
    custom: { extends: "copilot", label: "Custom", env: { CUSTOM: "yes" }, disallowedTools: ["custom-tool"], models: [{ id: "fixture", label: "Fixture" }] },
    generic: { extends: "acp", label: "Generic", command: [process.execPath, "quote's", "$(touch forbidden)"] },
    plugin: { command: [process.execPath] },
    customClaude: { extends: "claude", command: [process.execPath], label: "Custom Claude" },
  };
  const originals = JSON.parse(JSON.stringify(providers));
  const paseo = {
    workspaces: { ref: () => ({ refresh: async () => ({ workspaceDirectory: base }) }) },
    agents: { list: async () => ({ entries: [] }) },
    providers: { listModels: async () => ({ models: [] }) },
    config: { get: async () => ({ config: { providers } }), patch: async (patch: any) => Object.assign(providers, patch.providers) },
  } as unknown as Parameters<typeof setup>[0];
  await setup(paseo);
  for (const id of Object.keys(originals)) assert.deepEqual(providers[id], originals[id]);
  assert.equal(providers["safehouse-custom"].extends, "copilot");
  assert.deepEqual(providers["safehouse-custom"].disallowedTools, ["custom-tool"]);
  assert.deepEqual(providers["safehouse-custom"].models, originals.custom.models);
  assert.equal(providers["safehouse-generic"].extends, "acp");
  assert.equal(providers["safehouse-plugin"], undefined);
  await fs.writeFile(path.join(base, ".safehouse"), "");
  const request = { config: { cwd: base, provider: "custom", model: "fixture", modeId: "auto", providerOptions: { own: true } } };
  for (const provider of ["customClaude", "safehouse-customClaude"]) {
    const original = { config: { ...request.config, provider, providerOptions: { disallowedTools: ["WebFetch"] } } };
    const before = structuredClone(original);
    const routed = await routeCreation(original, paseo);
    assert.equal(routed.config.provider, "safehouse-customClaude");
    assert.equal(routed.config.modeId, "bypassPermissions");
    assert.equal(routed.config.model, "fixture");
    assert.deepEqual(routed.config.providerOptions, original.config.providerOptions);
    assert.deepEqual(original, before);
  }
  const modelLess = await routeCreation({ config: { cwd: base, provider: "generic" } }, paseo);
  assert.equal(modelLess.config.provider, "safehouse-generic");
  assert.equal(modelLess.config.model, undefined);
  assert.equal((await status(paseo, "fixture")).unavailable.plugin, "plugin is not supported by Safehouse yet; disable automatic Safehouse to run it unsandboxed.");
  const result = await routeCreation(request, paseo);
  assert.equal(result.config.provider, "safehouse-custom");
  assert.deepEqual(result.config.providerOptions, { own: true });
  assert.equal(result.config.modeId, "auto");
  // A host without a provider snapshot reports no launch-wrap support, so only the refusal text changes.
  for (const extra of [{}, { requirePlugin: false }])
    await assert.rejects(routeCreation({ config: { ...request.config, provider: "plugin" }, ...extra } as any, paseo), /^SafehouseLaunchError: plugin is not supported by Safehouse yet; disable automatic Safehouse to run it unsandboxed\.$/);
  providers.added = { extends: "acp", label: "Added", command: [process.execPath] };
  await assert.rejects(routeCreation({ config: { cwd: base, provider: "added" } }, paseo), /Refresh providers.*Disable automatic Safehouse/);
  await assert.rejects(routeCreation({ config: { cwd: base, provider: "opencode" } }, paseo), /explicit command array.*Disable automatic Safehouse/);
  await assert.rejects(routeCreation({ config: { cwd: base, provider: "custom" } }, paseo), /No model.*custom.*Disable automatic Safehouse/);
  await fs.writeFile(path.join(base, ".safehouse"), "invalid=setting");
  await assert.rejects(routeCreation(request, paseo), /unsupported setting.*Disable automatic Safehouse/);
  await fs.rm(path.join(base, ".safehouse"));
  assert.equal((await routeCreation({ config: { ...request.config, provider: "safehouse-custom" } }, paseo)).config.provider, "safehouse-custom");
  await fs.writeFile(path.join(base, ".safehouse"), "");
  const review = await preview(paseo, base, "# reviewed");
  const revision = (await status(paseo, "fixture")).revision;
  await assert.rejects(save(paseo, base, "# reviewed", revision, "wrong-digest"), /Resolved access changed/);
  assert.equal(await readSource(base), "");
  await save(paseo, base, "# reviewed", revision, review.digest);
  assert.equal(await readSource(base), "# reviewed");
  providers.copilot.env.BASE = "changed";
  await assert.rejects(routeCreation(request, paseo), /Refresh providers/);
  assert.equal(request.config.provider, "custom");
});

test("RPC contracts construct through the SDK and routing requires a boolean", async () => {
  const { routingRpc } = await import("../shared/contracts");
  assert.deepEqual(routingRpc.input.parse({ workspaceId: "fixture", enabled: false }), { workspaceId: "fixture", enabled: false });
  assert.throws(() => routingRpc.input.parse({ workspaceId: "fixture", enabled: "false" }));
});

// Fixture repositories use a fixed identity and ignore the host's git configuration.
const git = (cwd: string, ...args: string[]) => run("git", [
  "-c", "user.name=Safehouse Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args,
], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });

test("git access matches Safehouse's worktree detection and follows only links that point back", async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.homedir(), ".safehouse-test-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const [main, wt, rel, sibling, colon, outside, moved, late, root] =
    ["main", "wt", "rel", "sibling", "co:lon", "outside", "moved", "late", "state"].map((name) => path.join(base, name));
  for (const dir of [main, outside]) await fs.mkdir(dir);
  await git(main, "init", "-q", "-b", "main");
  await fs.writeFile(path.join(main, "file"), "base\n");
  await git(main, "add", "file");
  await git(main, "commit", "-qm", "init");
  for (const dir of [wt, sibling, colon]) await git(main, "worktree", "add", "-q", "--detach", dir);
  await git(main, "worktree", "add", "-q", "--detach", "--relative-paths", rel);
  await fs.mkdir(path.join(wt, "sub"));
  const common = path.join(main, ".git"), none = { commonDir: null, worktrees: [] };
  const access = async (cwd: string) => {
    const result = await gitAccess(cwd);
    return { ...result, worktrees: [...result.worktrees].sort() };
  };
  // A linked worktree gets its common dir and the other worktrees; the colon path cannot be a configuration value.
  assert.deepEqual(await access(wt), { commonDir: common, worktrees: [main, rel, sibling] });
  assert.deepEqual(await access(rel), { commonDir: common, worktrees: [main, sibling, wt] });
  assert.deepEqual(await access(main), { commonDir: null, worktrees: [rel, sibling, wt] });
  for (const dir of [path.join(wt, "sub"), outside]) assert.deepEqual(await access(dir), none);
  // The digest covers the git access, and the snapshot writes it after the workspace grant.
  const before = await resolvePolicy("", wt, []);
  // By default the snapshot is the 0.5.1 one, byte for byte. Protect shared git settings makes the common dir read-only.
  const files = async (snapshot: string) => Promise.all([".safehouse", "workspace.sb"].map(async (name) =>
    (await fs.readFile(path.join(snapshot, name), "utf8")).replaceAll(snapshot, "<snapshot>")));
  const released = (cwd: string, ...grants: string[]) => [[`add-dirs=${cwd}`, ...grants, "append-profile=<snapshot>/workspace.sb", ""].join("\n"),
    `; Fixed restrictions after workspace profiles.\n(deny file-write* (subpath ${JSON.stringify(path.join(cwd, ".safehouse"))}))\n`];
  const protect = (policy: ResolvedPolicy) => ({ ...policy, git: { ...policy.git, protect: true } }) as ResolvedPolicy;
  const others = [`add-dirs-ro=${main}`, `add-dirs-ro=${rel}`, `add-dirs-ro=${sibling}`];
  assert.deepEqual(await files(await prepareSnapshot(root, before)), released(wt, `add-dirs=${common}`, ...others));
  assert.deepEqual(await files(await prepareSnapshot(root, protect(before))), released(wt, `add-dirs-ro=${common}`, ...others));
  // A workspace that is not a linked worktree gets the 0.5.1 files whether or not the protection is set.
  const ordinary = path.join(base, "ordinary");
  await fs.mkdir(ordinary);
  await git(ordinary, "init", "-q", "-b", "main");
  for (const [cwd, grants] of [[ordinary, []], [main, [`add-dirs-ro=${rel}`, `add-dirs-ro=${sibling}`, `add-dirs-ro=${wt}`]], [outside, []]] as const) {
    const policy = await resolvePolicy("", cwd, []);
    for (const variant of [policy, protect(policy)]) assert.deepEqual(await files(await prepareSnapshot(root, variant)), released(cwd, ...grants), cwd);
  }
  await git(main, "worktree", "add", "-q", "--detach", late);
  const after = await resolvePolicy("", wt, []);
  assert.notEqual(after.digest, before.digest);
  assert.ok(after.git.worktrees.includes(late));
  // A moved worktree's admin dir still names the old path, so it gets no access until git repairs the link.
  await fs.rename(sibling, moved);
  assert.deepEqual(await access(moved), none);
  assert.deepEqual(await access(wt), { commonDir: common, worktrees: [late, main, rel] });
  await git(moved, "worktree", "repair");
  assert.deepEqual(await access(moved), { commonDir: common, worktrees: [late, main, rel, wt] });
});
