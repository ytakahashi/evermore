import { normalizeAbsolutePath } from '../../../shared/absolute-path';
import type { AgentPreset, Workspace } from '../../../shared/types';
import {
  createWorkspaceCandidates,
  getWorkspaceTargetKey,
  type WorkspaceCandidate,
  type WorkspaceTarget,
} from '../projects/workspaceCandidates';

/** Builds launch destinations, selecting the active workspace by kind and path. */
export function createLaunchTargets(
  directories: string[],
  workspaces: Workspace[],
  activeWorkspaceId: string | null,
): { candidates: WorkspaceCandidate[]; defaultKey: string | null } {
  const candidates = createWorkspaceCandidates(directories, workspaces, activeWorkspaceId);
  const active = workspaces.find(
    (workspace) => workspace.id === activeWorkspaceId && workspace.isOpen,
  );
  const defaultKey = active ? getWorkspaceTargetKey(active) : (candidates[0]?.key ?? null);
  return { candidates, defaultKey };
}

/** Returns project-specific commands first, then shared commands, preserving each group's order. */
export function getPresetsForTarget(
  presets: AgentPreset[],
  target: WorkspaceTarget,
): AgentPreset[] {
  const shared = presets.filter((preset) => preset.rootPath === undefined);
  return target.kind === 'home'
    ? shared
    : [
        ...presets.filter(
          (preset) =>
            preset.rootPath !== undefined &&
            normalizeAbsolutePath(preset.rootPath) === normalizeAbsolutePath(target.rootPath),
        ),
        ...shared,
      ];
}

/** Remembers only successful launches; deleted or inapplicable presets fall back to the first. */
export function pickDefaultPreset(
  presets: AgentPreset[],
  lastPresetId: string | null,
): string | null {
  return presets.find((preset) => preset.id === lastPresetId)?.id ?? presets[0]?.id ?? null;
}

/** Searches user-facing labels and commands without changing shell syntax. */
export function filterLaunchPresets(presets: AgentPreset[], query: string): AgentPreset[] {
  const text = query.trim().toLocaleLowerCase();
  return presets.filter(
    (preset) =>
      preset.label.toLocaleLowerCase().includes(text) ||
      preset.command.toLocaleLowerCase().includes(text),
  );
}
