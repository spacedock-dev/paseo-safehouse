# Release process

This page describes how to release a version of Paseo Safehouse and update its listing in the Paseo plugin registry.

A release is public and is hard to undo. The first officer prepares every step. CL approves the release before the tag, the push, the GitHub release, and any registry post.

## Where the release goes

- **Source.** The public repository is `spacedock-dev/paseo-safehouse`, git remote `github`.
- **Artifact.** The artifact is an annotated tag `vX.Y.Z` and a GitHub release with the same name. Paseo loads the plugin from the source at that tag. There is no npm package.
- **Registry listing.** The listing lives in `getpaseo/plugins`. The registry pins one commit of our repository. The pin moves only when a submission pull request for a new version merges in `getpaseo/plugins`. Until then, the registry shows the last accepted version.

## Before the release

1. Merge each delivered task into local `main` through its workflow gate.
2. On `main`, clear every `PASEO_*` variable and the `CLAUDE_CONFIG_DIR`, `CLAUDE_SECURESTORAGE_CONFIG_DIR`, `CODEX_HOME` and `CODEX_SQLITE_HOME` variables. Then run:
   - `npm run typecheck`
   - `npm test`, with `PASEO_RUNTIME_MODULES` set to a pinned Paseo runtime under `.local/paseo-runtime/`
   - `npm run test:sandbox`, with Agent Safehouse installed
3. Make sure that every security-boundary change in the release has a fresh validation that passed.
4. Set the version with `npm version X.Y.Z --no-git-tag-version`. Commit `package.json` and `package-lock.json` as "Prepare X.Y.Z package metadata". A task can include this commit in its own branch.
5. Write two files for CL's review:
   - `.local/release-X.Y.Z-notes.md`: the release notes for users. Start with what changed for the user. Then give the risks, the steps, and the validation evidence.
   - `.local/release-X.Y.Z-pr-reply.md` or `.local/release-X.Y.Z-registry-submission.md`: the registry text (see below).

## The release (after CL approves)

1. Create the annotated tag on the release commit: `git tag -a vX.Y.Z -m "Safehouse X.Y.Z"`.
2. Push `main` and the tag: `git push github main vX.Y.Z`.
3. Create the GitHub release: `gh release create vX.Y.Z --repo spacedock-dev/paseo-safehouse --title "Safehouse X.Y.Z" --notes-file .local/release-X.Y.Z-notes.md --verify-tag`.
4. Get the full commit SHA with `git rev-parse vX.Y.Z^{commit}`, and put it in the registry text.

## The registry update (after CL approves the text)

- **If a submission pull request for an earlier version is still open,** reply on that pull request. Give the new tag and the full commit SHA, and answer each review point. The registry bot reviews the new version.
- **If no submission is open,** open a new submission issue in `getpaseo/plugins`. Give the source as `https://github.com/spacedock-dev/paseo-safehouse/tree/vX.Y.Z`, the categories, and the update details. The bot opens a submission pull request from the issue.
- The bot can request changes. Each answer is a new release and a new reply. When the bot accepts and the registry maintainers merge, the pin moves to the new commit.

## After the release

- The installed plugin on CL's main daemon (`.worktrees/local-install`) does not update by itself. Updating it needs CL's go. To update it, check out the release commit there and reload the plugin. Then select **Refresh providers** if the release notes ask for it.
- Record the release in the task state: the tag, the commit, the release address and the registry post.
