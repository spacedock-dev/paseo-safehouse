# Paseo Safehouse

[Agent Safehouse](https://github.com/eugene1g/agent-safehouse) limits agent access to files through the native macOS sandbox, `sandbox-exec`.
This plugin applies those limits to new [Paseo](https://github.com/getpaseo/paseo) agents by default.
An optional workspace `.safehouse` policy adds access.
You keep the normal model picker and conversations.

## Install

Install Paseo 0.21 or later and Agent Safehouse on the Mac that runs the Paseo daemon.
Then install this plugin:

```sh
paseo plugin install https://github.com/spacedock-dev/paseo-safehouse
paseo plugin require paseo-safehouse
```

You can also mark Safehouse **Required** in Paseo Settings → Plugins.
If Agent Safehouse is missing, use the composer installation link.
The panel links to the [official installation instructions](https://github.com/eugene1g/agent-safehouse#install).
Install Agent Safehouse on the daemon Mac with `brew install eugene1g/safehouse/agent-safehouse`.
The daemon must find `safehouse` through its PATH. A terminal can use a different PATH.

In the **Safehouse** panel, select **Check again**.
Detection preserves saved choices, unsaved panel edits, and existing agents.

The first sandboxed launch on a daemon sets up launch wrapping. It writes a launcher, a guard and provider profiles under the daemon's `safehouse/` directory.
A later launch sets up again when the daemon port, the plugin path or the saved `safehouse` executable changes, or after a plugin update changes those files.
A saved `safehouse` that still works is kept. If setup cannot complete, the launch is refused with the cause, and no agent starts without Safehouse.

## Use

1. Select your workspace, provider, and model.
2. Choose **On** or **Off** beside the lock in the Safehouse composer.
   Each fresh draft starts On, including the first agent in a new workspace.
3. Start the agent.

The composer shows On only after the draft contains an explicit choice.
If initialization fails, use **Retry Safehouse choice**. An Off choice remains Off through a failed submission.
After a successful submission, the next fresh draft starts On. Draft choices leave the saved workspace default unchanged.
Callers without draft metadata use the workspace default, or On when no choice is saved.
Open the **Safehouse** panel to view and change that default.
Without `.safehouse`, the workspace is writable and Safehouse supplies its built-in system, toolchain, network, temporary-directory, and harness access.
Plugin protections still apply. No extra directory grants, optional capabilities, or custom profiles apply.
Enabling Safehouse does not create a policy file.

New Safehouse Claude agents use `bypassPermissions`. New Safehouse Codex agents use Full Access with approvals disabled.
Normal commands run without harness approval prompts. Safehouse still enforces the process limits.
Pi has no selectable permission mode. Its built-in tools already run without this approval flow.
Extensions and custom hooks can ask questions or apply their own controls.
Existing and imported sessions retain their stored permission settings. Reload preserves the settings of newly created agents.

To change access:

1. Open the **Safehouse** panel.
2. Edit the policy or add access in the fields.
3. Select **Review access**.
4. Select **Save policy**.
5. Reload an existing Safehouse agent to apply the saved policy.

Saving a policy is optional. Invalid, unreadable, or symlinked policies block Safehouse launches.
Repair a reported launch error and retry. Safehouse never retries outside the sandbox.

The lock inside a Safehouse session's composer opens that session's workspace details.
Hover over the lock or use keyboard focus to see the prepared policy status and panel action.
The lock also has a screen-reader label. Ordinary sessions show no Safehouse lock.
On narrow screens, Paseo places plugin controls in the model menu.
The agent pill remains visible while the inline control is unavailable.
Unresolved session references retain the agent pill. Reload preserves the conversation and provider.
The workspace toggle applies to new agents. Existing wrapped agents keep their sandbox on reopen.
Paseo launches the selected provider through Safehouse when that provider supports launch wrapping.
This includes Claude, Codex, Pi, and supported plugin providers such as Antigravity.
The composer shows when wrapping is unavailable for a provider.

To continue a session saved with a generated safehouse-prefixed provider ID, choose **Fork in a new tab** on a completed turn.
Select the original Paseo provider and Safehouse **On** in the fork before sending. The fork starts a new session with the earlier chat attached.
Existing wrapped sessions reopen through the current launcher.
Paseo stops the daemon if a required Safehouse plugin fails. Intentionally disabling or removing Safehouse clears that requirement.

## Access limits

Safehouse restricts the agent process and its child processes.
The Paseo daemon and additional MCP services retain their own access permissions.
Extensions need explicit policy grants to read dependencies outside the permitted locations.

Each session uses a fixed access policy. Each new launch or reload resolves the policy paths again.
The [design](docs/design.md) explains the sandbox boundaries and limitations.

## Paseo daemon access is an escape route

**Allow Paseo daemon access** defaults to Off for each workspace.
On grants CLI/API access to the local daemon after launch or reload.
Daemon authority is all-or-none. It is not limited to this workspace or one child agent.
The daemon can operate other workspaces and agents and execute outside this sandbox.
Only allow access when you intend to give the agent that authority.

1. Open the **Safehouse** panel.
2. Select **Allow Paseo daemon access**.
3. Select **Save daemon access**.
4. Reload the selected Safehouse agent.
5. Ask the agent to run `paseo agent ls`.

The plugin supplies `PASEO_HOME` for the active daemon. The panel shows its path and an explicit `--home` diagnostic command.
On discovers the daemon host’s installed Paseo CLI and grants read access to its containing app bundle.
This supports renamed apps and user Applications directories.
This grant is part of the prepared snapshot; `.safehouse` stays unchanged.
On lets Safehouse processes reach this daemon through the Paseo CLI/API and the native Paseo tools. Paseo injects the tools when its setting `mcp.injectIntoAgents` is on, including the browser tools when Paseo enables them. On a daemon without a password, the agent tool endpoint needs no credential, so On gives this authority even without injection. All Paseo browser tabs share one logged-in profile. Treat On as authority over the whole daemon and every logged-in session in the Paseo browser.
Saving leaves the policy editor, `.safehouse`, automatic routing, provider, and conversation unchanged.
The panel shows each agent's prepared choice. A different saved choice requires reload.

Off blocks direct access to captured local daemon endpoints and daemon homes, even with explicit directory grants.
It does not revoke work already delegated to the daemon. Other services and proxy/relay routes can retain authority.
Running processes and detached descendants keep their prepared access until replaced.
Custom profiles can still restrict access with On.

One new agent can get daemon access without changing the workspace setting: create it with the label `paseo-safehouse.paseo-access=daemon`, for example `paseo run --label paseo-safehouse.paseo-access=daemon`. The choice is fixed at creation; later label or metadata changes do not change it, and the agent's workers do not inherit it. Daemon access includes the native Paseo tools as described above. `browser_upload` can pass the browser a host file through a workspace symlink.

## Development

Use a separate Paseo daemon for tests.

```sh
npm ci
npm run typecheck
npm test
```

The macOS tests require an installed Safehouse binary.
The [validation guide](docs/validation.md) describes the acceptance checks.
The [development workflow](docs/dev/README.md) defines the review process.

## License

[MIT](LICENSE)
