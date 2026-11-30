import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import {
  useRpc,
  openExternalUrl,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import {
  headerLabel,
  installationUrl,
  statusRpc,
  routingRpc,
  daemonAccessRpc,
  experimentalWrapRpc,
  protectSharedGitRpc,
  setupRpc,
  previewRpc,
  saveRpc,
  reloadRpc,
} from "../shared/contracts";
import { emptyPolicy, renderPolicy, type Policy } from "../shared/policy";

export const routingErrors = new Map<string, string>();

type Status = Awaited<
  ReturnType<
    ReturnType<typeof useRpc<typeof statusRpc.input, typeof statusRpc.output>>
  >
>;
type Reviewed = {
  revision: string;
  digest: string;
  raw: string;
  readOnly: string[];
  readWrite: string[];
  enable: string[];
  profiles: { path: string; content: string }[];
};
export function SafehousePanel({
  workspaceId,
  theme,
  layout,
}: PluginWorkspacePanelProps) {
  const saveDaemonAccess = useRpc(daemonAccessRpc), setRouting = useRpc(routingRpc), setExperimentalWrap = useRpc(experimentalWrapRpc),
    setProtectSharedGit = useRpc(protectSharedGitRpc);
  const [accessDraft, setAccessDraft] = useState(false),
    [accessDirty, setAccessDirty] = useState(false),
    [accessRevision, setAccessRevision] = useState("");
  const getStatus = useRpc(statusRpc),
    setup = useRpc(setupRpc),
    preview = useRpc(previewRpc),
    save = useRpc(saveRpc),
    reload = useRpc(reloadRpc);
  const [data, setData] = useState<Status | null>(null),
    [error, setError] = useState(""),
    [routingError, setRoutingError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [raw, setRaw] = useState(""),
    [revision, setRevision] = useState(""),
    [source, setSource] = useState<Status["policySource"]>(null),
    [dirty, setDirty] = useState(false);
  const [draft, setDraft] = useState<Policy>(emptyPolicy),
    [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const colors = theme.colors;
  const text = { color: colors.foreground, fontSize: 14 };
  const muted = { color: colors.foregroundMuted, fontSize: 13 };
  const input = {
    ...text,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
    minHeight: 44,
    backgroundColor: colors.surface0,
  };
  async function refresh() {
    const next = await getStatus({ workspaceId });
    setData(next);
    return next;
  }
  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const next = await getStatus({ workspaceId });
        if (active) {
          setData(next);
          setRoutingError(routingErrors.get(workspaceId) ?? "");
        }
      } catch (e) {
        if (active) setError(String(e));
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [workspaceId, getStatus]);
  useEffect(() => {
    setDirty(false);
    setAccessDirty(false);
    setReviewed(null);
    setError("");
    setMessage("");
    setData(null);
    setDraft(emptyPolicy());
  }, [workspaceId]);
  useEffect(() => {
    if (data && !dirty) {
      setRaw(data.raw ?? "");
      setRevision(data.revision);
      setSource(data.policySource);
      setDraft(emptyPolicy());
    }
  }, [data?.revision, data?.policySource, dirty]);
  useEffect(() => {
    if (reviewed && data && (reviewed.revision !== data.revision || data.policySource === null)) setReviewed(null);
  }, [data?.revision, data?.policySource, reviewed]);
  useEffect(() => {
    if (data && !accessDirty) {
      setAccessDraft(data.daemonAccess);
      setAccessRevision(data.daemonAccessRevision);
    }
  }, [data?.daemonAccessRevision, accessDirty]);
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      await refresh().catch((e) => setError(String(e)));
    }
  }
  function button(label: string, onPress: () => void, disabled = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        disabled={busy || disabled}
        style={{
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 8,
          padding: 10,
          opacity: busy || disabled ? 0.5 : 1,
        }}
      >
        <Text style={text}>{label}</Text>
      </Pressable>
    );
  }
  function edit(next: Policy) {
    setDraft(next);
    setDirty(true);
    setReviewed(null);
  }
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{
        padding: layout.compact ? 16 : 24,
        gap: 18,
        maxWidth: 850,
        width: "100%",
        alignSelf: "center",
      }}
    >
      <View style={{ gap: 5 }}>
        <Text style={{ ...text, fontSize: 23, fontWeight: "500" }}>
          Safehouse
        </Text>
        <Text style={muted}>
          {data ? headerLabel(data.state) : "Checking workspace…"}
        </Text>
        <Text selectable style={muted}>
          {data?.cwd}
        </Text>
      </View>
      <Text style={muted}>
        Applies to new agents in this workspace across clients. Explicit Safehouse providers always use Safehouse. Existing agents keep their provider.
      </Text>
      <Text style={muted}>
        Safehouse limits the agent process and its children. Additional MCP
        services can provide access outside that sandbox.
      </Text>
      <Text style={muted}>
        Plugin providers such as Antigravity use Safehouse only when the host can wrap their sessions. Unless the host requires this plugin, this also needs the experimental setting below. Keep daemon access Off for them. Discovery and host checks run outside the sandbox.
      </Text>
      {error || routingError ? (
        <Text
          accessibilityRole="alert"
          style={{ color: colors.statusDanger }}
          selectable
        >
          {error || routingError}
        </Text>
      ) : null}
      {message ? (
        <Text accessibilityRole="alert" style={text}>
          {message}
        </Text>
      ) : null}
      {data?.error ? (
        <Text style={{ color: colors.statusDanger }} selectable>
          {data.error}
        </Text>
      ) : null}
      {!data ? (
        <Text style={muted}>Loading workspace…</Text>
      ) : data.platform !== "darwin" ? (
        <Text style={muted}>A macOS daemon host is required.</Text>
      ) : (
        <>
          <View style={{ gap: 8 }}>
            {data.availability !== "available" ? <>
              <Text style={text}>Install or repair Agent Safehouse on the Mac that runs the Paseo daemon.</Text>
              <Text selectable style={muted}>{data.availabilityError}</Text>
              <Text selectable style={text}>brew install eugene1g/safehouse/agent-safehouse</Text>
              <Text style={muted}>The daemon must find safehouse through its PATH. A terminal can use a different PATH. After changing the daemon's PATH, relaunch the daemon through its normal launcher so it receives the new environment. Then select Check again and Refresh providers.</Text>
              {button("Installation instructions", () => void action(async () => { await openExternalUrl(installationUrl); }))}
            </> : !data.configured ? <Text style={muted}>Safehouse is available. Select Refresh providers to configure its current executable path.</Text> : null}
            <Text style={muted}>Automatic Safehouse: {data.routingEnabled ? "On" : "Off"}. Detection keeps this saved choice and existing agents unchanged.</Text>
            {button(data.routingEnabled ? "Disable workspace default" : "Enable workspace default", () => void action(async () => {
              await setRouting({ workspaceId, enabled: !data.routingEnabled });
              routingErrors.delete(workspaceId);
              setRoutingError("");
              setMessage("Workspace default saved. Explicit draft choices and existing agents keep their settings.");
            }))}
            {button("Check again", () => void action(async () => {}))}
            {button("Refresh providers", () => void action(async () => {
              await setup({});
              setMessage("Safehouse providers refreshed.");
            }), data.availability !== "available")}
            {data.availability === "available" ? <Text style={muted}>Refresh providers uses the daemon's PATH. Keep safehouse on that PATH even if the saved executable still works.</Text> : null}
            {Object.entries(data.unavailable).map(([provider, reason]) => (
              <Text key={provider} selectable style={muted}>{provider}: {reason}</Text>
            ))}
            <Text style={text}>Experimental: sandbox plugin-supplied providers (for example Antigravity)</Text>
            <Text style={muted}>This Paseo host cannot require Safehouse to stay active for these agents. If the Safehouse plugin is disabled, removed or fails, the next open of such an agent starts it without Safehouse, and Paseo shows no error. A stricter guarantee needs upstream Paseo changes (plugin-required-active).</Text>
            <Text style={muted}>Saved: {data.experimentalWrap === null ? "unreadable or invalid; choose again" : data.experimentalWrap ? "On" : "Off"}. Applies to new agents on this daemon. Existing agents keep their route.</Text>
            {data.launchWrapHost ? null : <Text style={muted}>This setting needs a Paseo version with the launch wrapper.</Text>}
            {[true, false].filter((enabled) => data.experimentalWrap !== enabled && (data.launchWrapHost || !enabled)).map((enabled) => (
              <View key={String(enabled)}>
                {button(enabled ? "Turn on experimental wrap" : "Turn off experimental wrap",
                  () => void action(async () => { await setExperimentalWrap({ enabled }); }))}
              </View>
            ))}
          </View>
          {data.gitCommonDir ? <View style={{ gap: 8 }}>
            <Text style={{ ...text, fontWeight: "500" }}>Git worktree</Text>
            <Text selectable style={muted}>This workspace is a linked git worktree. All checkouts of this repository share the git folder {data.gitCommonDir}. That folder holds the git settings and hooks for every checkout.</Text>
            <Text style={muted}>Protect shared git settings: {data.protectSharedGit === null ? "the saved choice is unreadable or invalid, so protection applies. Choose again." : data.protectSharedGit ? "On." : "Off."} The choice applies to every worktree of this repository, for new Safehouse agents and reloaded agents.</Text>
            <Text style={text}>With Off, agents can commit, switch branches and fetch. Code that an agent puts in the shared git hooks or settings runs in later git commands outside Safehouse, in this checkout and in the other checkouts of this repository. An ordinary repository checkout has the same exposure, because its .git folder is inside the workspace.</Text>
            <Text style={muted}>With On, the shared git folder is read-only. Agents can read history, status and diffs. Git commands that write, such as git add, git commit, git switch, git stash, git fetch and git tag, fail with "Operation not permitted". Run these commands outside Safehouse.</Text>
            {[true, false].filter((enabled) => data.protectSharedGit !== enabled).map((enabled) => (
              <View key={String(enabled)}>
                {button(enabled ? "Protect shared git settings" : "Allow shared git writes", () => void action(async () => {
                  await setProtectSharedGit({ workspaceId, enabled });
                  setMessage("Saved for every worktree of this repository. Reload an existing Safehouse agent to apply this change.");
                }))}
              </View>
            ))}
          </View> : null}
          <View style={{ gap: 8 }}>
            <Pressable accessibilityRole="checkbox" accessibilityLabel="Allow Paseo daemon access"
              accessibilityState={{ checked: accessDraft }} disabled={busy}
              onPress={() => { setAccessDraft(!accessDraft); setAccessDirty(true); }}>
              <Text style={text}>{accessDraft ? "☑" : "☐"} Allow Paseo daemon access</Text>
            </Pressable>
            <Text style={muted}>Saved: {data.daemonAccess ? "On" : "Off"}. Applies to future Safehouse processes in this workspace; ordinary agents remain ordinary.</Text>
            <Text selectable style={muted}>Local daemon: {data.daemonHome}</Text>
            <Text style={text}>Daemon access is all-or-none. It is not limited to this workspace or one child agent. The daemon can operate other workspaces and agents and execute outside this sandbox. Allow access only when you intend to give the agent that authority.</Text>
            <Text style={muted}>Off blocks direct access to this local daemon from newly prepared Safehouse processes. Other services, proxy/relay routes and work already delegated to the daemon can retain authority. On gives CLI/API access and the native Paseo tools, including browser tools when Paseo enables them. Treat On as authority over the whole daemon and the logged-in sessions in the Paseo browser.</Text>
            {accessDirty && accessRevision !== data.daemonAccessRevision ? <Text style={muted}>Saved choice changed in another client. Your draft is retained.</Text> : null}
            {button("Save daemon access", () => void action(async () => {
              try {
                await saveDaemonAccess({ workspaceId, enabled: accessDraft, revision: accessRevision });
                setAccessDirty(false);
                setMessage("Saved. Reload an existing Safehouse agent to apply this change.");
              } catch (e) {
                const next = await refresh();
                setAccessRevision(next.daemonAccessRevision);
                throw e;
              }
            }), !accessDirty || !data.daemonAccessRevision)}
            <Text style={muted}>Refresh providers once for an existing installation. Saving does not restart agents. Running processes and detached descendants keep their prepared access until replaced.</Text>
            <Text selectable style={muted}>With On, run paseo agent ls. Diagnostic: paseo agent ls --home {JSON.stringify(data.daemonHome)}</Text>
          </View>
          <Text style={muted}>
            {data.policySource === "defaults"
              ? "Safehouse defaults. No .safehouse file. The workspace is writable. Safehouse’s built-in access and plugin protections apply. Saving a policy is optional."
              : data.policySource === null ? "Repair the workspace policy file before reviewing or saving access." : "The workspace .safehouse file supplies access."}
            {data.routingEnabled ? " Safehouse is on for new agents by default." : " Automatic routing is off."}
          </Text>
          {!data.configured ? (
            <Text style={text}>Refresh providers to configure Safehouse on this daemon.</Text>
          ) : (
            <>
              <Text style={muted}>
                The workspace has read and write access. Additional grants
                extend Safehouse’s built-in system, network, toolchain, and
                harness access.
              </Text>
              <Text style={muted}>
                Codex uses Full Access automatically, with no Codex approval
                prompts. Safehouse enforces the workspace policy.
              </Text>
              {source === null ? null : source === "defaults" ? (
                <View style={{ gap: 14 }}>
                  {(["readOnly", "readWrite"] as const).map((kind) => (
                    <View key={kind} style={{ gap: 5 }}>
                      <Text style={text}>
                        {kind === "readOnly"
                          ? "Read-only directories"
                          : "Writable directories"}
                      </Text>
                      <TextInput
                        accessibilityLabel={
                          kind === "readOnly"
                            ? "Read-only directories"
                            : "Writable directories"
                        }
                        multiline
                        placeholder="One directory per line"
                        placeholderTextColor={colors.foregroundMuted}
                        value={draft[kind].join("\n")}
                        onChangeText={(value) =>
                          edit({ ...draft, [kind]: value.split("\n") })
                        }
                        style={input}
                      />
                    </View>
                  ))}
                  <Text style={text}>Optional capabilities</Text>
                  <View
                    style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
                  >
                    {data.features.map((feature) => (
                      <Pressable
                        key={feature}
                        accessibilityRole="checkbox"
                        accessibilityLabel={feature}
                        accessibilityState={{
                          checked: draft.enable.includes(feature),
                        }}
                        onPress={() =>
                          edit({
                            ...draft,
                            enable: draft.enable.includes(feature)
                              ? draft.enable.filter((x) => x !== feature)
                              : [...draft.enable, feature],
                          })
                        }
                        style={{
                          padding: 10,
                          borderWidth: 1,
                          borderColor: colors.border,
                          borderRadius: 7,
                        }}
                      >
                        <Text style={text}>
                          {draft.enable.includes(feature) ? "☑" : "☐"} {feature}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <Text style={text}>Custom profiles</Text>
                  <TextInput
                    accessibilityLabel="Custom profiles"
                    multiline
                    placeholder="One profile path per line"
                    placeholderTextColor={colors.foregroundMuted}
                    value={draft.profiles.join("\n")}
                    onChangeText={(value) =>
                      edit({ ...draft, profiles: value.split("\n") })
                    }
                    style={input}
                  />
                </View>
              ) : (
                <View style={{ gap: 8 }}>
                  <Text style={text}>Workspace .safehouse</Text>
                  <TextInput
                    accessibilityLabel="Workspace policy"
                    multiline
                    value={raw}
                    onChangeText={(value) => {
                      setRaw(value);
                      setDirty(true);
                      setReviewed(null);
                    }}
                    style={{
                      ...input,
                      minHeight: 170,
                      fontFamily: "monospace",
                    }}
                  />
                </View>
              )}
              {dirty && data.revision !== revision ? (
                <Text style={{ color: colors.statusDanger }}>
                  The policy changed on disk. Your draft is preserved. Review access again before saving.
                </Text>
              ) : null}
              {button(
                "Review access",
                () =>
                  void action(async () => {
                    const candidate =
                      source === "defaults"
                        ? renderPolicy({
                            ...draft,
                            readOnly: draft.readOnly.filter((x) => x.trim()),
                            readWrite: draft.readWrite.filter((x) => x.trim()),
                            profiles: draft.profiles.filter((x) => x.trim()),
                          })
                        : raw;
                    setDirty(true);
                    setRevision(data.revision);
                    const result = await preview({
                      workspaceId,
                      raw: candidate,
                    });
                    setReviewed({ ...result, raw: candidate, revision: data.revision });
                  }),
                data.policySource === null || source === null,
              )}
              {reviewed ? (
                <View
                  style={{
                    gap: 9,
                    borderWidth: 1,
                    borderColor: colors.border,
                    padding: 16,
                    borderRadius: 10,
                  }}
                >
                  <Text style={{ ...text, fontWeight: "500" }}>
                    Review resolved access
                  </Text>
                  <Text selectable style={text}>
                    Read only:{" "}
                    {reviewed.readOnly.join(", ") ||
                      "No additional directories"}
                  </Text>
                  <Text selectable style={text}>
                    Read and write:{" "}
                    {reviewed.readWrite.join(", ") ||
                      "No additional directories"}
                  </Text>
                  <Text style={text}>
                    Capabilities: {reviewed.enable.join(", ") || "None"}
                  </Text>
                  {reviewed.profiles.map((profile) => (
                    <View key={profile.path} style={{ gap: 5 }}>
                      <Text selectable style={text}>
                        {profile.path}
                      </Text>
                      <Text
                        selectable
                        style={{ ...muted, fontFamily: "monospace" }}
                      >
                        {profile.content}
                      </Text>
                    </View>
                  ))}
                  {button(
                    "Save policy",
                    () =>
                      void action(async () => {
                        await save({
                          workspaceId,
                          raw: reviewed.raw,
                          revision: reviewed.revision,
                          digest: reviewed.digest,
                        });
                        setDirty(false);
                        setReviewed(null);
                        const current = await refresh();
                        setMessage(
                          current.routingEnabled
                            ? "Policy saved. New Safehouse agents use it. Reload an existing Safehouse agent to apply it there."
                            : "Policy saved. Automatic routing remains off. Explicit Safehouse agents use this policy; existing agents keep their provider.",
                        );
                      }),
                    reviewed.revision !== data.revision || data.policySource === null,
                  )}
                </View>
              ) : null}
              <View style={{ gap: 10 }}>
                <Text style={{ ...text, fontWeight: "500" }}>Agents</Text>
                {data.agents.length === 0 ? (
                  <Text style={muted}>
                    No Safehouse agents in this workspace.
                  </Text>
                ) : (
                  data.agents.map((agent) => (
                    <View key={agent.id} style={{ gap: 7, paddingVertical: 8 }}>
                      <Text style={text}>{agent.title}</Text>
                      <Text style={muted}>
                        {agent.preparedAt
                          ? "Policy prepared " + agent.preparedAt
                          : "No policy preparation record"}
                        {` · daemon access ${agent.daemonAccess === null ? "unknown" : agent.daemonAccess ? "On" : "Off"}`}
                        {agent.paseoAccess === "daemon" ? " · daemon access for this agent" : ""}
                        {agent.protectSharedGit ? " · git read-only" : ""}
                        {!data.policyValid ? " · current policy unavailable" : agent.changed ? " · Changed / Reload required" : ""}
                      </Text>
                      {button(
                        "Reload " + agent.title,
                        () =>
                          void action(async () => {
                            await reload({ workspaceId, agentId: agent.id });
                            setMessage(
                              "Agent reloaded. The conversation is preserved.",
                            );
                          }),
                        !data.policyValid,
                      )}
                    </View>
                  ))
                )}
              </View>
              <Text style={muted}>
                Reload interrupts the selected agent’s active turn. Policy
                preparation is not runtime verification.
              </Text>
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}
