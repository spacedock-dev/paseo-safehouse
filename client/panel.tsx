import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import {
  useRpc,
  openExternalUrl,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import {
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
import { Disclosure, kit, mono, radius, type Tone } from "./panel-parts";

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

const stateChip: Record<Status["state"], [string, Tone]> = {
  ready: ["On", "ok"],
  off: ["Off", "neutral"],
  absent: ["Off", "neutral"],
  setup: ["Needs Required", "warning"],
  invalid: ["Needs repair", "danger"],
  unavailable: ["Not installed", "danger"],
  unsupported: ["Unsupported", "neutral"],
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
  const { type, chip, button, toggle, card, row, callout, code } = kit(colors, busy);
  const input = {
    ...type.body,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.control,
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
  function edit(next: Policy) {
    setDraft(next);
    setDirty(true);
    setReviewed(null);
  }
  const details = (name: string, children: ReactNode) => (
    <Disclosure label="Details" accessibilityLabel={`${name} details`} colors={colors}>{children}</Disclosure>
  );
  const note = (text: string, tone?: "danger" | "warning") => (
    <Text style={tone ? { ...type.muted, color: tone === "danger" ? colors.statusDanger : colors.statusWarning } : type.muted}>{text}</Text>
  );
  const wrap = { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 8 };

  // At most one callout: the first problem that needs the user, with its action in place.
  function needsYou(data: Status) {
    const cause = data.error ? <Text selectable style={{ ...type.code, color: colors.statusDanger }}>{data.error}</Text> : null;
    if (data.availability !== "available") return callout("danger", "Install Agent Safehouse", <>
      <Text style={type.body}>The daemon cannot find agent-safehouse on its PATH.</Text>
      {code("brew install eugene1g/safehouse/agent-safehouse", "Copy install command")}
      {cause}
      <View style={wrap}>
        {button("Installation instructions", () => void action(async () => { await openExternalUrl(installationUrl); }), { primary: true })}
      </View>
      {details("Install", <>
        {data.availabilityError ? <Text selectable style={{ ...type.code, color: colors.foregroundMuted }}>{data.availabilityError}</Text> : null}
        {note("The daemon's PATH can differ from your terminal's. Relaunch the daemon after you change it.")}
      </>)}
    </>);
    if (!data.pluginRequired) return callout("warning", "Mark Safehouse Required", <>
      <Text style={type.body}>Sandboxed agents start only when the plugin is Required. Use Settings → Plugins, or run:</Text>
      {code("paseo plugin require paseo-safehouse", "Copy require command")}
      {cause}
    </>);
    if (data.error) return callout("danger", "Workspace settings need repair", <>
      {cause}
      <Text style={type.body}>Repair it below, then select Check again.</Text>
    </>);
    return null;
  }

  const editable = !!data && data.availability === "available" && !!data.pluginRequired;
  const changedAgents = data ? data.agents.filter((agent) => data.policyValid && agent.changed).length : 0;
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{
        padding: layout.compact ? 16 : 24,
        gap: 14,
        maxWidth: 760,
        width: "100%",
        alignSelf: "center",
      }}
    >
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={type.title}>Safehouse</Text>
          {data ? chip(...(stateChip[data.state] ?? ["Checking", "neutral"])) : null}
          <View style={{ flexGrow: 1 }} />
          {data && data.platform === "darwin" ? button("Check again", () => void action(async () => {}), { small: true }) : null}
        </View>
        <Text selectable numberOfLines={1} style={{ ...type.muted, fontFamily: mono, fontSize: 12 }}>{data?.cwd ?? "Checking workspace…"}</Text>
      </View>
      {error || routingError ? (
        <Text accessibilityRole="alert" selectable style={{ ...type.body, color: colors.statusDanger }}>
          {error || routingError}
        </Text>
      ) : null}
      {message ? (
        <Text accessibilityRole="alert" style={{ ...type.muted, color: colors.foreground }}>
          {message}
        </Text>
      ) : null}
      {!data ? (
        <Text style={type.muted}>Loading workspace…</Text>
      ) : data.platform !== "darwin" ? (
        <Text style={type.muted}>A macOS daemon host is required.</Text>
      ) : (
        <>
          {needsYou(data)}
          {card("New agents", null, <>
            {row("routing", "Workspace default",
              data.routingEnabled ? "Start in Safehouse. Each draft can change it." : "Start without Safehouse. Each draft can change it.",
              toggle(data.routingEnabled, {
                accessibilityRole: "button",
                accessibilityLabel: data.routingEnabled ? "Disable workspace default" : "Enable workspace default",
                onPress: () => void action(async () => {
                  await setRouting({ workspaceId, enabled: !data.routingEnabled });
                  routingErrors.delete(workspaceId);
                  setRoutingError("");
                  setMessage("Workspace default saved. Drafts and existing agents keep their own choice.");
                }),
              }), undefined, true)}
            {row("daemon", "Paseo daemon access", accessDraft === data.daemonAccess ? (data.daemonAccess ? "On" : "Off") : `${accessDraft ? "On" : "Off"}, not saved`, <>
              {accessDirty ? button("Save daemon access", () => void action(async () => {
                try {
                  await saveDaemonAccess({ workspaceId, enabled: accessDraft, revision: accessRevision });
                  setAccessDirty(false);
                  setMessage("Saved. Reload an existing Safehouse agent to apply this change.");
                } catch (e) {
                  const next = await refresh();
                  setAccessRevision(next.daemonAccessRevision);
                  throw e;
                }
              }), { primary: true, small: true, disabled: !data.daemonAccessRevision }) : null}
              {toggle(accessDraft, {
                accessibilityRole: "checkbox",
                accessibilityLabel: "Allow Paseo daemon access",
                checked: accessDraft,
                onPress: () => { setAccessDraft(!accessDraft); setAccessDirty(true); },
              })}
            </>, <>
              {note("All-or-none: with On, an agent can operate this whole daemon and run commands outside Safehouse.")}
              {accessDirty && accessRevision !== data.daemonAccessRevision ? note("Changed in another client. Your draft is kept.", "warning") : null}
              {details("Daemon access", <>
                {note("On gives the agent the Paseo CLI, API and tools, including the logged-in sessions in the Paseo browser. Keep it Off for plugin providers such as Antigravity.")}
                {note("Off blocks new Safehouse processes from this daemon. Other services, relay routes and work already handed to the daemon keep their access.")}
                {note("A change applies when an agent starts or reloads.")}
                {code(data.daemonHome)}
                {note("With On, check access from inside an agent with:")}
                {code(`paseo agent ls --home ${JSON.stringify(data.daemonHome)}`, "Copy check command")}
              </>)}
            </>)}
            {data.gitCommonDir ? row("git", "Shared git settings",
              data.protectSharedGit === null ? "Unreadable choice, so protected" : data.protectSharedGit ? "Protected: read-only inside Safehouse" : "Writable",
              <>
                {chip(data.protectSharedGit === null ? "Invalid" : data.protectSharedGit ? "Protected" : "Writable",
                  data.protectSharedGit === null ? "warning" : "neutral")}
                {[true, false].filter((enabled) => data.protectSharedGit !== enabled).map((enabled) => (
                  <View key={String(enabled)}>
                    {button(enabled ? "Protect shared git settings" : "Allow shared git writes", () => void action(async () => {
                      await setProtectSharedGit({ workspaceId, enabled });
                      setMessage("Saved for every worktree of this repository. Reload an existing Safehouse agent to apply this change.");
                    }), { small: true })}
                  </View>
                ))}
              </>, <>
                {note("Writable: git hooks or settings an agent writes run later outside Safehouse, in every checkout.")}
                {data.protectSharedGit === null ? note("The saved choice is unreadable. Choose again.", "warning") : null}
                {details("Shared git", <>
                  {note("Writable lets agents commit, switch branches and fetch.")}
                  {note("Protected makes the shared git folder read-only. Add, commit, switch, stash, fetch and tag fail inside Safehouse; run them outside it.")}
                  {note("Applies to every worktree that shares this folder, for new and reloaded agents:")}
                  {code(data.gitCommonDir)}
                  {note("An ordinary checkout keeps .git inside the workspace, so it is always writable.")}
                </>)}
              </>) : null}
          </>)}
          {card("Access policy",
            chip(data.policySource === "defaults" ? "Defaults" : data.policySource === "file" ? "Workspace .safehouse" : "Needs repair",
              data.policySource === null ? "danger" : "neutral"),
            !editable ? note("Available once Safehouse is installed and Required.") : <>
              {note(data.policySource === "defaults"
                ? "No .safehouse file. The workspace is writable, plus Safehouse's built-in access."
                : data.policySource === null ? "Repair the policy file before you review or save access." : "The workspace .safehouse file sets access.")}
              <Disclosure label="Edit access" accessibilityLabel="Edit access" colors={colors}
                defaultOpen={dirty || !!reviewed || data.policySource === null || !!data.error}>
                {source === null ? null : source === "defaults" ? (
                  <View style={{ gap: 14 }}>
                    {(["readOnly", "readWrite"] as const).map((kind) => (
                      <View key={kind} style={{ gap: 6 }}>
                        <Text style={{ ...type.body, fontWeight: "500" }}>{kind === "readOnly" ? "Read-only directories" : "Writable directories"}</Text>
                        <TextInput
                          accessibilityLabel={kind === "readOnly" ? "Read-only directories" : "Writable directories"}
                          multiline
                          placeholder="One directory per line"
                          placeholderTextColor={colors.foregroundMuted}
                          value={draft[kind].join("\n")}
                          onChangeText={(value) => edit({ ...draft, [kind]: value.split("\n") })}
                          style={{ ...input, fontFamily: mono, fontSize: 13 }}
                        />
                      </View>
                    ))}
                    <View style={{ gap: 6 }}>
                      <Text style={{ ...type.body, fontWeight: "500" }}>Optional capabilities</Text>
                      <View style={wrap}>
                        {data.features.map((feature) => {
                          const on = draft.enable.includes(feature);
                          return (
                            <Pressable
                              key={feature}
                              accessibilityRole="button"
                              accessibilityLabel={feature}
                              accessibilityState={{ selected: on }}
                              onPress={() =>
                                edit({
                                  ...draft,
                                  enable: on ? draft.enable.filter((x) => x !== feature) : [...draft.enable, feature],
                                })
                              }
                              style={{ paddingVertical: 5, paddingHorizontal: 11, borderWidth: 1, borderRadius: radius.pill,
                                borderColor: on ? colors.accent : colors.border, backgroundColor: on ? colors.accent : "transparent" }}
                            >
                              <Text style={{ color: on ? colors.accentForeground : colors.foreground, fontSize: 13, fontWeight: "500" }}>{feature}</Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                    <View style={{ gap: 6 }}>
                      <Text style={{ ...type.body, fontWeight: "500" }}>Custom profiles</Text>
                      <TextInput
                        accessibilityLabel="Custom profiles"
                        multiline
                        placeholder="One profile path per line"
                        placeholderTextColor={colors.foregroundMuted}
                        value={draft.profiles.join("\n")}
                        onChangeText={(value) => edit({ ...draft, profiles: value.split("\n") })}
                        style={{ ...input, fontFamily: mono, fontSize: 13 }}
                      />
                    </View>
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
                    style={{ ...input, minHeight: 170, fontFamily: mono, fontSize: 13 }}
                  />
                )}
                {dirty && data.revision !== revision
                  ? note("The policy changed on disk. Your draft is kept. Review and apply again before you save.", "danger")
                  : null}
                <View style={wrap}>
                  {button(
                    "Review and apply",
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
                    { primary: !reviewed, disabled: data.policySource === null || source === null },
                  )}
                </View>
                {reviewed ? (
                  <View style={{ gap: 10, backgroundColor: colors.surface2, borderRadius: radius.control, padding: 14 }}>
                    <Text style={{ ...type.body, fontWeight: "600" }}>Review resolved access</Text>
                    {([
                      ["Read only", reviewed.readOnly.join(", ") || "No additional directories"],
                      ["Read and write", reviewed.readWrite.join(", ") || "No additional directories"],
                      ["Capabilities", reviewed.enable.join(", ") || "None"],
                    ] as const).map(([label, value]) => (
                      <View key={label} style={{ gap: 2 }}>
                        <Text style={type.muted}>{label}</Text>
                        <Text selectable style={type.code}>{value}</Text>
                      </View>
                    ))}
                    {reviewed.profiles.map((profile) => (
                      <View key={profile.path} style={{ gap: 4 }}>
                        <Text selectable style={type.code}>{profile.path}</Text>
                        <Text selectable style={{ ...type.code, color: colors.foregroundMuted }}>{profile.content}</Text>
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
                              : "Policy saved. The workspace default is Off, so only agents started with Safehouse On use it.",
                          );
                        }),
                      { primary: true, disabled: reviewed.revision !== data.revision || data.policySource === null },
                    )}
                  </View>
                ) : null}
              </Disclosure>
              {details("Access policy", note("Codex runs in Full Access with no approval prompts. Safehouse enforces this policy instead."))}
            </>)}
          {card("Agents",
            chip(changedAgents ? `${changedAgents} need reload` : `${data.agents.length} in Safehouse`, changedAgents ? "warning" : "neutral"),
            <>
              {data.agents.length === 0 ? note("No Safehouse agents in this workspace.") : data.agents.map((agent, index) =>
                row(agent.id, agent.title,
                  [
                    agent.preparedAt ? "Policy prepared " + agent.preparedAt : "No policy preparation record",
                    `daemon access ${agent.daemonAccess === null ? "unknown" : agent.daemonAccess ? "On" : "Off"}`,
                    ...(agent.paseoAccess === "daemon" ? ["daemon access for this agent"] : []),
                    ...(agent.protectSharedGit ? ["git read-only"] : []),
                    ...(!data.policyValid ? ["current policy unavailable"] : agent.changed ? ["Changed / Reload required"] : []),
                  ].join(" · "),
                  button(
                    "Reload " + agent.title,
                    () =>
                      void action(async () => {
                        await reload({ workspaceId, agentId: agent.id });
                        setMessage("Agent reloaded. The conversation is kept.");
                      }),
                    { text: "Reload", small: true, primary: data.policyValid && agent.changed, disabled: !data.policyValid },
                  ), undefined, index === 0))}
              {data.agents.length ? note("Reload interrupts the agent's active turn.") : null}
              {Object.entries(data.unavailable).map(([provider, reason]) => (
                <Text key={provider} selectable style={type.muted}>Not in Safehouse: {provider}, {reason}.</Text>
              ))}
              {details("Agents", <>
                {note("Safehouse limits the agent process and its children. The Paseo daemon, provider discovery and MCP services keep their own access.")}
                {note("A prepared policy is a record of what was applied at launch, not a runtime check.")}
              </>)}
            </>)}
        </>
      )}
    </ScrollView>
  );
}
