import type { Account } from './types';

function getDeletedFoldersStorageKey(
  account: Account | null,
  workspaceId: string,
  area?: 'chords' | 'lyrics'
): string {
  const accountPrefix = account?.userId ? `usr_${account.userId}` : 'anon';
  const areaPart = area ? `${area}_` : '';
  return `chordly_ws_${accountPrefix}_${workspaceId}_${areaPart}deleted_folders`;
}

export function loadDeletedFolderIds(
  account: Account | null,
  workspaceId: string,
  area?: 'chords' | 'lyrics'
): Set<string> {
  if (typeof window === 'undefined') return new Set();
  const key = getDeletedFoldersStorageKey(account, workspaceId, area);
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((id) => typeof id === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function markFoldersDeleted(
  account: Account | null,
  workspaceId: string,
  folderIds: string[],
  area?: 'chords' | 'lyrics'
): void {
  if (typeof window === 'undefined' || folderIds.length === 0) return;
  const key = getDeletedFoldersStorageKey(account, workspaceId, area);
  const next = loadDeletedFolderIds(account, workspaceId, area);
  for (const id of folderIds) {
    if (id) next.add(id);
  }
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(next)));
  } catch {}
}
