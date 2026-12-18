# Design

Safehouse for Paseo applies workspace policies to new agent processes on macOS.
This document specifies the intended behavior. The [validation plan](validation.md) defines the release gates.

## Workspace policy

New agents use Safehouse unless their draft choice, or inherited workspace choice, disables automatic routing.
Creation uses the request directory before any workspace ID or header exists.
An absent `.safehouse` selects default access without creating a file or routing record.
The file authorizes its declared access by default. Launch does not require a separate approval record.
The policy file and its custom profiles are trusted inputs for each new process.
Invalid directives, unavailable paths, and unsupported capabilities fail rather than fall back to an ordinary launch.

The panel offers **Review access** to inspect or edit directory grants, capabilities, and custom profiles.
The panel lists unavailable providers and their reasons.
**Save policy** writes the source file after preview and a check for concurrent edits.
Existing policy bytes remain unchanged unless the user edits them.
Default access includes the writable workspace and Safehouse’s built-in system, toolchain, network, temporary-directory, and harness access.
No additional directories, optional capabilities, or custom profiles apply. Fixed plugin protections remain active.
The panel can create a policy; optional capabilities start unselected.

The policy fingerprint includes the canonical workspace, source bytes, resolved grants, and custom profile contents.
It identifies launch snapshots and policy changes. Defaults and an empty file have the same effective fingerprint.
A separate edit revision distinguishes absence from an empty file. Each reviewed candidate retains its captured revision.
Concurrent source changes invalidate the review and preserve the draft until the user reviews access again.
Safehouse supplies baseline system, toolchain, network, and harness access. The panel distinguishes this baseline from additional grants.

New processes use the current policy. Running processes keep their captured snapshots.
If `.safehouse` disappears, subsequent launches and reloads use defaults.
Invalid, unreadable, oversized, non-regular, and symlinked sources block Safehouse launches.
Their stored providers do not change to ordinary providers automatically.

## User interface

Paseo 0.21 supplies a per-draft Safehouse Select in workspace and New workspace composers.
The lock control offers **On** and **Off**, which set a boolean `paseo-safehouse.launch` agent metadata key.
A layout effect initializes missing draft metadata to true, including New workspace drafts. It preserves existing true and false values.
The control shows a choice only after its current composer snapshot contains a boolean.
Pending initialization shows neutral feedback. A rejected initialization shows an error and an explicit retry action.
Callers without metadata use the saved workspace choice at creation, or On when no choice is saved.
Only absent or boolean metadata is accepted; malformed present values, including raw null, reject creation.
The SDK removes the key when `setMetadata` receives null; it does not send that null as a choice.
An explicit boolean skips the inherited routing record, including a malformed record. Absent metadata requires a valid saved record.
Existing wrapped agents retain their stored provider and route on reload.
Each draft owns its metadata. Paseo resets the consumed draft after successful submission and retains it on retry.

The client registers the composer only when `addComposerItem`, `useComposer`, `Select`, and the daemon's metadata capability are present.
The manifest requires Paseo 0.21 for daemon-level required plugins and session launch wrapping.
The existing 5-second refresh retries capability discovery; an RPC failure keeps the fallback header until discovery succeeds.
Missing or unusable executable results still carry the composer metadata capability.

A capable client and daemon show no workspace header. The Safehouse panel displays and edits the workspace default on both versions.
Older and mixed hosts retain this header:

| Workspace state                     | Header                | Action                       |
| ----------------------------------- | --------------------- | ---------------------------- |
| No policy, ready providers          | Safehouse On          | Inspect defaults or add access |
| Saved Off choice                    | Safehouse Off         | Enable automatic Safehouse   |
| Valid policy and ready providers    | Safehouse On          | Inspect or edit access       |
| Invalid policy or unreadable inputs | Safehouse error       | Show the specific error      |
| Plugin not Required                 | Safehouse setup       | Mark Safehouse Required         |
| Non-macOS host                      | Safehouse unavailable | Explain the host requirement |

The header describes automatic routing. Its menu changes the workspace choice or opens the policy panel. The panel shows error details.
The user selects ordinary providers and models in Paseo’s existing picker.

Each agent’s status describes its own launch policy, not the current workspace policy.
Policy preparation alone does not prove that a process entered the sandbox.
The initial implementation reports a prepared policy until runtime evidence supports a stronger status.

On Paseo 0.21, an existing Safehouse agent shows one Lock action inside its composer.
Its accessible label distinguishes prepared, changed, missing launch records, and unavailable current policy. A session in a protected git worktree adds ` · git read-only`.
The action opens the agent's workspace panel through an explicit workspace ID, regardless of focus.
Older hosts retain the pill above the composer.

Each workspace status refresh publishes `paseo-safehouse.session: { agentId, workspaceId }` on its owned Safehouse agents.
Both IDs come from the daemon's agent record. Publication patches only this metadata key when its value differs.
Publication failures leave receipt status available and retry on the next refresh. Lifecycle hooks never publish metadata.
The reference is a mutable UI locator. It grants no authority and does not prove preparation or sandbox entry.

The agent composer uses its existing refresh timer to resolve the referenced workspace's status.
It requires a matching agent ID and provider in that status before it shows the lock.
Missing, malformed, unmatched, or failed references retain the pill. A changed target discards prior results and ignores late responses.
Each mounted inline action reports readiness. The registration hides its agent's pill until the last ready instance loses readiness or unmounts.
If status fails, the last-known session action remains available with an unavailable label. A successful status refresh removes obsolete session actions.
The header menu selects **Enable automatic Safehouse**, **Disable automatic Safehouse**, or **Review policy**.
The selection applies across clients until changed. It leaves policy bytes and running agents unchanged.
The daemon stores one atomic record per canonical workspace beneath protected `safehouse/workspaces/` state.
Malformed records block creation. Disable requires a resolvable workspace but does not parse the policy.
Explicit enable persists without a policy. New launches then use defaults.
Executable availability takes precedence over the saved routing choice in the header. The panel reports both the saved choice and policy errors.
Existing Safehouse agents use the current file or defaults on resume, regardless of automatic routing.
When current policy resolution fails, receipts retain their preparation status and show that the current policy is unavailable.

On older hosts, the header changes a shared workspace choice. Concurrent launches can observe the same choice.

## Executable availability

The host-only `safehouse.availability` RPC takes no workspace input.
Workspace status uses the same read-only probe and retains its required workspace identity.
Both report available, missing, unusable, or unsupported. Missing and unusable produce the workspace state `unavailable`.
The probe checks the saved absolute executable first, then the daemon PATH if that path is inaccessible.
It runs the existing bounded help command to require policy support. Non-macOS hosts skip the executable probe.
A saved executable that fails its help check remains unusable until repaired or explicitly replaced through provider refresh.

A usable saved path remains available outside PATH.
When the saved path is no longer executable, the next sandboxed launch sets up again with the `safehouse` on the daemon PATH.
Detection preserves installation records, policies, workspace choices, receipts, and running agents.
The panel retains unsaved edits during polling and **Check again**.

The panel supplies daemon-Mac installation instructions, an official link, and **Check again**.
The Paseo 0.21 composer supplies installation instructions and Check again, and retains the header fallback on older hosts.
Executable availability does not promise provider configuration or valid workspace policy.
The availability RPC also returns the daemon metadata capability and per-provider availability for the composer.
The generic composer has no workspace identity. Its host guidance links to installation instructions without choosing a workspace tab.

## Launch architecture

Safehouse requires Paseo 0.21 or later. Mark the plugin **Required** before launching sandboxed agents.
Paseo checks required plugins at daemon startup and stops the daemon if one crashes.
The operator can intentionally disable or remove a required plugin. Those actions clear the daemon requirement.

1. Setup writes a shared launch wrapper, guard, and provider profiles to the protected Safehouse state.
   It writes the installation record after those files exist. The setup RPC does not update the provider registry.
   Every sandboxed create, opening, reload and policy review checks the record first. The record is current when it names this daemon's home, port and plugin path,
   its saved `safehouse` is executable, and the launcher, guard and profiles that this version renders exist at the saved paths.
   Otherwise, on a daemon where the plugin is Required, the call runs setup and continues. Setup runs one at a time per daemon, and a waiting call reuses a record that became current.
   Without Required, the call is refused and nothing is written. Status and availability checks never write. A setup failure refuses the launch with its cause.
2. The create hook preserves the original provider and model. It validates the current workspace policy and checks the provider snapshot for launch-wrap support.
   A sandboxed create requires the daemon's Safehouse plugin to be enabled and required. A create with Safehouse Off keeps its configuration.
3. The opening hook checks required status again. It records the agent's wrap route and returns a launch wrapper with the prepared policy environment.
   A previous wrapped agent retains its route across resume and reload even if the workspace default is Off.
4. Paseo passes the harness executable and arguments to the wrapper. The wrapper validates the snapshot and protects the executable and plugin state before invoking Safehouse.

The published provider snapshot also supplies the composer with the reasons a provider cannot be wrapped.
When a sandboxed agent switches providers, Safehouse checks the original workspace and the target's launch-wrap support.
It prepares a separate target receipt. Paseo commits the selected provider after it opens the target.
Earlier protected routes remain available for opens of their original provider.

Existing wrapped agents keep their protected routes after setup. Safehouse 0.7.0 refuses creation and open of leftover `safehouse-*` providers from 0.5 and directs users to remove those entries from `agents.providers` and fork completed turns onto the original provider with Safehouse On. Any receipt without a wrap route fails closed on open.
Paseo's provider discovery, terminal hooks, and host services run outside this session wrap.

### Policy snapshots

The plugin copies the resolved effective policy into protected state outside the workspace.
Each snapshot contains canonical grants and copies of custom profiles.
`SAFEHOUSE_WORKDIR` selects the snapshot directory. An explicit grant supplies access to the actual workspace.
The harness retains the actual workspace as its process directory.
State paths use the canonical daemon home, so a symlinked `--home` launches.

The plugin removes inherited policy overrides from session environment and applies its own values.
Fixed final restrictions protect plugin state, snapshots, and plugin code.
Off snapshots also restrict daemon homes and captured local endpoints.
Changing a source file after preparation cannot change the prepared snapshot.
The opening hook resolves the source again before preparing the snapshot. Later source changes affect only subsequent processes.

The fixed restrictions name fixed paths.
They hold only while each protected folder is outside the workspace and outside every read-write grant.
A process that can write a folder containing a protected folder can rename the containing folder and reach the protected contents at the new path.
A plugin checkout inside a sandboxed workspace or grant meets that condition, so plugin development is done outside the sandbox.
A grant on a folder that contains the daemon home or the installed plugin meets it too.

Safehouse trims whitespace around each configured path.
Resolution therefore rejects a workspace or grant whose canonical path begins or ends with whitespace, and the policy file and editor reject a quoted path with edge whitespace.

Like Safehouse run from a shell, the plugin fixes a process's access when that process launches, and every launch and reload resolves the policy's paths again.
The snapshot denies the managed process writes to `.safehouse` and to each resolved profile file at its path.
It does not stop the process from changing other files, links, or folders it can write, so a later launch or reload at the same paths can resolve to a different policy or grant.
That includes a link or folder on the way to a grant or profile, a granted file, the workspace folder itself, and a symbolic link through which the workspace was opened.
A later launch uses whatever the paths lead to then.

#### Git worktrees

Safehouse grants git access only to a workdir that is a worktree root, and the snapshot is the workdir. Resolution therefore runs Safehouse 0.12.0's filesystem detection on the workspace and records the result in the digest.
The snapshot writes the grants after the user's grants, so the fixed restrictions still win:

- A linked worktree gets `add-dirs=<common dir>`, such as `<main>/.git`. This covers every branch's refs, the object store, every worktree's index, and `.git/config` and `.git/hooks`, which a later unsandboxed git command in another checkout uses. An ordinary repository workspace already holds the same files.
  With **Protect shared git settings** On for the repository, the line is `add-dirs-ro=<common dir>` instead, and nothing else in the snapshot changes. Git reads work; every git write fails, because each one needs a lock or file in the common dir. No partial write rule is safe: while any path in the common dir is writable, the agent can place a symbolic link there, by a `renamex_np(RENAME_SWAP)` or by moving in a folder that holds one, and a later unsandboxed git command writes agent text through it, for example into a hook. A `.safehouse` or account grant that covers the common dir still makes it writable.
- The main checkout and the other linked worktrees get `add-dirs-ro`, which includes their untracked files. A main checkout workspace gets only these read-only grants.

Each link must point back, so files a sandboxed process can write cannot aim a later launch at another folder: the active admin dir is `<common>/worktrees/<id>`, and the common dir holds a `HEAD` file and `objects` and `refs` folders; that admin dir's `gitdir` names `<workspace>/.git`; and a listed worktree's `.git` names its admin dir. A worktree moved without `git worktree repair` fails the second check and gets no git access, though git and Safehouse accept it.
Detection reads only regular files under 4 KB, follows no `.git` link, and never runs git. It omits Safehouse's git-command fallbacks for other layouts and any path a configuration value cannot express. A worktree added later reaches only later launches. The grants appear in the snapshot's `.safehouse` and in Safehouse's `--explain` output, not in the panel's list.

### Protect shared git settings

The panel's **Git worktree** section appears only when status reports a git common dir for the workspace, that is, in a linked worktree.
The choice is per repository, so every linked worktree of a repository, including each new Paseo worktree workspace, shares it.
It is stored in `safehouse/repos/<canonical-common-dir-hash>.protect-shared-git.json` as `{commonDir, enabled}`, written atomically.
A missing record means Off, which keeps the 0.5.1 write grant and digest.
The reader accepts only a regular file of at most 4 KB whose `commonDir` matches and whose `enabled` is a boolean. Any other file is invalid; an invalid record protects, and status reports `protectSharedGit: null` so the panel asks for a new choice.
The state folder is denied to the sandbox, so an agent cannot change the choice.

The opening reads the choice only when detection finds a common dir. The preparation digest adds `protectSharedGit: true` only for a protected linked worktree, so every other workspace keeps the 0.5.1 digest, and an agent prepared under the other choice shows **Changed / Reload required**.
The receipt and status record `protectSharedGit` for a linked worktree session, and the session label then ends with ` · git read-only`.
Running processes keep their prepared access until reload.

### Workspace daemon access

The panel stores **Allow Paseo daemon access** in `safehouse/workspaces/<canonical-cwd-hash>.daemon-access.json`.
The protected record contains `cwd` and `enabled`. A missing record means Off; an invalid or unreadable record blocks launch.
A separate save serializes revision checks and atomic replacement per workspace within the plugin process.
This save does not modify the policy source or routing record. Stale saves retain the client draft.

Each opening captures the choice, active home, default home, and their available local TCP ports.
The effective preparation digest includes that capture and the policy digest. Receipts record the prepared choice.
Older receipts show unknown access and require reload. Saving does not change existing snapshots.
On adds a writable grant for the canonical active home. It omits the daemon restrictions.
On resolves the daemon process’s `PASEO_CLI` hint, then its PATH, and adds the resolved CLI app bundle as a read-only grant.
When neither selects a CLI, discovery checks the current runtime’s resources or executable path for its app bundle.
The fallback requires an executable `Contents/Resources/bin/paseo` inside that same canonical bundle.
An explicit invalid hint or a selected non-bundled CLI supplies no implicit grant. Discovery does not scan directories or use provider-specific PATH values.
The preparation digest includes that path. Off omits this implicit app grant; explicit policy grants retain their normal behavior.
Off appends daemon restrictions after custom profiles. Unconditional protection still covers plugin state, code, executables, policy sources, and snapshots.
The Off guard applies to agent launches. Paseo runs provider discovery on the daemon host.

The active installation must use loopback TCP. Port restrictions cover IPv4, IPv6, and hostname aliases through the existing `*:port` matcher.
The matcher can also block remote hosts on the same port. Unix sockets beneath the protected homes remain denied with Off.
Endpoint changes require fresh preparation. This mechanism does not monitor network changes in running processes.
Remote, proxy, relay, other service routes, and previously delegated work remain outside this direct-process boundary.
On permits sandbox escape through the daemon. It does not override restrictive user profiles. On also allows the native Paseo tools: Paseo injects them when `mcp.injectIntoAgents` is on, and on a daemon without a password the agent MCP endpoint serves the full catalog, browser tools included, without a credential.

One new agent can get daemon access without changing the workspace setting: create it with the label `paseo-safehouse.paseo-access=daemon`, for example `paseo run --label paseo-safehouse.paseo-access=daemon`. The choice is fixed at creation; later label or metadata changes do not change it, and the agent's workers do not inherit it. Daemon access includes the native Paseo tools as described above. `browser_upload` can pass the browser a host file through a workspace symlink.
Only the opening with reason `create` reads the value, and it writes `safehouse/agents/<agent-id-hash>.access.json` once with an exclusive link. Later openings read only that record; an agent without one uses the workspace setting. An unknown value, or a label and metadata that differ, fails creation. Effective access is the workspace setting OR `daemon`. Receipts and status record `paseoAccess`, and status compares each agent with its own effective digest.

### Account homes

An account-switching plugin can select an account home at session open. Claude providers pass `CLAUDE_CONFIG_DIR` and `CLAUDE_SECURESTORAGE_CONFIG_DIR`, and Codex providers pass `CODEX_HOME` and `CODEX_SQLITE_HOME`. Other bases, including Pi, pass no account names. Only prepared launches pass them; catalog discovery uses the harness's default home.
The opening hook cannot see these values, because Paseo runs opening hooks in plugin-id order and a switcher can run after Safehouse. The host-side launcher therefore checks each non-empty value before it starts Safehouse:

1. The value must be an absolute path to an existing directory. The launcher resolves it with `cd -P` and `pwd -P`.
2. The resolved path cannot contain `"`, `\` or control characters, because it goes into a Seatbelt string.
3. A path in `<daemon home>/safehouse`, the daemon home itself, or a directory one level below the daemon home stops the launch.
4. A path at least two levels below the daemon home gets a read and write grant for its subtree, and metadata-only grants for each ancestor up to the daemon home. Codex resolves the path and needs this metadata. Metadata does not permit a listing.
5. A path outside the daemon home passes without a grant. Policy and the Safehouse harness profiles decide its access.

A failure stops the launch with exit 78 and names the variable. The launcher passes the values unchanged. It writes the grants to `account-<pid>.sb` in the protected snapshot and appends that profile after the snapshot's Off deny and before the fixed guard, so plugin state stays denied. An `--add-dirs` grant would lose to the Off deny.
The grant does not follow links. A link inside the home reaches its target only when policy already allows the target. With Off, links to shared files elsewhere in the daemon home stay denied; a switcher that keeps shared files there needs daemon access On.
The two-level rule stops a grant of the whole home or of Paseo's top-level state. It does not identify every directory that Paseo owns: a trusted source that names a directory such as `<home>/agents/<name>` receives that subtree. Values come only from provider configuration, Paseo and enabled plugins.
Each launch reads the values at that opening, so a new session after a switch gets only the new home. Running sessions keep their grant. The next sandboxed launch after an update replaces older launchers, which drop the account variables.

### Provider discovery

Paseo populates the model picker through the original provider before an agent opens.
That discovery runs on the daemon host. The launch wrap applies when the agent opens.
The provider selects its default model if the create request omits one.
Pi session extensions use the existing provider configuration and need policy access to dependencies.

### Provider permission modes

For Claude, the creation hook selects `modeId: bypassPermissions` after provider and policy validation.
Paseo maps this mode to SDK `permissionMode: bypassPermissions` and supplies `allowDangerouslySkipPermissions: true`.
These SDK keys are not valid Claude `providerOptions`.
This applies to Claude and its configured derivatives.
Pi has no selectable permission mode. Its built-in tools run without a normal command approval flow.
Pi configuration remains unchanged. Extensions and custom hooks can retain their own controls.
For Codex, the creation hook selects **Full Access** after provider and policy validation.
It copies `providerOptions` and sets `sandbox_mode: danger-full-access` and `approval_policy: never`.
These explicit values override conflicting request configuration and provider defaults, which take precedence over the selected mode.
Safehouse enforces the outer process boundary. Codex does not create an inner sandbox or request tool approvals.
Other provider options and the selected model remain intact. The hook does not mutate the caller’s request.
Explicit tool restrictions remain intact.
Ordinary launches with a saved Off choice retain their selected mode and provider options.

Paseo stores the normalized Claude mode and Codex values with each new managed session and supplies them during native resume.
The opening hook validates the current workspace policy and prepares the outer sandbox snapshot.
Resume support covers sessions created with this normalization. Existing and imported sessions retain their stored settings.
The opening hook cannot change permission modes or provider options. Stored-session migration requires a separate design.

### Reload and resume

A running process retains its launch policy.
Reload validates the current policy, stops the selected process, and resumes its native conversation under a new snapshot.
Other agents continue running. Resume must preserve conversation history without repeating the initial task.
Detached descendants can retain the previous sandbox policy.

## Security boundary

Safehouse restricts the harness process and its children. The Paseo daemon remains outside that sandbox.
Daemon-side tools, MCP services, and external services have separate authority.
Explicit creation MCP maps and hook-local MCP maps and tools pass through unchanged.
Wrapped providers copy the source provider's `paseoTools` policy. When the daemon enables injection, Paseo adds its tool bridge to every Safehouse agent; without daemon access, the port guard blocks the bridge and the agent has no Paseo tools.
Off snapshots protect daemon homes and captured control ports. On grants direct CLI/API access with whole-daemon authority.
The daemon and plugin host remain trusted.
Additional MCP services can provide access outside the process sandbox. Users must consider each service's authority.
Other enabled plugins are not prohibited.
Harness-native services and enabled credentials retain their own authority.

Automatic workspace routing depends on an active plugin.
The installed API cannot enforce workspace routing after the plugin is disabled or removed.
For a wrapped session, a preparation or launch failure stops the open.

## Future upstream API opportunities

These improvements are outside the first beta requirements.

| Opportunity | Useful upstream API | Current approach or limitation |
| --- | --- | --- |
| Per-draft Safehouse choice and readiness | Creation-form contribution with persisted, namespaced draft values | Workspace header menu governs subsequent launches across clients. See [launch controls](launch-controls.md). |
| Safe launch for provider adapters | Session launch wrapper and required plugin | Wraps providers whose snapshot advertises launch-wrap support. Discovery and host operations run outside the session wrap. |
| Sandboxed provider discovery | Catalog hook with explicit configuration and launch context | Discovery runs separately on the daemon host. |
| Final external-capability visibility | Final merged MCP/tool inventory and an optional veto | Disclose external authority; hook-local maps cannot establish global filtering. |
| Permission changes during reopen | Supported mutation of effective provider options before resume | Persist compatible creation options and test native resume. |
| Sandboxed workspace tools | Scoped terminal execution and environment APIs | [Workspace capabilities](workspace-capabilities.md) remains a separate design draft. |
| Sandboxed agent coordination | Scoped agent creation, messaging, and completion APIs | [Agent coordination](agent-coordination.md) remains a separate design draft. |
