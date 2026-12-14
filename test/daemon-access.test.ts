import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { once } from 'node:events';
import * as service from '../server/service';
import { daemonAccessRpc } from '../shared/contracts';
import { hash, run, policyEnvironment, findExecutable } from '../server/policy';

test('default-home wildcard listener retains its local TCP port restriction', () => {
  const metadata = {listen:'0.0.0.0:47689'};
  assert.equal(service.defaultDaemonPort(metadata.listen),47689);
  assert.equal(service.defaultDaemonPort('[::]:47689'),47689);
  assert.equal(service.defaultDaemonPort('/tmp/paseo.sock'),null);
});

test('daemon CLI discovery follows hints and symlinks without granting ordinary CLI parents', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'paseo-bundle-'));
  const oldPath = process.env.PATH;
  t.after(async()=>{process.env.PATH=oldPath;await fs.rm(root,{recursive:true,force:true});});
  const app = path.join(root,'Applications','Renamed Paseo.app');
  const cli = path.join(app,'Contents/Resources/bin/paseo');
  await fs.mkdir(path.dirname(cli),{recursive:true});
  await fs.writeFile(cli,'#!/bin/sh\necho fixture\n',{mode:0o700});
  const bin = path.join(root,'bin');await fs.mkdir(bin);
  const link = path.join(bin,'paseo');await fs.symlink(cli,link);
  process.env.PATH=bin;
  const discover = (runtime:any) => service.paseoAppBundle(runtime);
  const canonical = await fs.realpath(app);
  assert.equal(await discover({cli}),canonical);
  assert.equal(await discover({cli:link}),canonical);
  assert.equal(await discover({}),canonical);
  const ordinary = path.join(root,'npm-cli');await fs.writeFile(ordinary,'#!/bin/sh\n',{mode:0o700});
  assert.equal(await discover({cli:ordinary,resourcesPath:path.join(app,'Contents/Resources')}),null);
  assert.equal(await discover({cli:path.join(root,'missing'),resourcesPath:path.join(app,'Contents/Resources')}),null);
  process.env.PATH='';
  assert.equal(await discover({resourcesPath:path.join(app,'Contents/Resources')}),canonical);
  assert.equal(await discover({execPath:path.join(app,'Contents/Frameworks/Paseo Helper.app/Contents/MacOS/Paseo Helper')}),canonical);
  assert.equal(await discover({execPath:ordinary}),null);
  await fs.unlink(link);await fs.symlink(ordinary,link);process.env.PATH=bin;
  assert.equal(await discover({resourcesPath:path.join(app,'Contents/Resources')}),null);
  await fs.chmod(cli,0o600);
  assert.equal(await discover({cli}),null);
});

test('workspace daemon choice is atomic, independent and snapshot-bound', { skip: process.platform !== 'darwin' }, async t => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.homedir(), '.safehouse-access-')));
  const home = path.join(base, 'home'), cwd = path.join(base, 'workspace'), other = path.join(base, 'other');
  for (const dir of [home, cwd, other]) await fs.mkdir(dir);
  const oldHome = process.env.PASEO_HOME;
  process.env.PASEO_HOME = home;
  t.after(async () => { if (oldHome === undefined) delete process.env.PASEO_HOME; else process.env.PASEO_HOME = oldHome; await fs.rm(base, {recursive:true,force:true}); });
  const listener = net.createServer(socket => socket.end());
  listener.listen(0, '127.0.0.1'); await once(listener, 'listening'); t.after(() => listener.close());
  const port = (listener.address() as net.AddressInfo).port;
  const ipv6 = net.createServer(socket => socket.end());
  ipv6.listen(port, '::1'); await once(ipv6, 'listening'); t.after(() => ipv6.close());
  const socketPath = path.join(home, 'test.sock'), unix = net.createServer(socket => socket.end());
  unix.listen(socketPath); await once(unix, 'listening'); t.after(() => unix.close());
  await fs.writeFile(path.join(home, 'config.json'), JSON.stringify({daemon:{listen:`127.0.0.1:${port}`},pluginsEnabled:true,plugins:{'paseo-safehouse':{path:process.cwd(),enabled:true,required:true}}}));
  let config: any = {providers:{probe:{extends:'acp',command:[process.execPath],paseoTools:{enabled:true}}}};
  const paseo: any = {config:{get:async()=>({config}),patch:async(p:any)=>{config={...config,providers:{...config.providers,...p.providers}};}},workspaces:{ref:(id:string)=>({refresh:async()=>({workspaceDirectory:id})})},agents:{list:async()=>({entries:[{agent:{id:'agent',provider:'probe',workspaceId:cwd}}]})}};
  paseo.providers = { snapshot: async () => ({ entries: [{ provider: 'probe', launchWrap: true }] }) };
  await service.setup(paseo);
  const opening = (dir=cwd):any => ({agentId:dir===cwd?'agent':'other',provider:'probe',cwd:dir,reason:'create',purpose:'interactive',metadata:{'paseo-safehouse.route':'wrap'},env:{PASEO_HOME:'/untrusted',PASEO_TOKEN:'bad'},tools:[],mcpServers:{}});
  assert.throws(() => daemonAccessRpc.input.parse({workspaceId:cwd,enabled:'true',revision:''}));
  const before = await service.status(paseo,cwd);
  assert.equal((before as any).daemonAccess,false);
  const off = await service.prepareOpening(opening(),paseo);
  const launch = [...off.wrap!, process.execPath];
  const probe = `const net=require('node:net');const s=net.connect(${port},'127.0.0.1');s.on('connect',()=>{console.log('allowed');s.destroy()});s.on('error',e=>console.log(e.code));`;
  const execute = async(env:any,script=probe) => (await run(launch[0],[...launch.slice(1),'-e',script],{cwd,env:{...process.env,...env},timeout:45000})).stdout.trim();
  assert.equal(await execute(off.env),'EPERM');
  // One agent created with daemon access reaches the port while the workspace stays Off.
  const perAgent = await service.prepareOpening({...opening(),agentId:'per-agent',labels:{'paseo-safehouse.paseo-access':'daemon'}},paseo);
  assert.equal(await execute(perAgent.env),'allowed');
  assert.equal(await execute((await service.prepareOpening(opening(),paseo)).env),'EPERM');
  await assert.rejects(fs.stat(path.join(home,'safehouse','workspaces',`${hash(cwd)}.daemon-access.json`)),{code:'ENOENT'});
  const native = async(script:string, args:string[] = []) => (await run((await findExecutable('safehouse'))!,
    ['--workdir',cwd,...args,'--',process.execPath,'-e',script],{cwd,env:policyEnvironment(process.env,''),timeout:45000})).stdout.trim();
  assert.equal(await native(probe),'allowed'); // No home grant or credentials.
  const socketProbe = probe.replace(`${port},'127.0.0.1'`,JSON.stringify(socketPath));
  assert.equal(await native(socketProbe),'EPERM');
  const profile = path.join(cwd,'socket.sb');
  await fs.writeFile(profile,`(allow network-outbound (remote unix-socket (path-literal ${JSON.stringify(socketPath)})))`);
  assert.equal(await native(socketProbe,[`--add-dirs=${home}`,'--append-profile',profile]),'allowed');
  const save = (service as any).setDaemonAccess;
  await service.setWorkspaceRouting(paseo,cwd,false);
  const routing = await fs.readFile(path.join(home,'safehouse','workspaces',`${hash(cwd)}.json`),'utf8');
  const results = await Promise.allSettled([save(paseo,cwd,true,(before as any).daemonAccessRevision),save(paseo,cwd,true,(before as any).daemonAccessRevision)]);
  assert.deepEqual(results.map(r=>r.status).sort(),['fulfilled','rejected']);
  assert.equal(await fs.readFile(path.join(home,'safehouse','workspaces',`${hash(cwd)}.json`),'utf8'),routing);
  await assert.rejects(fs.stat(path.join(cwd,'.safehouse')),{code:'ENOENT'});
  assert.equal((await service.status(paseo,other) as any).daemonAccess,false);
  assert.equal((await service.status(paseo,cwd)).agents[0].changed,true);
  assert.equal(await execute(off.env),'EPERM');
  await fs.writeFile(path.join(cwd,'.safehouse'),`add-dirs=${home}\nappend-profile=${profile}\n`);
  const alternateApp = path.join(other,'Applications','Renamed Paseo.app');
  const bundledCli = path.join(alternateApp,'Contents/Resources/bin/paseo');
  await fs.mkdir(path.dirname(bundledCli),{recursive:true});
  await fs.writeFile(bundledCli,'#!/bin/sh\necho 9.9.9\n',{mode:0o700});
  const hint = path.join(cwd,'paseo-link');await fs.symlink(bundledCli,hint);
  const oldCli = process.env.PASEO_CLI;process.env.PASEO_CLI=hint;
  t.after(()=>{if(oldCli===undefined)delete process.env.PASEO_CLI;else process.env.PASEO_CLI=oldCli;});
  const sourceBeforeOn = await fs.readFile(path.join(cwd,'.safehouse'),'utf8');
  const on = await service.prepareOpening(opening(),paseo);
  const hasBundledCli = await fs.stat(bundledCli).then(s=>s.isFile(),()=>false);
  const bundledVersion = `const r=require('node:child_process').spawnSync(${JSON.stringify(bundledCli)},['--version'],{encoding:'utf8'});console.log(JSON.stringify({status:r.status,stdout:r.stdout,stderr:r.stderr}))`;
  if (hasBundledCli) {
    const version = JSON.parse(await execute(on.env,bundledVersion));
    assert.equal(version.status,0,version.stderr);
    assert.match(version.stdout,/^\d+\.\d+\.\d+/);
    assert.ok((await fs.readFile(path.join(on.env.SAFEHOUSE_WORKDIR,'.safehouse'),'utf8')).includes(`add-dirs-ro=${alternateApp}\n`));
  } else t.diagnostic('Bundled CLI runtime check requires /Applications/Paseo.app; live acceptance must supply it.');
  assert.equal(await fs.readFile(path.join(cwd,'.safehouse'),'utf8'),sourceBeforeOn);
  assert.equal(await execute(on.env),'allowed');
  for (const transport of [probe.replace('127.0.0.1','localhost'),probe.replace('127.0.0.1','::1'),socketProbe])
    assert.equal(await execute(on.env,transport),'allowed');
  assert.equal(on.env.PASEO_HOME,home); assert.equal(on.env.PASEO_TOKEN,'');
  assert.equal(await execute(on.env,'console.log(process.env.PASEO_HOME)'),home);
  assert.equal((await service.status(paseo,cwd)).agents[0].changed,false);
  assert.equal(config.providers['probe'].paseoTools.enabled,true);
  assert.equal(config.providers.probe.paseoTools.enabled,true);
  const record = path.join(home,'safehouse','workspaces',`${hash(cwd)}.daemon-access.json`);
  const receiptFile = service.receiptPath('agent');
  const receipt = JSON.parse(await fs.readFile(receiptFile,'utf8'));
  const legacy = {...receipt}; delete legacy.daemonAccess;
  await fs.writeFile(receiptFile,JSON.stringify(legacy));
  const unknown = (await service.status(paseo,cwd)).agents[0];
  assert.equal(unknown.daemonAccess,null); assert.equal(unknown.changed,true);
  await fs.writeFile(receiptFile,JSON.stringify(receipt));
  const protectedProbe = `try{require('node:fs').writeFileSync(${JSON.stringify(record)},'bad');console.log('allowed')}catch(e){console.log(e.code)}`;
  assert.equal(await execute(on.env,protectedProbe),'EPERM');
  await assert.rejects(execute(policyEnvironment(process.env,path.join(home,'safehouse','catalog'))), /prepared Safehouse snapshot is required/);
  const saved = await service.status(paseo,cwd);
  await save(paseo,cwd,false,(saved as any).daemonAccessRevision);
  assert.equal((await service.status(paseo,cwd)).agents[0].changed,true);
  assert.equal(await execute(on.env),'allowed');
  const denied = await service.prepareOpening(opening(),paseo);
  assert.doesNotMatch(await fs.readFile(path.join(denied.env.SAFEHOUSE_WORKDIR,'.safehouse'),'utf8'),/Renamed Paseo\.app/);
  if (hasBundledCli) assert.notEqual(JSON.parse(await execute(denied.env,bundledVersion)).status,0);
  for (const transport of [probe,probe.replace('127.0.0.1','localhost'),probe.replace('127.0.0.1','::1'),socketProbe])
    assert.equal(await execute(denied.env,transport),'EPERM');
  const writes = [record,path.join(cwd,'.safehouse'),profile,path.join(on.env.SAFEHOUSE_WORKDIR,'.safehouse')];
  const boundary = `const fs=require('node:fs');console.log(JSON.stringify(${JSON.stringify(writes)}.map(p=>{try{fs.writeFileSync(p,'bad');return 'allowed'}catch(e){return e.code}})))`;
  const privateFile = path.join(other,'private'); await fs.writeFile(privateFile,'private');
  const io = `const fs=require('node:fs');fs.writeFileSync('allowed','ok');try{fs.readFileSync(${JSON.stringify(privateFile)});console.log('allowed')}catch(e){console.log(e.code)}`;
  for (const env of [on.env,denied.env]) {
    assert.deepEqual(JSON.parse(await execute(env,boundary)),writes.map(()=>'EPERM'));
    assert.equal(await execute(env,io),'EPERM');
    assert.equal(await fs.readFile(path.join(cwd,'allowed'),'utf8'),'ok');
  }
  assert.equal(await execute((await service.prepareOpening(opening(other),paseo)).env),'EPERM');
  const valid = await fs.readFile(record,'utf8');
  await fs.chmod(record,0); await assert.rejects(service.prepareOpening(opening(),paseo),/daemon access/i); await fs.chmod(record,0o600);
  await fs.rm(record); await fs.symlink(path.join(home,'missing'),record);
  await assert.rejects(service.prepareOpening(opening(),paseo),/daemon access/i);
  await fs.rm(record); await fs.writeFile(record,valid);
  for (const contents of ['invalid' , JSON.stringify({cwd:other,enabled:true}), JSON.stringify({cwd,enabled:'true'})]) {
    await fs.writeFile(record,contents);
    await assert.rejects(service.prepareOpening(opening(),paseo),/daemon access/i);
  }
});
