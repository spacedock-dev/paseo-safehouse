# Validation plan

This plan defines the evidence required to establish the [design](design.md).
Results and outstanding work belong in Spacedock task records under `docs/dev/.spacedock-state`.
The lifecycle acceptance task is `23763z202asrmv8c7kmxjxgx`.

## Release gates

| Property                  | Required evidence                                                                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Automatic routing         | Ordinary provider selection uses its Safehouse variant by default, before any workspace header exists. A saved Off choice wins.                                                                              |
| Policy creation           | Default launches leave `.safehouse` absent. Review and save create it through the panel.                                                                                   |
| Policy authority          | Existing valid `.safehouse` files authorize launch without a review record. Valid edits apply to new processes. Invalid policies block launch.                   |
| Complete policy transport | Grants, capabilities, and custom profiles reach Safehouse while the harness retains its workspace directory.                                                     |
| Snapshot integrity        | A running process retains its captured policy after source changes. The harness cannot edit policy sources or enforcement state.                                 |
| Workspace isolation       | Concurrent agents retain separate policies. Unrelated workspaces and existing sessions retain their behavior.                                                    |
| Discovery                 | Variant catalogs load under Safehouse without workspace access. Native harness configuration supplies extension models. Discovery never borrows workspace grants. |
| Failure handling          | Missing or invalid bootstrap environment, provider collisions, and unavailable Safehouse produce errors without a host fallback.                                 |
| Status                    | Concise header states distinguish On, Off, Setup, Error, and Unavailable. Agent indicators distinguish policy preparation from runtime evidence.                              |
| Process supervision       | Native resume preserves conversation history and applies the current policy.                                                                         |
| Provider modes            | Claude uses bypassPermissions and Codex uses Full Access without normal command approvals. Pi retains its native behavior. Safehouse restrictions remain active. Saved Off preserves ordinary requests.    |
| Platform                  | Non-macOS hosts cannot configure or launch Safehouse variants.                                                                                                   |

The plugin’s absence prevents automatic routing enforcement. This is an explicit boundary, not a passing failure-handling result.
Unresolved gates prevent a release claim.

## First-beta launch and recovery cases

Acceptance targets Paseo 0.15.3 and Safehouse 0.12.0 on clean isolated installations.

1. The first ordinary-picker launch uses defaults without a policy, saved choice, or workspace header. Header enable/disable controls subsequent launches.
2. Two clients observe the workspace selection. The UI does not promise a draft-specific or one-shot choice.
3. An additional harness is attempted inside Safehouse. Failure reports a useful error and never triggers an unsandboxed retry.
4. After an explicit workspace disable, a new ordinary launch uses native behavior. Re-enable restores sandboxed launch attempts.
5. Policy edits take effect after reload of the selected agent, with its conversation preserved.
6. Native model configuration works without harness-specific Safehouse controls.
7. Additional MCP authority is disclosed without prohibiting other plugins.
8. The panel shows defaults, permits optional policy creation, and reports Changed after a different policy save.
9. An external empty-file creation conflicts with an open defaults review. The draft remains available for review.
10. Readable invalid policies remain editable. Unreadable and symlinked sources require repair before review/save.
11. Policy deletion selects defaults on reload. The agent retains its provider, history, and sandbox.
12. First-creation setup failures report a repair action that does not require an unavailable header.

These are required scenarios, not claims of completed implementation.

## Provider acceptance

Use disposable workspaces and a separate daemon for provider acceptance.
Keep existing conversations unchanged.

Acceptance requires:

1. An ordinary provider selection that creates a second agent through the configured Safehouse variant.
2. A process trace that shows the bootstrap replacing itself with Safehouse and the native harness.
3. Successful chat and a real tool call in the workspace.
4. Successful workspace reads and writes, with denied access to an ungranted sibling fixture.
5. Denied daemon access with Off; successful CLI/API access with On. Protected plugin state and policy snapshots remain denied in both states.
6. Source policy bytes preserved unless the user edits access.
7. A native resume that retains a conversation marker and repeats the sandbox checks.
8. An independent conversation that remains available throughout the test.
9. New Claude agents use `bypassPermissions` through ordinary and explicit Safehouse selections, without normal command permission events.
10. Codex uses Full Access with `approval_policy: never`. Pi exposes no selectable mode or normal built-in command approval flow.
11. Reload retains each new agent's mode, provider, native conversation handle, and access limits.
12. A pre-change Claude baseline requests approval. Cancel it without approval before the fixed comparison.

Claude, Codex, and Pi require the same boundary evidence through their own launch paths.
Chat success alone does not establish sandbox enforcement.

## Plugin-supplied provider acceptance

Use isolated daemons and disposable workspaces with automatic Safehouse on.

On a host without the launch wrapper, for example Paseo 0.16.1:
1. Claude and Codex agents run on `safehouse-*` and complete a turn.
2. Antigravity is refused with `antigravity is not supported by Safehouse yet; disable automatic Safehouse to run it unsandboxed.`

On a host with the launch wrapper and without the plugin requirement, with **Experimental: sandbox plugin-supplied providers** Off:
1. The panel shows the limitation above **Turn on experimental wrap**.
2. An Antigravity draft on Paseo 0.16 or later shows "Safehouse unavailable for antigravity" with the opt-in reason and Off, with On not available. It sends without a creation error and starts without Safehouse.
3. A create without a composer choice is refused with the error that names the setting.

On a Paseo 0.16 or later host without the launch wrapper, for example Paseo 0.17.1:
1. An Antigravity draft at about 1200 px shows a disabled Off control inline in the composer row. Its tooltip reads "Safehouse unavailable for antigravity · this Paseo host cannot wrap it".
2. In the narrow layout, the Safehouse row in the composer's sheet shows that text, truncated if needed, and Off inside the row.
3. The draft sends without a creation error. Switching the draft to Claude shows On, and the Claude agent runs in Safehouse.
4. The panel shows "This setting needs a Paseo version with the launch wrapper." and no **Turn on experimental wrap** button.

On a host with the launch wrapper, with the setting On, an Antigravity agent must:
1. Run `agy` under the Safehouse wrap, with the provider, executable and guard profiles, and complete a turn.
2. Be denied the daemon port and the Safehouse state.
3. Return the same wrap on resume and reload, also after the setting is turned Off.

Where the host also offers the plugin requirement, the agent must refuse to open with `required_plugin_inactive` after Safehouse is disabled.

Offline, `test/launch-wrap.test.ts` checks route selection with each setting state, the setting file, the reason map, the route record and the launcher. `test/composer.test.ts` checks `draftPlan` and, with `PASEO_RUNTIME_MODULES`, the forced Off in the compiled composer and the panel's experimental block with and without the launch wrapper. Set `PASEO_LAUNCH_WRAP_SERVER` to a built Paseo server with the launch wrapper to validate the open result with its schema.
`test/sandbox.mac.test.ts` runs the wrap launcher under the installed Safehouse.

In the same file, the identity case opens a derived and a wrapped agent through the plugin and starts each launcher under the installed Safehouse with Paseo's identity overlay.
The session must see `PASEO_AGENT_ID`, `PASEO_WORKSPACE_ID` and `PASEO_AGENT_CWD` with the overlay values and no other `PASEO_*` or `SAFEHOUSE_*` name except `PASEO_HOME`.
Decoy `PASEO_HOST`, `PASEO_URL`, `PASEO_SOCKET`, token, `DYLD_*` and `NODE_OPTIONS` values stay absent. A stale daemon `PASEO_WORKSPACE_ID` arrives empty when Paseo supplies none.

## Repeatable probes

Run `npm run typecheck` and `npm test` with a working Node installation and an installed Safehouse binary.
For Paseo adapter checks, set `PASEO_RUNTIME_MODULES` to the `node_modules` directory of an installed Paseo 0.15.3 CLI.
Then run `node --import tsx --test test/launch.test.ts`.
Without that variable, the adapter checks report a skip.

`test/policy.test.ts` covers default routing without workspace lookups, source errors, reload, and presence-aware save conflicts.
`test/sandbox.mac.test.ts` exercises absent-source defaults with Safehouse 0.12.0 and Node 24.22.1.
The defaults probe checks workspace I/O and denied private, policy, snapshot, state, code, and endpoint access.
Direct execution and removal of the workspace policy guard must fail the same denial checks.
These subprocess checks do not establish live picker, panel, conversation, or human acceptance.

Use `scripts/validate-codex-mode.mjs` for live creation and native resume checks.
Set `SAFEHOUSE_TEST_HOME` to the isolated daemon home.
Set `SAFEHOUSE_TEST_WORKSPACE` to a fixture JSON file with `workspace.id` and `workspace.workspaceDirectory`.
Set `SAFEHOUSE_TEST_OUTPUT` to the evidence output path.
The optional `SAFEHOUSE_TEST_ROUTING=1` adds disable, resume, and re-enable checks.

Use `scripts/validate-setup-recovery.mjs` with `node --import tsx` for interrupted setup checks.
Set `SAFEHOUSE_TEST_HOME` to the isolated daemon home.
Run the `interrupt` phase.
Restart that daemon.
Then run the `retry` phase.
The `retire` phase checks provider removal and restoration.

Keep workspace fixtures outside the plugin source and daemon home.
Disable dictation and voice mode in test daemons to avoid speech-model downloads.
Store local daemon details and test results in task records, not in this guide.

## Daemon-access acceptance

`test/daemon-access.test.ts` exercises saved choices and generated launchers with real macOS sockets.
It covers concurrent stale saves, workspace isolation, unchanged policy/routing, snapshot retention, protected writes, and catalog restrictions.
IPv4, IPv6, hostname, and explicitly permitted Unix sockets must fail with Off and succeed with On.
Native Safehouse provides the independent transport controls.

Use a clean isolated Paseo 0.15.3 daemon for the CLI/API and conversation checks.
Keep its home under the ignored `.local/daemon` directory, outside the installed plugin source directory.
Use a disposable plugin copy and workspace when those paths otherwise overlap.

1. Capture a conversation marker and the agent ID, provider, and routing choice.
2. In the panel, keep an unsaved policy draft while saving daemon access On.
3. Check the authority warning, stale-save rejection, and distinct saved/prepared states.
4. Refresh older providers, then reload the same agent.
5. Run the resolved installed Paseo CLI with `--version`, then `agent ls`.
   Include a renamed app, a user Applications directory, and a symlink launcher in discovery checks.
   Keep `.safehouse` free of daemon-home and app-bundle grants, with no existing `cli-client-id`.
   On must supply both grants through the generated snapshot. Off must omit the implicit app grant after reload.
6. Save Off, reload, and attempt explicit-address access with a separate writable CLI cache.
7. Check continued workspace I/O, conversation recall, unchanged identity, and protected-state denial.
8. Keep another workspace Off throughout the exercise.

The direct-address case must fail at the network boundary, not merely during credential discovery.
Existing third-party tools retain their separate authority.

Per-agent access and the native Paseo tools use one clean isolated daemon with `mcp.injectIntoAgents` and browser tools on, and one workspace with daemon access Off. For Claude, Codex and Pi:

1. An agent created with `paseo run --label paseo-safehouse.paseo-access=daemon` reaches the daemon, lists the Paseo tools and calls `list_agents`.
2. An agent created without the value is blocked, has no Paseo tools and completes a normal turn.
3. Label and metadata changes followed by reload change no access record. A user MCP server stays available.
4. With the workspace On, an agent without the value gets the tools. An agent created before **Refresh providers** keeps `workspace`.

Subprocess checks do not establish the rendered panel or conversation experience.

## Installation guidance acceptance

`test/availability.test.ts` covers missing, removed, restored, non-executable, incompatible, failing, and timed-out executables.
It checks saved paths outside PATH and replacements that require provider refresh.
Repeated detection preserves protected record bytes and agent identity. Throwing mutation stubs reject unintended writes through Paseo.
The host-only RPC works when workspace lookup is unavailable. Unsupported hosts remain distinct from policy errors and setup requirements.

Use a disposable executable path on an isolated daemon for the rendered journey.
On Paseo 0.15, open the panel with one click on **Safehouse unavailable** before setup.
Open the official instructions and read the daemon-Mac and PATH guidance.
Restore the fixture executable, select **Check again**, then select **Refresh providers**.
Remove and restore only the fixture path after setup. Keep unsaved edits and an existing agent throughout the exercise.
Check saved choices, drafts, agent identity, provider, receipt, and process continuity after polling and retry.
Check normal and compact layouts.

Coordinate the Paseo 0.16 drive with the composer integration candidate.
Check existing-workspace and new-workspace composers, the official link, and absence of a duplicate header.
Use normal workspace navigation for the full panel recovery journey.
Record the exact runtime and candidate commits. Keep joint evidence pending until that drive is complete.

## Compact composer choice

Use the existing isolated Paseo 0.16.0-beta.2 fixture for the mounted control.
Check On/Off and the Lock icon at wide and narrow widths. Check installation guidance with an unavailable executable.
With the workspace default Off, open fresh workspace and New workspace drafts.
Check that visible On has true metadata, then send and read the created provider and preparation receipt.
Choose Off and cause a failed submission. Check that retry retains false metadata.
After a successful submission, check that the next draft starts On and a sibling draft retains its choice.
Cause locked and rejected initialization. Check neutral or error feedback and explicit retry without repeated automatic writes.
Open a prepared session's indicator while another workspace has focus. Check the panel target against its status RPC.
Check ordinary sessions have no sandbox-on indicator and changed, unknown, and unavailable details remain available.

Run the existing compiler-backed composer test with `PASEO_RUNTIME_MODULES`, plus typecheck and the full test suite.
The composer test covers explicit initialization, false preservation, reset, rejection, cleanup, fixed providers, and old/mixed-host registration.
Launch and policy tests preserve absent-metadata fallback and existing session identity.
Record mounted observations separately from offline test results. Independent validation must reproduce the mounted candidate behavior.

## Inline session lock

The compiler-backed composer test uses literal receipt fixtures for prepared, changed, missing-record, and unavailable-policy labels.
It checks malformed and unmatched references, provider mismatch, RPC failure, late responses, explicit navigation, and readiness cleanup across mounted instances.
Simultaneous status failures preserve a last-known action with an unavailable label. Recovery and successful removal clear stale fallback state.
The policy test checks locator publication, stale-reference repair, unchanged metadata, rejected writes, missing API support, and absence of lifecycle writes.

On the existing isolated beta daemon, remove an old session's UI locator. Observe its automatic restoration without process reload.
Repeat with a new idle session. Compare IDs, providers, and preparation timestamps before and after publication.
At wide and narrow widths, check one inline lock and no duplicate pill after readiness.
Open the lock while another workspace or pane has focus. Compare the panel directory and receipt with the public status response.
Exercise changed, missing-record, unavailable-policy, malformed-reference, recovery, and ordinary-session cases with disposable fixtures.
Check that the retained Off draft stays Off. Record independent live results against the exact candidate commit.
