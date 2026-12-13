import { normalizeAbsolutePath } from '../../../shared/absolute-path';
import type { Workspace } from '../../../shared/types';
import { createProjectCandidates, type ProjectCandidate } from './projectCandidates';

/** Home remains distinct from a project opened at the home directory. */
export type WorkspaceTarget = { kind: 'home' } | { kind: 'project'; rootPath: string };

export interface WorkspaceCandidate extends ProjectCandidate {
  key: string;
  target: WorkspaceTarget;
}

/** Identifies a destination by kind and normalized project path. */
export function getWorkspaceTargetKey(target: WorkspaceTarget): string {
  return target.kind === 'home' ? 'home' : `project:${normalizeAbsolutePath(target.rootPath)}`;
}

/**
 * Returns the status shown beside a candidate. Home is marked explicitly because a project rooted at
 * the home directory can share its name, path, and status.
 */
export function getCandidateStatusLabel(candidate: WorkspaceCandidate): string | null {
  return candidate.target.kind === 'home' && candidate.status
    ? `Home workspace · ${candidate.status}`
    : candidate.status;
}

/**
 * Combines project candidates with home last, so adding home never changes which project a picker
 * selects first.
 */
export function createWorkspaceCandidates(
  directories: string[],
  workspaces: Workspace[],
  activeWorkspaceId: string | null,
): WorkspaceCandidate[] {
  const candidates = createProjectCandidates(directories, workspaces, activeWorkspaceId).map(
    (candidate): WorkspaceCandidate => {
      const target: WorkspaceTarget = { kind: 'project', rootPath: candidate.rootPath };
      return { ...candidate, key: getWorkspaceTargetKey(target), target };
    },
  );
  const home = workspaces.find((workspace) => workspace.kind === 'home');
  if (home) {
    const target: WorkspaceTarget = { kind: 'home' };
    candidates.push({
      key: getWorkspaceTargetKey(target),
      target,
      name: home.name,
      // Home's saved name is user-editable and may not contain "home" at all.
      searchAliases: ['home'],
      rootPath: home.rootPath,
      status: home.id === activeWorkspaceId ? 'Active' : 'Open',
    });
  }
  return candidates;
}
