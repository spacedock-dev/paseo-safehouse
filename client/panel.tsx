import { useEffect, useState, type ReactNode } from "react";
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
  protectSharedGitRpc,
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
  const saveDaemonAccess = useRpc(daemonAccessRpc), setRouting = useRpc(routingRpc),
    setProtectSharedGit = useRpc(protectSharedGitRpc);
  const [accessDraft, setAccessDraft] = useState(false),
    [accessDirty, setAccessDirty] = useState(false),
    [accessRevision, setAccessRevision] = useState("");
  const getStatus = useRpc(statusRpc),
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
  // A titled card. The summary is the current state; the first child is the one action that changes it.
  function section(title: string, summary: string, children: ReactNode) {
    return (
      <View style={{ gap: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 16 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
          <Text style={{ ...text, fontSize: 16, fontWeight: "600" }}>{title}</Text>
          <Text style={text}>{summary}</Text>
        </View>
        {children}
      </View>
    );
  }
  const row = { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 8 };
  const editable = !!data && data.availability === "available" && !!data.pluginRequired;
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{
        padding: layout.compact ? 16 : 24,
        gap: 16,
        maxWidth: 850,
        width: "100%",
        alignSelf: "center",
      }}
    >
      <View style={{ gap: 4 }}>
        <Text style={{ ...text, fontSize: 23, fontWeight: "500" }}>Safehouse</Text>
        <Text selectable style={muted}>{data?.cwd ?? "Checking workspace…"}</Text>
      </View>
      {error || routingError ? (
        <Text accessibilityRole="alert" style={{ color: colors.statusDanger }} selectable>
          {error || routingError}
        </Text>
      ) : null}
      {message ? (
        <Text accessibilityRole="alert" style={text}>
          {message}
        </Text>
      ) : null}
      {!data ? (
        <Text style={muted}>Loading workspace…</Text>
      ) : data.platform !== "darwin" ? (
        <Text style={muted}>A macOS daemon host is required.</Text>
      ) : (
        <>
          {section("Status", headerLabel(data.state), <>
            {data.availability !== "available" ? <>
              <Text style={text}>Install Agent Safehouse on the Mac that runs the Paseo daemon, then select Check again.</Text>
              <Text selectable style={text}>brew install eugene1g/safehouse/agent-safehouse</Text>
              <Text selectable style={muted}>{data.availabilityError}</Text>
              <Text style={muted}>The daemon finds safehouse through its own PATH, which can differ from a terminal's. After changing it, relaunch the daemon.</Text>
            </> : !data.pluginRequired ? <>
              <Text style={text}>Mark Safehouse Required in Paseo Settings → Plugins before starting sandboxed agents, or run:</Text>
              <Text selectable style={text}>paseo plugin require paseo-safehouse</Text>
            </> : <Text style={muted}>Agents started with Safehouse On run inside Safehouse.</Text>}
            {data.error ? <Text selectable style={{ color: colors.statusDanger }}>{data.error}</Text> : null}
            <View style={row}>
              {button("Check again", () => void action(async () => {}))}
              {data.availability !== "available"
                ? button("Installation instructions", () => void action(async () => { await openExternalUrl(installationUrl); }))
                : null}
            </View>
            {Object.entries(data.unavailable).map(([provider, reason]) => (
              <Text key={provider} selectable style={muted}>Not in Safehouse: {provider}, {reason}.</Text>
            ))}
            <Text style={muted}>Safehouse limits the agent process and its children. The Paseo daemon, provider discovery and MCP services keep their own access.</Text>
          </>)}
          {section("Workspace default", data.routingEnabled ? "On" : "Off", <>
            <View style={row}>
              {button(data.routingEnabled ? "Disable workspace default" : "Enable workspace default", () => void action(async () => {
                await setRouting({ workspaceId, enabled: !data.routingEnabled });
                routingErrors.delete(workspaceId);
                setRoutingError("");
                setMessage("Workspace default saved. Explicit draft choices and existing agents keep their settings.");
              }))}
            </View>
            <Text style={muted}>The starting choice for new agents in this workspace. Each draft can change it. Existing agents keep theirs.</Text>
          </>)}
          {data.gitCommonDir ? section("Shared git settings",
            data.protectSharedGit === null ? "Invalid, protected" : data.protectSharedGit ? "Protected" : "Writable", <>
            <View style={row}>
              {[true, false].filter((enabled) => data.protectSharedGit !== enabled).map((enabled) => (
                <View key={String(enabled)}>
                  {button(enabled ? "Protect shared git settings" : "Allow shared git writes", () => void action(async () => {
                    await setProtectSharedGit({ workspaceId, enabled });
                    setMessage("Saved for every worktree of this repository. Reload an existing Safehouse agent to apply this change.");
                  }))}
                </View>
              ))}
            </View>
            {data.protectSharedGit === null ? <Text style={muted}>The saved choice is unreadable, so protection applies. Choose again.</Text> : null}
            <Text style={text}>Writable: agents can commit, switch branches and fetch. Code an agent puts in the shared git hooks or settings runs in later git commands outside Safehouse, in every checkout of this repository.</Text>
            <Text style={muted}>Protected: the shared git folder is read-only. Git commands that write, such as add, commit, switch, stash, fetch and tag, fail; run them outside Safehouse.</Text>
            <Text selectable style={muted}>Applies to every worktree sharing {data.gitCommonDir}, for new and reloaded agents. An ordinary checkout has the same exposure as Writable, because its .git folder is in the workspace.</Text>
          </>) : null}
          {section("Paseo daemon access", data.daemonAccess ? "On" : "Off", <>
            <View style={{ ...row, alignItems: "center" }}>
              <Pressable accessibilityRole="checkbox" accessibilityLabel="Allow Paseo daemon access"
                accessibilityState={{ checked: accessDraft }} disabled={busy}
                onPress={() => { setAccessDraft(!accessDraft); setAccessDirty(true); }}>
                <Text style={text}>{accessDraft ? "☑" : "☐"} Allow Paseo daemon access</Text>
              </Pressable>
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
            </View>
            {accessDirty && accessRevision !== data.daemonAccessRevision ? <Text style={muted}>Saved choice changed in another client. Your draft is retained.</Text> : null}
            <Text style={text}>Daemon access is all-or-none. With On, an agent gets the Paseo CLI, API and tools, so it can operate every workspace and agent on this daemon, execute outside this sandbox, and use the logged-in sessions in the Paseo browser. Keep it Off for plugin providers such as Antigravity.</Text>
            <Text style={muted}>Off blocks direct access to this daemon from new Safehouse processes. Other services, relay routes and work already delegated to the daemon keep their authority. A change applies when an agent starts or reloads; running processes keep their current access until then.</Text>
            <Text selectable style={muted}>Daemon: {data.daemonHome}. With On, check with paseo agent ls --home {JSON.stringify(data.daemonHome)}</Text>
          </>)}
          {section("Access policy",
            data.policySource === "defaults" ? "Defaults" : data.policySource === "file" ? "Workspace .safehouse" : "Needs repair",
            !editable ? <Text style={muted}>Available once Safehouse is installed and Required.</Text> : <>
              <Text style={muted}>
                {data.policySource === "defaults"
                  ? "No .safehouse file. The workspace is writable, with Safehouse's built-in system, network, toolchain and harness access. Add grants below only if agents need them."
                  : data.policySource === null ? "Repair the workspace policy file before reviewing or saving access." : "The workspace .safehouse file supplies access."}
                {" "}Codex runs in Full Access with no approval prompts; Safehouse enforces this policy.
              </Text>
              {source === null ? null : source === "defaults" ? (
                <View style={{ gap: 14 }}>
                  {(["readOnly", "readWrite"] as const).map((kind) => (
                    <View key={kind} style={{ gap: 5 }}>
                      <Text style={text}>{kind === "readOnly" ? "Read-only directories" : "Writable directories"}</Text>
                      <TextInput
                        accessibilityLabel={kind === "readOnly" ? "Read-only directories" : "Writable directories"}
                        multiline
                        placeholder="One directory per line"
                        placeholderTextColor={colors.foregroundMuted}
                        value={draft[kind].join("\n")}
                        onChangeText={(value) => edit({ ...draft, [kind]: value.split("\n") })}
                        style={input}
                      />
                    </View>
                  ))}
                  <Text style={text}>Optional capabilities</Text>
                  <View style={row}>
                    {data.features.map((feature) => (
                      <Pressable
                        key={feature}
                        accessibilityRole="checkbox"
                        accessibilityLabel={feature}
                        accessibilityState={{ checked: draft.enable.includes(feature) }}
                        onPress={() =>
                          edit({
                            ...draft,
                            enable: draft.enable.includes(feature)
                              ? draft.enable.filter((x) => x !== feature)
                              : [...draft.enable, feature],
                          })
                        }
                        style={{ padding: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 7 }}
                      >
                        <Text style={text}>{draft.enable.includes(feature) ? "☑" : "☐"} {feature}</Text>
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
                    onChangeText={(value) => edit({ ...draft, profiles: value.split("\n") })}
                    style={input}
                  />
                </View>
              ) : (
                <TextInput
                  accessibilityLabel="Workspace policy"
                  multiline
                  value={raw}
                  onChangeText={(value) => {
                    setRaw(value);
                    setDirty(true);
                    setReviewed(null);
                  }}
                  style={{ ...input, minHeight: 170, fontFamily: "monospace" }}
                />
              )}
              {dirty && data.revision !== revision ? (
                <Text style={{ color: colors.statusDanger }}>
                  The policy changed on disk. Your draft is preserved. Review access again before saving.
                </Text>
              ) : null}
              <View style={row}>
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
                      const result = await preview({ workspaceId, raw: candidate });
                      setReviewed({ ...result, raw: candidate, revision: data.revision });
                    }),
                  data.policySource === null || source === null,
                )}
              </View>
              {reviewed ? (
                <View style={{ gap: 9, borderWidth: 1, borderColor: colors.border, padding: 16, borderRadius: 10 }}>
                  <Text style={{ ...text, fontWeight: "500" }}>Review resolved access</Text>
                  <Text selectable style={text}>Read only: {reviewed.readOnly.join(", ") || "No additional directories"}</Text>
                  <Text selectable style={text}>Read and write: {reviewed.readWrite.join(", ") || "No additional directories"}</Text>
                  <Text style={text}>Capabilities: {reviewed.enable.join(", ") || "None"}</Text>
                  {reviewed.profiles.map((profile) => (
                    <View key={profile.path} style={{ gap: 5 }}>
                      <Text selectable style={text}>{profile.path}</Text>
                      <Text selectable style={{ ...muted, fontFamily: "monospace" }}>{profile.content}</Text>
                    </View>
                  ))}
                  {button(
                    "Save policy",
                    () =>
                      void action(async () => {
                        await save({ workspaceId, raw: reviewed.raw, revision: reviewed.revision, digest: reviewed.digest });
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
            </>)}
          {section("Agents", `${data.agents.length} in Safehouse`, <>
            {data.agents.length === 0 ? (
              <Text style={muted}>No Safehouse agents in this workspace.</Text>
            ) : (
              data.agents.map((agent) => (
                <View key={agent.id} style={{ gap: 6, paddingVertical: 4 }}>
                  <Text style={text}>{agent.title}</Text>
                  <Text style={muted}>
                    {agent.preparedAt ? "Policy prepared " + agent.preparedAt : "No policy preparation record"}
                    {` · daemon access ${agent.daemonAccess === null ? "unknown" : agent.daemonAccess ? "On" : "Off"}`}
                    {agent.paseoAccess === "daemon" ? " · daemon access for this agent" : ""}
                    {agent.protectSharedGit ? " · git read-only" : ""}
                    {!data.policyValid ? " · current policy unavailable" : agent.changed ? " · Changed / Reload required" : ""}
                  </Text>
                  <View style={row}>
                    {button(
                      "Reload " + agent.title,
                      () =>
                        void action(async () => {
                          await reload({ workspaceId, agentId: agent.id });
                          setMessage("Agent reloaded. The conversation is preserved.");
                        }),
                      !data.policyValid,
                    )}
                  </View>
                </View>
              ))
            )}
            <Text style={muted}>Reload interrupts the agent's active turn. Policy preparation is not runtime verification.</Text>
          </>)}
        </>
      )}
    </ScrollView>
  );
}
