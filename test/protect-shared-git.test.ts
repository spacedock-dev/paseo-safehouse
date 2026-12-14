import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import * as service from '../server/service';
import * as contracts from '../shared/contracts';
import { hash, run, loadPolicy } from '../server/policy';

// Fixture repositories use a fixed identity and ignore the host's git configuration.
const git = (cwd: string, ...args: string[]) => run('git', [
  '-c', 'user.name=Safehouse Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args,
], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });

test('Protect shared git settings is one choice per repository, narrows only linked worktrees, fails closed when invalid, and binds the snapshot, digest and receipt', { skip: process.platform !== 'darwin' }, async t => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.homedir(), '.safehouse-protect-git-')));
  const [home, main, wt, wt2, plain, outside] = ['home', 'main', 'wt', 'wt2', 'plain', 'outside'].map(name => path.join(base, name));
  for (const dir of [home, main, plain, outside]) await fs.mkdir(dir);
  const oldHome = process.env.PASEO_HOME;
  process.env.PASEO_HOME = home;
  t.after(async () => { if (oldHome === undefined) delete process.env.PASEO_HOME; else process.env.PASEO_HOME = oldHome; await fs.rm(base, { recursive: true, force: true }); });
  for (const repo of [main, plain]) {
    await git(repo, 'init', '-q', '-b', 'main');
    await fs.writeFile(path.join(repo, 'file'), 'base\n');
    await git(repo, 'add', 'file');
    await git(repo, 'commit', '-qm', 'init');
  }
  for (const dir of [wt, wt2]) await git(main, 'worktree', 'add', '-q', '--detach', dir);
  const common = path.join(main, '.git'), port = 45681;
  await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({ daemon: { listen: `127.0.0.1:${port}` }, pluginsEnabled: true, plugins: { 'paseo-safehouse': { path: process.cwd(), enabled: true, required: true } } }));
  let config: any = { providers: { probe: { extends: 'acp', command: [process.execPath], paseoTools: { enabled: true } } } };
  const agents: any[] = [];
  const paseo: any = {
    config: { get: async () => ({ config }), patch: async (p: any) => { config = { ...config, providers: { ...config.providers, ...p.providers } }; } },
    workspaces: { ref: (id: string) => ({ refresh: async () => ({ workspaceDirectory: id }) }) },
    agents: { list: async () => ({ entries: agents.map(agent => ({ agent })) }), ref: () => ({}) },
  };
  paseo.providers = { snapshot: async () => ({ entries: [{ provider: 'probe', launchWrap: true }] }) };
  await service.setup(paseo);
  const set = (service as any).setProtectSharedGit as (paseo: unknown, workspaceId: string, enabled: boolean) => Promise<{ enabled: boolean }>;
  const status = async (cwd: string) => await service.status(paseo, cwd) as any;
  const open = async (cwd: string, agentId: string) => {
    if (!agents.some(agent => agent.id === agentId)) agents.push({ id: agentId, provider: 'probe', workspaceId: cwd });
    const result: any = await service.prepareOpening({ agentId, provider: 'probe', cwd, reason: 'create', purpose: 'interactive', metadata: { 'paseo-safehouse.route': 'wrap' }, env: {}, tools: [], mcpServers: {} } as any, paseo);
    const snapshot = await fs.readFile(path.join(result.env.SAFEHOUSE_WORKDIR, '.safehouse'), 'utf8');
    const receipt = JSON.parse(await fs.readFile(service.receiptPath(agentId), 'utf8'));
    const access = snapshot.includes(`add-dirs=${common}\n`) ? 'write' : snapshot.includes(`add-dirs-ro=${common}\n`) ? 'read' : 'none';
    return { env: result.env, wrap: result.wrap, common: access, digest: receipt.digest as string, protectSharedGit: receipt.protectSharedGit };
  };
  // The 0.5.1 preparation digest for a workspace without daemon access.
  const releasedDigest = async (cwd: string) => {
    const defaultHome = path.join(os.homedir(), '.paseo');
    const canonicalDefault = await fs.realpath(defaultHome).catch(() => defaultHome);
    const read = (file: string) => fs.readFile(file, 'utf8').then(JSON.parse, () => null);
    const listen = (await read(path.join(defaultHome, 'paseo.pid')))?.listen ?? (await read(path.join(defaultHome, 'config.json')))?.daemon?.listen;
    const defaultPort = Number(listen?.split(':').at(-1)) || null;
    return hash(JSON.stringify({ policy: (await loadPolicy(cwd, [])).digest, enabled: false, home, appBundle: null,
      homes: [...new Set([home, defaultHome, canonicalDefault])], ports: [...new Set([port, ...(defaultPort ? [defaultPort] : [])])] }));
  };

  // Workspaces that are not linked worktrees never read the setting and keep the 0.5.1 snapshot and digest.
  for (const cwd of [plain, main, outside]) {
    const opened = await open(cwd, `agent-${path.basename(cwd)}`);
    assert.deepEqual([opened.common, opened.protectSharedGit, opened.digest], ['none', undefined, await releasedDigest(cwd)], cwd);
    assert.equal((await status(cwd)).gitCommonDir, null, cwd);
    await assert.rejects(set(paseo, cwd, true), /linked git worktree/, cwd);
  }
  const record = path.join(home, 'safehouse', 'repos', `${hash(common)}.protect-shared-git.json`);
  await assert.rejects(fs.stat(record), { code: 'ENOENT' });

  // Missing is Off: a linked worktree keeps the 0.5.1 write grant and digest, and the receipt records the choice.
  const before = await status(wt);
  assert.deepEqual([before.gitCommonDir, before.protectSharedGit], [common, false]);
  const unprotected = await open(wt, 'agent-wt');
  assert.deepEqual([unprotected.common, unprotected.protectSharedGit, unprotected.digest], ['write', false, await releasedDigest(wt)]);
  // The agent cannot change the setting from inside the sandbox.
  const launch = [...unprotected.wrap, process.execPath];
  const writeRecord = `const fs=require('node:fs');try{fs.mkdirSync(${JSON.stringify(path.dirname(record))},{recursive:true});fs.writeFileSync(${JSON.stringify(record)},'{}');console.log('allowed')}catch(e){console.log(e.code)}`;
  assert.equal((await run(launch[0], [...launch.slice(1), '-e', writeRecord], { cwd: wt, env: { ...process.env, ...unprotected.env }, timeout: 45000 })).stdout.trim(), 'EPERM');

  // One choice per repository: saving in one worktree applies to every worktree of the repository.
  const rpc = (contracts as any).protectSharedGitRpc;
  assert.equal(rpc?.name, 'safehouse.set-protect-shared-git');
  assert.throws(() => rpc.input.parse({ workspaceId: wt, enabled: 'true' }));
  assert.deepEqual(await set(paseo, wt, true), { enabled: true });
  assert.deepEqual(JSON.parse(await fs.readFile(record, 'utf8')), { commonDir: common, enabled: true });
  for (const cwd of [wt, wt2]) assert.deepEqual((({ gitCommonDir, protectSharedGit }) => [gitCommonDir, protectSharedGit])(await status(cwd)), [common, true], cwd);
  const changed = (await status(wt)).agents.find((agent: any) => agent.id === 'agent-wt');
  assert.deepEqual([changed.changed, changed.protectSharedGit], [true, false]);
  // On makes the common dir read-only, and its digest differs from 0.5.1.
  let protectedDigest = '';
  for (const [cwd, id] of [[wt, 'agent-wt'], [wt2, 'agent-wt2']]) {
    const on = await open(cwd, id);
    assert.deepEqual([on.common, on.protectSharedGit], ['read', true], cwd);
    assert.notEqual(on.digest, await releasedDigest(cwd), cwd);
    if (cwd === wt) protectedDigest = on.digest;
  }
  assert.equal((await status(wt)).agents.find((agent: any) => agent.id === 'agent-wt').changed, false);

  // An invalid record fails closed: the launch continues protected and status reports the record as unreadable.
  const valid = await fs.readFile(record, 'utf8'), off = JSON.stringify({ commonDir: common, enabled: false });
  const invalid: Record<string, () => Promise<void>> = {
    link: async () => { await fs.writeFile(`${record}.target`, off); await fs.symlink(`${record}.target`, record); },
    oversize: async () => fs.writeFile(record, JSON.stringify({ commonDir: common, enabled: false, pad: 'x'.repeat(4096) })),
    otherRepository: async () => fs.writeFile(record, JSON.stringify({ commonDir: path.join(plain, '.git'), enabled: false })),
    notBoolean: async () => fs.writeFile(record, JSON.stringify({ commonDir: common, enabled: 'false' })),
    notJson: async () => fs.writeFile(record, 'invalid'),
    unreadable: async () => { await fs.writeFile(record, off); await fs.chmod(record, 0); },
  };
  for (const [name, write] of Object.entries(invalid)) {
    await fs.rm(record, { force: true });
    await write();
    const opened = await open(wt, 'agent-wt');
    assert.deepEqual([opened.common, opened.protectSharedGit, opened.digest, (await status(wt)).protectSharedGit], ['read', true, protectedDigest, null], name);
    await fs.chmod(record, 0o600).catch(() => {});
  }
  await fs.rm(record, { force: true });
  await fs.writeFile(record, valid);
  // Turning it Off again restores the 0.5.1 grant and digest.
  assert.deepEqual(await set(paseo, wt2, false), { enabled: false });
  assert.deepEqual(JSON.parse(await fs.readFile(record, 'utf8')), { commonDir: common, enabled: false });
  const restored = await open(wt, 'agent-wt');
  assert.deepEqual([restored.common, restored.digest, (await status(wt2)).protectSharedGit], ['write', await releasedDigest(wt), false]);
});
