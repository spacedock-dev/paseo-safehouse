import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  statusRpc,
  availabilityRpc,
  daemonAccessRpc,
  protectSharedGitRpc,
  routingRpc,
  setupRpc,
  previewRpc,
  saveRpc,
  reloadRpc,
} from "./shared/contracts";
import {
  status,
  composerAvailability,
  setDaemonAccess,
  setProtectSharedGit,
  setWorkspaceRouting,
  setup,
  preview,
  save,
  reload,
  workspaceCwd,
  routeCreation,
  prepareOpening,
} from "./server/service";

export default function contribute(server: PluginServerContext) {
  server.handle(availabilityRpc, (_input, { paseo }) => composerAvailability(paseo));
  server.handle(statusRpc, ({ workspaceId }, { paseo }) =>
    status(paseo, workspaceId),
  );
  server.handle(routingRpc, ({ workspaceId, enabled }, { paseo }) =>
    setWorkspaceRouting(paseo, workspaceId, enabled),
  );
  server.handle(daemonAccessRpc, ({ workspaceId, enabled, revision }, { paseo }) =>
    setDaemonAccess(paseo, workspaceId, enabled, revision),
  );
  server.handle(protectSharedGitRpc, ({ workspaceId, enabled }, { paseo }) =>
    setProtectSharedGit(paseo, workspaceId, enabled),
  );
  server.handle(setupRpc, (_input, { paseo }) => setup(paseo));
  server.handle(previewRpc, async ({ workspaceId, raw }, { paseo }) =>
    preview(paseo, await workspaceCwd(paseo, workspaceId), raw),
  );
  server.handle(
    saveRpc,
    async ({ workspaceId, raw, revision, digest }, { paseo }) =>
      save(
        paseo,
        await workspaceCwd(paseo, workspaceId),
        raw,
        revision,
        digest,
      ),
  );
  server.handle(reloadRpc, ({ workspaceId, agentId }, { paseo }) =>
    reload(paseo, workspaceId, agentId),
  );
  // These SDK aliases register Paseo 0.21 lifecycle hooks.
  const removeCreate = server.before("agent.create", ({ request }, { paseo }) =>
    routeCreation(request, paseo),
  );
  const removeOpen = server.before(
    "agent.session_open",
    ({ request }, { paseo }) => prepareOpening(request, paseo),
  );
  return () => {
    removeCreate();
    removeOpen();
  };
}
