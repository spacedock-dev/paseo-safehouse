# Safehouse for Paseo

Safehouse limits what an agent can access on your Mac.
This plugin runs Paseo agents through [Agent Safehouse](https://github.com/eugene1g/agent-safehouse), which uses the native macOS sandbox, `sandbox-exec`.
The limits apply to the agent process and its child processes.
The sandbox reduces the damage that a mistaken command can cause outside the workspace.
For example, an agent can edit project files while the sandbox denies access to files outside the permitted locations.
The policy defines the exact limits. Network access is part of the default policy.

The Mac that runs the Paseo daemon must have Paseo 0.21 or later and Agent Safehouse installed.
If Safehouse is missing, the plugin shows installation guidance for that Mac.

## Start an agent

1. Mark Safehouse **Required** in Paseo Settings → Plugins.
2. Select your workspace, provider, and model in the Paseo picker.
3. Choose **On** or **Off** beside the lock in the composer and start the agent.

The first agent with Safehouse On sets up launch wrapping on the daemon. There is no separate setup step.

Each new draft starts with Safehouse On, including the first agent in a workspace.
Off starts that agent without Safehouse.
An Off choice stays Off if submission fails. The next new draft starts On.
The default policy permits writes in the workspace.
It includes built-in system, toolchain, temporary-directory, network, and harness access.
Extra directory grants and optional capabilities start empty.
The plugin protects policy files and its enforcement state.

New Claude and Codex agents run normal commands without harness approval prompts inside Safehouse.
Claude uses `bypassPermissions`. Codex uses Full Access with approvals disabled.
Pi has no selectable permission mode. Its built-in tools already run without this approval flow.
Safehouse still enforces the process limits. Extensions and custom hooks can ask questions or apply their own controls.

Callers without a composer choice use the saved workspace default from the Safehouse panel.
Agents use their original provider ID. Existing wrapped agents keep their sandbox on reopen.

## View an agent's access

A Safehouse session has a lock in its composer.
The lock opens the Safehouse panel for that session's workspace.
Its status describes the policy prepared for the session.
It also identifies a changed policy or a missing launch record.
Hover over the lock or use keyboard focus to see the status and panel action.

On narrow screens, Paseo places plugin controls in the model menu.
The status pill remains visible while the inline control is unavailable.
Older Paseo versions also use the status pill.

## Change access

An optional `.safehouse` file adds access for a workspace.
Without this file, the default policy applies.

1. Open the **Safehouse** panel.
2. Edit the policy or add access in the fields.
3. Select **Review and apply**.
4. Select **Save policy**.
5. Reload the selected Safehouse agent.

Reload applies the saved policy and preserves the conversation and provider.
Running agents keep their prepared access until replacement.
Invalid policies block a launch. The plugin does not retry outside Safehouse.

## Git worktrees

A workspace can be a linked git worktree, made by `git worktree add` or by Paseo's worktree workspaces.
All checkouts of a repository share one git folder, such as `<main checkout>/.git`.
That folder holds the git settings and hooks for every checkout.

By default, a Safehouse agent in a linked worktree can write this folder, so it can commit, switch branches and fetch.
This has a risk. Code that an agent puts in the shared git hooks or settings runs in later git commands outside Safehouse, in this checkout and in the other checkouts of the repository.
An ordinary repository checkout has the same exposure, because its `.git` folder is inside the workspace.

To make the shared git folder read-only:

1. Open the **Safehouse** panel.
2. Read the text under **Git worktree**.
3. Select **Protect shared git settings**.
4. Reload the Safehouse agent.

The choice applies to every worktree of the repository, including new Paseo worktree workspaces.
With protection On, the agent can run `git status`, `git log` and `git diff`.
Git commands that write fail with "Operation not permitted", for example `git add`, `git commit`, `git switch`, `git stash`, `git fetch` and `git tag`.
`git push` sends commits but cannot update the local copy of the remote branch.
Run these commands outside Safehouse.
The lock status of a protected agent ends with "git read-only".
**Allow shared git writes** turns protection Off after reload.
If the saved choice is unreadable or invalid, protection stays On until you select a button again.

A `.safehouse` grant that includes the shared git folder makes it writable again.

Safehouse denies the Paseo home folder to sandboxed sessions. A worktree that Paseo creates in its default location, inside that folder, does not work with Safehouse. To use Paseo worktrees, set the worktree root outside the Paseo home.

## External tools and daemon access

External MCP services have their own permissions.
An agent can ask these services to act outside its process sandbox.
Each service therefore needs its own access review.

**Allow Paseo daemon access** defaults to Off.
Off blocks direct access to the captured local daemon endpoints and daemon homes.
On gives CLI/API access to the whole daemon after launch or reload.
That authority includes other workspaces, other agents, and operations outside this sandbox.
It is not limited to the current workspace.

If you intend to grant that authority, select **Allow Paseo daemon access**.
Then select **Save daemon access**.
Reload the selected Safehouse agent.
On also gives agents the native Paseo tools, including the browser tools when Paseo enables them. Treat On as authority over the whole daemon and every logged-in session in the Paseo browser, which all workspaces share.
External services and proxy routes retain their separate authority.

When an account-switching plugin selects a Claude or Codex account home at least two levels below the daemon home, a new Safehouse session can read and write only that home, even with daemon access Off. Links in the account home do not reach other daemon files.

One new agent can get daemon access without changing the workspace setting: create it with the label `paseo-safehouse.paseo-access=daemon`, for example `paseo run --label paseo-safehouse.paseo-access=daemon`. The choice is fixed at creation; later label or metadata changes do not change it, and the agent's workers do not inherit it. Daemon access includes the native Paseo tools as described above. `browser_upload` can pass the browser a host file through a workspace symlink.

## Supported providers

Safehouse wraps agent launches for providers that support Paseo's launch hook, including Claude, Codex, Pi, and Antigravity.
Paseo does provider discovery and other host operations outside the agent process.

Safehouse 0.7.0 no longer supports the `safehouse-*` providers generated by Safehouse 0.5; saved `safehouse-*` sessions cannot be reopened.
To continue a conversation from one, choose **Fork in a new tab** on a completed turn, select the original Paseo provider, and turn Safehouse **On** before sending.
Delete leftover `safehouse-*` entries from the daemon's Paseo provider settings (`agents.providers` in `~/.paseo/config.json`, or `$PASEO_HOME/config.json`) and restart the daemon.
Paseo stops the daemon if a required Safehouse plugin fails. Intentionally disabling or removing Safehouse clears that requirement.
