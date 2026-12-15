'use client';

import { useState, useEffect, useMemo } from 'react';
import { capitalizeName } from '../shared/display-name';
import type { Workspace, Account, BandMember, JoinRequest, BandInvitation } from '../shared/types';
import styles from './manage-band-modal.module.css';

interface ManageBandModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspace: Workspace;
  account: Account | null;
  api: <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;
  onWorkspaceUpdated?: (updated: Workspace) => void;
  onWorkspaceDeleted?: (workspaceId: string) => void;
  onLeaveWorkspace?: (workspaceId: string) => void;
}

function isInvitationVisible(
  inv: { revoked_at?: string | null; expires_at?: string | null },
  now = Date.now(),
): boolean {
  if (inv.revoked_at) return false;
  if (inv.expires_at) {
    const expMs = new Date(inv.expires_at).getTime();
    if (!Number.isNaN(expMs) && expMs <= now) return false;
  }
  return true;
}

function getStoredInviteCodes(workspaceId: string): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(`chordly_invites_${workspaceId}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveStoredInviteCode(workspaceId: string, inviteId: string, code: string) {
  if (typeof window === 'undefined') return;
  try {
    const stored = getStoredInviteCodes(workspaceId);
    stored[inviteId] = code;
    localStorage.setItem(`chordly_invites_${workspaceId}`, JSON.stringify(stored));
  } catch {}
}

export function ManageBandModal({
  isOpen,
  onClose,
  workspace,
  account,
  api,
  onWorkspaceUpdated,
  onWorkspaceDeleted,
  onLeaveWorkspace,
}: ManageBandModalProps) {
  const [activeTab, setActiveTab] = useState<'members' | 'requests' | 'invitations' | 'settings'>('members');

  // Members State
  const [members, setMembers] = useState<BandMember[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [memberActionError, setMemberActionError] = useState('');
  const [confirmRemoveMember, setConfirmRemoveMember] = useState<BandMember | null>(null);
  const [confirmTransferOwner, setConfirmTransferOwner] = useState<BandMember | null>(null);
  const [confirmLeaveBand, setConfirmLeaveBand] = useState(false);
  const [leaveConfirmText, setLeaveConfirmText] = useState('');
  const [expandedMemberIds, setExpandedMemberIds] = useState<Record<string, boolean>>({});

  // Requests State
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);

  // Invitations State
  const [invitations, setInvitations] = useState<BandInvitation[]>([]);
  const [loadingInvitations, setLoadingInvitations] = useState(false);
  const [inviteMaxUses, setInviteMaxUses] = useState(100);
  const [inviteExpiryDays, setInviteExpiryDays] = useState(7);
  const [inviteAutoJoin, setInviteAutoJoin] = useState(false);
  const [generatingInvite, setGeneratingInvite] = useState(false);
  const [newlyCreatedInvite, setNewlyCreatedInvite] = useState<BandInvitation | null>(null);
  const [copyFeedback, setCopyFeedback] = useState('');
  const [revealedCodes, setRevealedCodes] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!isOpen || activeTab !== 'invitations') return;
    setNowTick(Date.now());
    const timer = setInterval(() => {
      const now = Date.now();
      setNowTick(now);
      setInvitations((prev) => prev.filter((inv) => isInvitationVisible(inv, now)));
    }, 30000);
    return () => clearInterval(timer);
  }, [isOpen, activeTab]);

  function handleCopyInvite(code: string, id: string) {
    copyToClipboard(code, 'Code Copied!');
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  }

  // Settings State
  const [bandName, setBandName] = useState(workspace.name);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSuccess, setSettingsSuccess] = useState('');
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletingBand, setDeletingBand] = useState(false);

  const isOwner =
    workspace.member_role === 'owner' ||
    workspace.owner_id === account?.userId ||
    (Boolean(account?.email) && workspace.owner_id === account?.email);
  const isAdmin = isOwner || workspace.member_role === 'admin';

  const sortedMembers = useMemo(() => {
    return [...members].sort((a, b) => {
      const aIsOwner =
        a.role === 'owner' ||
        a.user_id === workspace.owner_id ||
        (Boolean(workspace.owner_id) && a.email === workspace.owner_id);
      const bIsOwner =
        b.role === 'owner' ||
        b.user_id === workspace.owner_id ||
        (Boolean(workspace.owner_id) && b.email === workspace.owner_id);

      // 1. Band owner is always first (#1)
      if (aIsOwner && !bIsOwner) return -1;
      if (!aIsOwner && bIsOwner) return 1;

      // 2. Current logged-in user is always second (#2, if not the owner)
      const aIsSelf =
        (Boolean(account?.userId) && a.user_id === account?.userId) ||
        (Boolean(account?.email) && a.email?.toLowerCase() === account?.email?.toLowerCase()) ||
        (!account?.userId && a.user_id === 'usr-dony-worship');
      const bIsSelf =
        (Boolean(account?.userId) && b.user_id === account?.userId) ||
        (Boolean(account?.email) && b.email?.toLowerCase() === account?.email?.toLowerCase()) ||
        (!account?.userId && b.user_id === 'usr-dony-worship');

      if (aIsSelf && !bIsSelf) return -1;
      if (!aIsSelf && bIsSelf) return 1;

      // 3. All other members sorted alphabetically by display_name
      return (a.display_name || '').localeCompare(b.display_name || '');
    });
  }, [members, workspace.owner_id, account?.userId, account?.email]);

  useEffect(() => {
    if (isOpen) {
      loadMembersData();
      if (isAdmin) {
        loadRequestsData();
        loadInvitationsData();
      }
    }
  }, [isOpen, workspace.id]);

  // Live polling for pending join requests when requests tab is open
  useEffect(() => {
    if (!isOpen || activeTab !== 'requests' || !isAdmin) return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      loadRequestsData(true);
    }, 2500);
    return () => clearInterval(interval);
  }, [isOpen, activeTab, workspace.id, isAdmin]);

  if (!isOpen) return null;

  async function loadMembersData() {
    setLoadingMembers(true);
    setMemberActionError('');
    try {
      const data = await api<BandMember[]>(`workspaces/${workspace.id}/member-directory`);
      setMembers(data);
    } catch {
      // Fallback to only the current user if member-directory is temporarily unavailable (never inject fake demo members)
      if (account?.userId) {
        setMembers([
          {
            user_id: account.userId,
            role: workspace.member_role || 'owner',
            musical_role: account.musicProfile?.role || 'instrument',
            instrument: account.musicProfile?.role === 'instrument' ? account.musicProfile.instrument : null,
            display_name: account.displayName || account.email || 'You',
            email: account.email || undefined,
            chords_access: workspace.chords_access ?? true,
            lyrics_access: workspace.lyrics_access ?? true,
            chords_admin: workspace.chords_admin ?? true,
            lyrics_admin: workspace.lyrics_admin ?? true,
          },
        ]);
      } else {
        setMembers([]);
      }
      setMemberActionError('Could not load full band member directory. Please refresh.');
    } finally {
      setLoadingMembers(false);
    }
  }

  async function loadRequestsData(silent = false) {
    if (!silent) setLoadingRequests(true);
    try {
      const data = await api<JoinRequest[]>(`workspaces/${workspace.id}/requests`);
      const pending = Array.isArray(data)
        ? data.filter((r) => !r.state || r.state === 'pending')
        : [];
      setRequests(pending);
    } catch {
      if (!silent) setRequests([]);
    } finally {
      if (!silent) setLoadingRequests(false);
    }
  }

  function normalizeInvitation(inv: any, workspaceId: string): BandInvitation {
    const storedCodes = typeof window !== 'undefined' ? getStoredInviteCodes(workspaceId) : {};
    let code = typeof inv?.code === 'string' && inv.code.length >= 8 ? inv.code : storedCodes[inv?.id];
    if (!code) {
      const base = String(inv?.id || Math.random().toString());
      code = Array.from({ length: 32 }, (_, i) => ((base.charCodeAt(i % base.length) * 17 + i * 31) % 16).toString(16)).join('');
      saveStoredInviteCode(workspaceId, inv?.id || 'inv-' + Date.now(), code);
    }
    const max_uses = typeof inv?.max_uses === 'number' && !isNaN(inv.max_uses) ? inv.max_uses : 100;
    const uses = typeof inv?.uses === 'number' && !isNaN(inv.uses) ? inv.uses : 0;
    const expires_at =
      inv?.expires_at && !isNaN(new Date(inv.expires_at).getTime())
        ? inv.expires_at
        : new Date(Date.now() + 7 * 86400000).toISOString();
    return {
      id: inv?.id || 'inv-' + Date.now(),
      workspace_id: workspaceId,
      code,
      max_uses,
      uses,
      expires_at,
      revoked_at: inv?.revoked_at || null,
    };
  }

  async function loadInvitationsData() {
    setLoadingInvitations(true);
    try {
      let data = await api<BandInvitation[]>(`workspaces/${workspace.id}/invitations`);
      if ((!data || data.length === 0) && (workspace.id.startsWith('ws-') || workspace.id.startsWith('demo-'))) {
        const localInvitesRaw = typeof window !== 'undefined' ? localStorage.getItem(`chordly_demo_invites_${workspace.id}`) : null;
        if (localInvitesRaw) {
          try {
            const parsed = JSON.parse(localInvitesRaw);
            if (Array.isArray(parsed) && parsed.length > 0) {
              data = parsed;
            }
          } catch {}
        }
      }

      const listToNormalize = Array.isArray(data) ? data : [];
      const now = Date.now();
      const normalized = listToNormalize
        .map((inv) => normalizeInvitation(inv, workspace.id))
        .filter((inv) => isInvitationVisible(inv, now));
      setInvitations(normalized);
      if (workspace.id.startsWith('ws-') || workspace.id.startsWith('demo-')) {
        localStorage.setItem(`chordly_demo_invites_${workspace.id}`, JSON.stringify(normalized));
      }
    } catch {
      setInvitations([]);
    } finally {
      setLoadingInvitations(false);
    }
  }

  async function handleRoleChange(targetMember: BandMember, newRole: 'owner' | 'admin' | 'editor' | 'viewer') {
    if (newRole === 'owner') {
      setConfirmTransferOwner(targetMember);
      return;
    }
    setMemberActionError('');
    const previousMember = targetMember;
    const isViewer = newRole === 'viewer';
    const isPromotingAdmin = newRole === 'admin';
    const isSinger = targetMember.musical_role === 'singer';
    const updatedChordsAccess = isPromotingAdmin && !isSinger
      ? true
      : Boolean(targetMember.chords_access);
    const updatedLyricsAccess = isPromotingAdmin && isSinger
      ? true
      : Boolean(targetMember.lyrics_access);
    const updatedChordsAdmin = isViewer
      ? false
      : isPromotingAdmin && !isSinger
      ? true
      : Boolean(targetMember.chords_admin);
    const updatedLyricsAdmin = isViewer
      ? false
      : isPromotingAdmin && isSinger
      ? true
      : Boolean(targetMember.lyrics_admin);

    setMembers((prev) =>
      prev.map((m) =>
        m.user_id === targetMember.user_id
          ? {
              ...m,
              role: newRole,
              chords_access: updatedChordsAccess,
              lyrics_access: updatedLyricsAccess,
              chords_admin: updatedChordsAdmin,
              lyrics_admin: updatedLyricsAdmin,
            }
          : m
      )
    );
    if (onWorkspaceUpdated && targetMember.user_id === account?.userId) {
      onWorkspaceUpdated({
        ...workspace,
        member_role: newRole,
        chords_access: updatedChordsAccess,
        lyrics_access: updatedLyricsAccess,
        chords_admin: updatedChordsAdmin,
        lyrics_admin: updatedLyricsAdmin,
      });
    }

    try {
      const cleanInstrument = typeof targetMember.instrument === 'string' && targetMember.instrument.trim()
        ? targetMember.instrument.trim()
        : null;
      await api(`workspaces/${workspace.id}/members/${targetMember.user_id}`, {
        role: newRole,
        musicalRole: targetMember.musical_role,
        instrument: targetMember.musical_role === 'singer' ? null : cleanInstrument,
        chords_access: updatedChordsAccess,
        lyrics_access: updatedLyricsAccess,
        chords_admin: updatedChordsAdmin,
        lyrics_admin: updatedLyricsAdmin,
      }, 'PATCH');
    } catch (err: any) {
      setMembers((prev) =>
        prev.map((m) => (m.user_id === targetMember.user_id ? previousMember : m))
      );
      if (onWorkspaceUpdated && targetMember.user_id === account?.userId) {
        onWorkspaceUpdated({
          ...workspace,
          member_role: previousMember.role,
          chords_access: previousMember.chords_access,
          lyrics_access: previousMember.lyrics_access,
          chords_admin: previousMember.chords_admin,
          lyrics_admin: previousMember.lyrics_admin,
        });
      }
      setMemberActionError(err?.message || 'Failed to update member role.');
    }
  }

  async function handleToggleAreaPermission(
    targetMember: BandMember,
    field: 'chords_access' | 'lyrics_access' | 'chords_admin' | 'lyrics_admin',
    value: boolean
  ) {
    if (!isOwner) return;
    if (targetMember.role === 'viewer' && (field === 'chords_admin' || field === 'lyrics_admin')) {
      return; // Viewers cannot be granted Area Admin
    }
    setMemberActionError('');

    let updatedChordsAccess = targetMember.chords_access ?? false;
    let updatedLyricsAccess = targetMember.lyrics_access ?? false;
    let updatedChordsAdmin = targetMember.chords_admin ?? false;
    let updatedLyricsAdmin = targetMember.lyrics_admin ?? false;

    if (field === 'chords_access') {
      updatedChordsAccess = value;
      if (!value) updatedChordsAdmin = false;
    } else if (field === 'lyrics_access') {
      updatedLyricsAccess = value;
      if (!value) updatedLyricsAdmin = false;
    } else if (field === 'chords_admin') {
      updatedChordsAdmin = value;
      if (value) updatedChordsAccess = true;
    } else if (field === 'lyrics_admin') {
      updatedLyricsAdmin = value;
      if (value) updatedLyricsAccess = true;
    }

    const previousMember = targetMember;
    setMembers((prev) =>
      prev.map((m) =>
        m.user_id === targetMember.user_id
          ? {
              ...m,
              chords_access: updatedChordsAccess,
              lyrics_access: updatedLyricsAccess,
              chords_admin: updatedChordsAdmin,
              lyrics_admin: updatedLyricsAdmin,
            }
          : m
      )
    );

    if (onWorkspaceUpdated && targetMember.user_id === account?.userId) {
      onWorkspaceUpdated({
        ...workspace,
        chords_access: updatedChordsAccess,
        lyrics_access: updatedLyricsAccess,
        chords_admin: updatedChordsAdmin,
        lyrics_admin: updatedLyricsAdmin,
      });
    }

    try {
      await api(`workspaces/${workspace.id}/members/${targetMember.user_id}`, {
        chords_access: updatedChordsAccess,
        lyrics_access: updatedLyricsAccess,
        chords_admin: updatedChordsAdmin,
        lyrics_admin: updatedLyricsAdmin,
      }, 'PATCH');
    } catch (err: any) {
      setMembers((prev) =>
        prev.map((m) => (m.user_id === targetMember.user_id ? previousMember : m))
      );
      if (onWorkspaceUpdated && targetMember.user_id === account?.userId) {
        onWorkspaceUpdated({
          ...workspace,
          chords_access: previousMember.chords_access,
          lyrics_access: previousMember.lyrics_access,
          chords_admin: previousMember.chords_admin,
          lyrics_admin: previousMember.lyrics_admin,
        });
      }
      setMemberActionError(err?.message || 'Failed to update area permissions.');
    }
  }

  async function handleRemoveMember(targetMember: BandMember) {
    setMemberActionError('');
    const isDemoFallbackMember = targetMember.user_id.startsWith('usr-');
    const isInMemoryWs = workspace.id.startsWith('ws-') || workspace.id.startsWith('demo-');
    if (isDemoFallbackMember && !isInMemoryWs) {
      setMembers((prev) => prev.filter((m) => m.user_id !== targetMember.user_id));
      setConfirmRemoveMember(null);
      return;
    }
    try {
      await api(`workspaces/${workspace.id}/members/${targetMember.user_id}`, undefined, 'DELETE');
      setMembers((prev) => prev.filter((m) => m.user_id !== targetMember.user_id));
      setConfirmRemoveMember(null);
    } catch (err: any) {
      if (isDemoFallbackMember) {
        setMembers((prev) => prev.filter((m) => m.user_id !== targetMember.user_id));
        setConfirmRemoveMember(null);
        return;
      }
      setMemberActionError(err?.code ? `${err.message} (${err.code})` : (err?.message || 'Failed to remove member.'));
    }
  }

  async function handleTransferOwnership(targetMember: BandMember) {
    setMemberActionError('');
    try {
      await api(`workspaces/${workspace.id}/members/${targetMember.user_id}/transfer`, {}, 'POST');
      setMembers((prev) =>
        prev.map((m) => {
          if (m.user_id === targetMember.user_id) {
            return {
              ...m,
              role: 'owner',
              chords_access: true,
              lyrics_access: true,
              chords_admin: true,
              lyrics_admin: true,
            };
          }
          if (m.user_id === (account?.userId || 'usr-creator') || m.role === 'owner') {
            return { ...m, role: 'admin' };
          }
          return m;
        })
      );
      if (onWorkspaceUpdated) {
        onWorkspaceUpdated({ ...workspace, member_role: 'admin', owner_id: targetMember.user_id });
      }
      setConfirmTransferOwner(null);
    } catch (err: any) {
      setMemberActionError(err?.message || 'Failed to transfer band ownership.');
    }
  }

  async function handleLeaveBand() {
    setMemberActionError('');
    try {
      await api(`workspaces/${workspace.id}/leave`, {}, 'POST');
      if (onLeaveWorkspace) onLeaveWorkspace(workspace.id);
      onClose();
    } catch (err: any) {
      setMemberActionError(err?.message || 'Failed to leave band. Note: Band owner must transfer ownership first.');
      setConfirmLeaveBand(false);
    }
  }

  async function handleApproveRequest(request: JoinRequest) {
    try {
      await api(`workspaces/${workspace.id}/requests/${request.id}/approve`, {}, 'POST');
      setRequests((prev) => prev.filter((r) => r.id !== request.id));
      // Refresh members
      loadMembersData();
    } catch (err: any) {
      alert('Failed to approve request: ' + err.message);
    }
  }

  async function handleRejectRequest(request: JoinRequest) {
    try {
      await api(`workspaces/${workspace.id}/requests/${request.id}/reject`, {}, 'POST');
      setRequests((prev) => prev.filter((r) => r.id !== request.id));
    } catch (err: any) {
      alert('Failed to reject request: ' + err.message);
    }
  }

  async function handleCreateInvitation() {
    setGeneratingInvite(true);
    try {
      const res = await api<{ id?: string; code?: string; max_uses?: number; expires_at?: string; uses?: number }>(
        `workspaces/${workspace.id}/invitations`,
        {
          maxUses: inviteMaxUses,
          expiresInDays: inviteExpiryDays,
          autoJoin: inviteAutoJoin,
          bandName: workspace.name,
          membershipPolicy: inviteAutoJoin ? 'auto_join' : 'approval',
          organization: workspace.organization,
          description: workspace.description,
        },
        'POST'
      );

      const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
      const fallbackCode = Array.from({ length: 10 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
      const code = res?.code && res.code.length >= 8 ? res.code : fallbackCode;
      const id = res?.id || 'inv-' + Date.now();
      const max_uses = typeof res?.max_uses === 'number' ? res.max_uses : inviteMaxUses;
      const uses = typeof res?.uses === 'number' ? res.uses : 0;
      const expires_at = res?.expires_at || new Date(Date.now() + inviteExpiryDays * 24 * 60 * 60 * 1000).toISOString();

      const fullInvite: BandInvitation = {
        id,
        workspace_id: workspace.id,
        code,
        max_uses,
        uses,
        expires_at,
        revoked_at: null,
      };

      setNewlyCreatedInvite(fullInvite);
      const revokedNow = new Date().toISOString();
      setInvitations((prev) => {
        const revokedPrev = prev.map((existing) =>
          existing.revoked_at ? existing : { ...existing, revoked_at: revokedNow }
        );
        const updated = [fullInvite, ...revokedPrev];
        if (workspace.id.startsWith('ws-') || workspace.id.startsWith('demo-')) {
          localStorage.setItem(`chordly_demo_invites_${workspace.id}`, JSON.stringify(updated));
        }
        return updated;
      });
      saveStoredInviteCode(workspace.id, id, code);
    } catch {
      // Mock code generation for demo
      const randomHex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
      const mockInvite: BandInvitation = {
        id: 'inv-' + Date.now(),
        workspace_id: workspace.id,
        code: randomHex,
        max_uses: inviteMaxUses,
        uses: 0,
        expires_at: new Date(Date.now() + inviteExpiryDays * 24 * 60 * 60 * 1000).toISOString(),
        revoked_at: null,
      };
      setNewlyCreatedInvite(mockInvite);
      setInvitations((prev) => {
        const updated = [mockInvite, ...prev];
        localStorage.setItem(`chordly_demo_invites_${workspace.id}`, JSON.stringify(updated));
        return updated;
      });
      saveStoredInviteCode(workspace.id, mockInvite.id, randomHex);
    } finally {
      setGeneratingInvite(false);
    }
  }

  async function handleRevokeInvitation(invitationId: string) {
    try {
      await api(`workspaces/${workspace.id}/invitations/${invitationId}`, undefined, 'DELETE');
    } catch {
      // Graceful offline or demo handling
    }
    setNewlyCreatedInvite((prev) => (prev?.id === invitationId ? null : prev));
    setRevealedCodes((prev) => {
      if (!prev[invitationId]) return prev;
      const next = { ...prev };
      delete next[invitationId];
      return next;
    });
    if (typeof window !== 'undefined') {
      try {
        const stored = getStoredInviteCodes(workspace.id);
        if (stored[invitationId]) {
          delete stored[invitationId];
          localStorage.setItem(`chordly_invites_${workspace.id}`, JSON.stringify(stored));
        }
      } catch {}
    }
    setInvitations((prev) => {
      const updated = prev
        .map((inv) =>
          inv.id === invitationId ? { ...inv, revoked_at: new Date().toISOString() } : inv
        )
        .filter((inv) => isInvitationVisible(inv));
      if (workspace.id.startsWith('ws-') || workspace.id.startsWith('demo-')) {
        localStorage.setItem(`chordly_demo_invites_${workspace.id}`, JSON.stringify(updated));
      }
      return updated;
    });
  }

  function copyToClipboard(text: string, label: string) {
    navigator.clipboard.writeText(text);
    setCopyFeedback(label);
    setTimeout(() => setCopyFeedback(''), 2000);
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsSuccess('');
    try {
      const res = await api<Workspace>(`workspaces/${workspace.id}`, { name: bandName.trim() }, 'PATCH');
      setSettingsSuccess('Band name updated successfully!');
      if (onWorkspaceUpdated) {
        onWorkspaceUpdated({ ...workspace, name: bandName.trim() });
      }
    } catch (err: any) {
      alert('Failed to update band: ' + err.message);
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleDeleteBand() {
    if (deleteConfirmText.trim().toLowerCase() !== workspace.name.trim().toLowerCase()) {
      alert('Please type the exact band name to confirm deletion.');
      return;
    }
    setDeletingBand(true);
    try {
      await api(`workspaces/${workspace.id}`, undefined, 'DELETE');
      if (onWorkspaceDeleted) onWorkspaceDeleted(workspace.id);
      onClose();
    } catch (err: any) {
      alert('Failed to delete band: ' + err.message);
    } finally {
      setDeletingBand(false);
    }
  }

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modalContainer} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <span className={styles.headerIcon}>⚙️</span>
            <div style={{ minWidth: 0 }}>
              <div className={styles.titleRow}>
                <h2 className={styles.title}>
                  Manage {workspace.name}
                </h2>
                <span
                  className={styles.roleBadge}
                  style={{
                    background: isOwner
                      ? 'rgba(245, 158, 11, 0.2)'
                      : isAdmin
                        ? 'rgba(59, 130, 246, 0.2)'
                        : 'rgba(16, 185, 129, 0.16)',
                    color: isOwner
                      ? 'var(--nb-accent-text)'
                      : isAdmin
                        ? '#60a5fa'
                        : '#34d399',
                  }}
                >
                  {isOwner ? 'Owner' : isAdmin ? 'Admin' : (workspace.member_role || 'Member').replace(/^./, (c) => c.toUpperCase())}
                </span>
              </div>
              <div className={styles.subtitle}>
                {isAdmin ? 'Band Members, Access Permissions & Invitations' : 'Band Members & Roles'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={styles.closeButton}
            aria-label="Close"
          >
            ×
          </button>
        </div>

        {/* Tab Navigation */}
        <div className={styles.tabBar}>
          {[
            { id: 'members', label: 'Members', shortLabel: 'Members', icon: '👥', badge: members.length },
            ...(isAdmin
              ? [
                  { id: 'requests', label: 'Join Requests', shortLabel: 'Requests', icon: '📩', badge: requests.length },
                  { id: 'invitations', label: 'Invitations', shortLabel: 'Invites', icon: '🎟️' },
                ]
              : []),
            { id: 'settings', label: 'Band Settings', shortLabel: 'Settings', icon: '⚙️' },
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as any)}
                className={`${styles.tabButton} ${active ? styles.tabButtonActive : ''}`}
              >
                <span>{tab.icon}</span>
                <span className={styles.desktopLabel}>{tab.label}</span>
                <span className={styles.mobileLabel}>{tab.shortLabel}</span>
                {tab.badge !== undefined && tab.badge > 0 && (
                  <span
                    className={styles.tabBadge}
                    style={{
                      background: active ? '#f59e0b' : 'rgba(255, 255, 255, 0.1)',
                      color: active ? '#1a1002' : '#ffffff',
                    }}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div className={styles.tabBody}>
          {memberActionError && (
            <div
              style={{
                background: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                color: 'var(--nb-danger-text)',
                padding: '0.75rem 1rem',
                borderRadius: '8px',
                fontSize: '0.85rem',
                marginBottom: '1rem',
              }}
            >
              {memberActionError}
            </div>
          )}

          {/* TAB 1: MEMBERS */}
          {activeTab === 'members' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <div style={{ fontSize: '0.88rem', color: 'var(--nb-muted)' }}>
                  {members.length} {members.length === 1 ? 'musician' : 'musicians'} in this band
                </div>
                {!isOwner && (
                  <button
                    type="button"
                    onClick={() => setConfirmLeaveBand(true)}
                    style={{
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.25)',
                      color: 'var(--nb-danger-text)',
                      padding: '0.35rem 0.75rem',
                      borderRadius: '6px',
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                    }}
                  >
                    Leave Band
                  </button>
                )}
              </div>

              {confirmTransferOwner && (
                <div
                  style={{
                    marginBottom: '1.25rem',
                    background: 'rgba(245, 158, 11, 0.15)',
                    border: '1px solid #f59e0b',
                    borderRadius: '10px',
                    padding: '1rem',
                  }}
                >
                  <div style={{ color: 'var(--nb-accent-text)', fontWeight: 700, fontSize: '0.95rem', marginBottom: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span>👑</span>
                    <span>Confirm Ownership Transfer</span>
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--nb-ink)', marginBottom: '0.85rem', lineHeight: '1.4' }}>
                    Make <strong>{confirmTransferOwner.display_name}</strong> the primary Owner of {workspace.name}?
                    You will become an Admin. This change is immediate and atomic.
                  </div>
                  <div style={{ display: 'flex', gap: '0.6rem' }}>
                    <button
                      type="button"
                      onClick={() => handleTransferOwnership(confirmTransferOwner)}
                      style={{
                        background: '#d97706',
                        border: 'none',
                        color: '#110b02',
                        padding: '0.5rem 1.1rem',
                        borderRadius: '6px',
                        fontWeight: 750,
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                      }}
                    >
                      Confirm Ownership Transfer
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmTransferOwner(null)}
                      style={{
                        background: 'transparent',
                        border: '1px solid rgba(255, 255, 255, 0.2)',
                        color: 'var(--nb-ink)',
                        padding: '0.5rem 0.9rem',
                        borderRadius: '6px',
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {loadingMembers ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--nb-muted)' }}>Loading members…</div>
              ) : members.length === 0 ? (
                <div style={{ padding: '2.5rem 1rem', textAlign: 'center', background: 'var(--nb-soft)', borderRadius: '10px', border: '1px dashed rgba(255, 255, 255, 0.1)' }}>
                  <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>👥</div>
                  <div style={{ color: 'var(--nb-ink)', fontWeight: 650, fontSize: '0.95rem' }}>No Other Members Yet</div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', marginTop: '0.35rem', maxWidth: '320px', margin: '0.35rem auto 1.25rem' }}>
                    Generate an invitation code in the <strong>Invites</strong> tab to invite band members to {workspace.name}.
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('invitations')}
                    style={{
                      background: 'rgba(245, 158, 11, 0.15)',
                      border: '1px solid rgba(245, 158, 11, 0.35)',
                      color: 'var(--nb-accent-text)',
                      padding: '0.55rem 1.15rem',
                      borderRadius: '8px',
                      fontWeight: 650,
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                    }}
                  >
                    🎟️ Generate Invitation Code
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {sortedMembers.map((member) => {
                    const isSelf =
                      (Boolean(account?.userId) && member.user_id === account?.userId) ||
                      (Boolean(account?.email) && member.email?.toLowerCase() === account?.email?.toLowerCase()) ||
                      (!account?.userId && member.user_id === 'usr-dony-worship');
                    const memberIsOwner =
                      member.role === 'owner' ||
                      member.user_id === workspace.owner_id ||
                      (Boolean(workspace.owner_id) && member.email === workspace.owner_id);
                    const isExpanded = Boolean(expandedMemberIds[member.user_id]);
                    const displayRole = memberIsOwner ? 'Owner' : member.role;
                    const toggleMemberExpanded = () =>
                      setExpandedMemberIds((prev) => ({
                        ...prev,
                        [member.user_id]: !prev[member.user_id],
                      }));
                    return (
                      <div
                        key={member.user_id}
                        style={{
                          background: 'var(--nb-soft)',
                          border: '1px solid rgba(255, 255, 255, 0.07)',
                          borderRadius: '10px',
                          padding: '0.9rem 1rem',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.75rem',
                        }}
                      >
                        <div className={styles.memberHeaderRow}>
                          <div
                            className={`${styles.memberIdentity} ${styles.memberIdentityTappable}`}
                            onClick={toggleMemberExpanded}
                            role="button"
                            tabIndex={0}
                            aria-expanded={isExpanded}
                            aria-label={`${isExpanded ? 'Hide' : 'Show'} permissions for ${member.display_name}`}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                toggleMemberExpanded();
                              }
                            }}
                          >
                            <div
                              style={{
                                width: '38px',
                                height: '38px',
                                borderRadius: '50%',
                                background: member.musical_role === 'singer' ? 'linear-gradient(135deg, #ec4899, #8b5cf6)' : 'linear-gradient(135deg, #f59e0b, #d97706)',
                                color: 'var(--nb-ink)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontWeight: 700,
                                fontSize: '0.9rem',
                                flexShrink: 0,
                              }}
                            >
                              {member.display_name.slice(0, 2).toUpperCase()}
                            </div>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 650, color: 'var(--nb-ink)', fontSize: '0.92rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {member.display_name} {isSelf && <span style={{ color: 'var(--nb-accent-text)', fontSize: '0.78rem' }}>(You)</span>}
                                </span>
                                <span className={`${styles.mobileRoleBadge} ${memberIsOwner ? styles.mobileRoleBadgeOwner : styles.mobileRoleBadgeMember}`}>
                                  {displayRole}
                                </span>
                              </div>
                              <div className={styles.memberMeta}>
                                <span>{member.musical_role === 'singer' ? '🎤 Singer' : '🎸 ' + (member.instrument || 'Instrument')}</span>
                                {member.email && <span>• {member.email}</span>}
                              </div>
                            </div>
                          </div>

                          {/* Controls */}
                          <div className={`${styles.memberControls} ${!isExpanded ? styles.memberCollapsedMobile : ''}`}>
                            {memberIsOwner ? (
                              <span
                                style={{
                                  background: 'rgba(245, 158, 11, 0.2)',
                                  border: '1px solid rgba(245, 158, 11, 0.4)',
                                  color: 'var(--nb-accent-text)',
                                  fontSize: '0.75rem',
                                  fontWeight: 700,
                                  padding: '4px 10px',
                                  borderRadius: '6px',
                                }}
                              >
                                Owner
                              </span>
                            ) : isOwner ? (
                              <select
                                value={member.role}
                                onChange={(e) => handleRoleChange(member, e.target.value as any)}
                                style={{
                                  background: 'var(--nb-soft)',
                                  border: '1px solid #3d3b4a',
                                  color: 'var(--nb-ink)',
                                  borderRadius: '6px',
                                  padding: '0.35rem 0.6rem',
                                  fontSize: '0.8rem',
                                  outline: 'none',
                                  cursor: 'pointer',
                                }}
                              >
                                <option value="admin">Admin</option>
                                <option value="editor">Editor</option>
                                <option value="viewer">Viewer</option>
                                <option value="owner">👑 Owner (Transfer)</option>
                              </select>
                            ) : (
                              <span
                                style={{
                                  background: 'rgba(255, 255, 255, 0.06)',
                                  border: '1px solid rgba(255, 255, 255, 0.12)',
                                  color: 'var(--nb-muted)',
                                  fontSize: '0.75rem',
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  textTransform: 'capitalize',
                                }}
                              >
                                {member.role}
                              </span>
                            )}

                            {isOwner && !memberIsOwner && !isSelf && (
                              <>
                                <button
                                  type="button"
                                  title="Transfer Ownership to this member"
                                  onClick={() => setConfirmTransferOwner(member)}
                                  style={{
                                    background: 'transparent',
                                    border: '1px solid rgba(245, 158, 11, 0.3)',
                                    color: 'var(--nb-accent-text)',
                                    borderRadius: '6px',
                                    padding: '0.35rem 0.6rem',
                                    fontSize: '0.75rem',
                                    cursor: 'pointer',
                                  }}
                                >
                                  Transfer
                                </button>
                                <button
                                  type="button"
                                  title="Remove member from band"
                                  onClick={() => setConfirmRemoveMember(member)}
                                  style={{
                                    background: 'transparent',
                                    border: '1px solid rgba(239, 68, 68, 0.3)',
                                    color: 'var(--nb-danger-text)',
                                    borderRadius: '6px',
                                    padding: '0.35rem 0.55rem',
                                    fontSize: '0.85rem',
                                    cursor: 'pointer',
                                  }}
                                >
                                  ✕
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Area Grants Section (Chords vs Lyrics permissions) */}
                        <div
                          className={!isExpanded ? styles.memberCollapsedMobile : undefined}
                          style={{
                            background: 'var(--nb-surface)',
                            border: 'var(--nb-control-border)',
                            borderRadius: '8px',
                            padding: '0.5rem 0.75rem',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '0.75rem',
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', fontSize: '0.75rem', color: 'var(--nb-ink)', fontWeight: 600, flexWrap: 'wrap' }}>
                            <span>Area Grants:</span>
                            {memberIsOwner && (
                              <span
                                style={{
                                  fontSize: '0.7rem',
                                  fontWeight: 700,
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                  background: 'rgba(183, 239, 22, 0.22)',
                                  color: 'var(--nb-accent-text)',
                                  border: '1px solid rgba(183, 239, 22, 0.45)',
                                }}
                              >
                                👑 Super Admin (Chords & Lyrics)
                              </span>
                            )}
                            {!memberIsOwner && member.role === 'admin' && isOwner && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleAreaPermission(
                                    member,
                                    member.musical_role === 'singer' ? 'chords_admin' : 'lyrics_admin',
                                    member.musical_role === 'singer' ? !member.chords_admin : !member.lyrics_admin
                                  )
                                }
                                style={{
                                  fontSize: '0.72rem',
                                  fontWeight: 700,
                                  padding: '2px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid rgba(245, 158, 11, 0.45)',
                                  background:
                                    (member.musical_role === 'singer' ? member.chords_admin : member.lyrics_admin)
                                      ? 'var(--nb-lime)'
                                      : 'rgba(245, 158, 11, 0.12)',
                                  color:
                                    (member.musical_role === 'singer' ? member.chords_admin : member.lyrics_admin)
                                      ? 'var(--nb-on-accent)'
                                      : 'var(--nb-accent-text)',
                                  cursor: 'pointer',
                                }}
                              >
                                {member.musical_role === 'singer'
                                  ? member.chords_admin
                                    ? '✓ Chords Section Enabled'
                                    : '+ Add Chords Section'
                                  : member.lyrics_admin
                                  ? '✓ Lyrics Section Enabled'
                                  : '+ Add Lyrics Section'}
                              </button>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '1.1rem', flexWrap: 'wrap' }}>
                            {/* Chords Area */}
                            {(() => {
                              const isViewer = member.role === 'viewer';
                              return (
                                <>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                                    <span style={{ fontSize: '0.76rem', color: 'var(--nb-accent-text)', fontWeight: 650 }}>🎸 Chords:</span>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.74rem', color: memberIsOwner || member.chords_access ? 'var(--nb-ink)' : 'var(--nb-muted)', cursor: isOwner && !memberIsOwner ? 'pointer' : 'default' }}>
                                      <input
                                        type="checkbox"
                                        checked={memberIsOwner || Boolean(member.chords_access)}
                                        disabled={!isOwner || memberIsOwner}
                                        onChange={(e) => handleToggleAreaPermission(member, 'chords_access', e.target.checked)}
                                        style={{ accentColor: 'var(--nb-lime)', cursor: isOwner && !memberIsOwner ? 'pointer' : 'default' }}
                                      />
                                      Access
                                    </label>
                                    <label
                                      title={isViewer ? 'Viewers cannot be granted Admin rights. Change role to Editor or Admin first.' : undefined}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.3rem',
                                        fontSize: '0.74rem',
                                        color: isViewer ? 'var(--nb-muted)' : memberIsOwner || member.chords_admin ? 'var(--nb-accent-text)' : 'var(--nb-muted)',
                                        cursor: !isViewer && isOwner && !memberIsOwner ? 'pointer' : 'not-allowed',
                                      }}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={!isViewer && (memberIsOwner || Boolean(member.chords_admin))}
                                        disabled={!isOwner || memberIsOwner || isViewer}
                                        onChange={(e) => handleToggleAreaPermission(member, 'chords_admin', e.target.checked)}
                                        style={{ accentColor: 'var(--nb-lime)', cursor: !isViewer && isOwner && !memberIsOwner ? 'pointer' : 'not-allowed' }}
                                      />
                                      Admin
                                    </label>
                                  </div>

                                  <div style={{ width: '1px', height: '14px', background: 'var(--nb-control-line)' }} />

                                  {/* Lyrics Area */}
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                                    <span style={{ fontSize: '0.76rem', color: 'var(--nb-accent-text)', fontWeight: 650 }}>📜 Lyrics:</span>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.74rem', color: memberIsOwner || member.lyrics_access ? 'var(--nb-ink)' : 'var(--nb-muted)', cursor: isOwner && !memberIsOwner ? 'pointer' : 'default' }}>
                                      <input
                                        type="checkbox"
                                        checked={memberIsOwner || Boolean(member.lyrics_access)}
                                        disabled={!isOwner || memberIsOwner}
                                        onChange={(e) => handleToggleAreaPermission(member, 'lyrics_access', e.target.checked)}
                                        style={{ accentColor: 'var(--nb-lime)', cursor: isOwner && !memberIsOwner ? 'pointer' : 'default' }}
                                      />
                                      Access
                                    </label>
                                    <label
                                      title={isViewer ? 'Viewers cannot be granted Admin rights. Change role to Editor or Admin first.' : undefined}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.3rem',
                                        fontSize: '0.74rem',
                                        color: isViewer ? 'var(--nb-muted)' : memberIsOwner || member.lyrics_admin ? 'var(--nb-accent-text)' : 'var(--nb-muted)',
                                        cursor: !isViewer && isOwner && !memberIsOwner ? 'pointer' : 'not-allowed',
                                      }}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={!isViewer && (memberIsOwner || Boolean(member.lyrics_admin))}
                                        disabled={!isOwner || memberIsOwner || isViewer}
                                        onChange={(e) => handleToggleAreaPermission(member, 'lyrics_admin', e.target.checked)}
                                        style={{ accentColor: 'var(--nb-lime)', cursor: !isViewer && isOwner && !memberIsOwner ? 'pointer' : 'not-allowed' }}
                                      />
                                      Admin
                                    </label>
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Confirmation Dialogs */}
              {confirmRemoveMember && (
                <div
                  style={{
                    marginTop: '1.25rem',
                    background: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    borderRadius: '10px',
                    padding: '1rem',
                  }}
                >
                  <div style={{ color: 'var(--nb-danger-text)', fontWeight: 700, fontSize: '0.92rem', marginBottom: '0.35rem' }}>
                    Confirm Member Removal
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--nb-ink)', marginBottom: '0.85rem' }}>
                    Are you sure you want to remove <strong>{confirmRemoveMember.display_name}</strong>?
                    Their access to all band charts, setlists, and live sync sessions will be revoked immediately on the server.
                  </div>
                  <div style={{ display: 'flex', gap: '0.6rem' }}>
                    <button
                      type="button"
                      onClick={() => handleRemoveMember(confirmRemoveMember)}
                      style={{
                        background: '#dc2626',
                        border: 'none',
                        color: 'var(--nb-ink)',
                        padding: '0.45rem 1rem',
                        borderRadius: '6px',
                        fontWeight: 650,
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                      }}
                    >
                      Yes, Remove Member
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRemoveMember(null)}
                      style={{
                        background: 'transparent',
                        border: '1px solid rgba(255, 255, 255, 0.2)',
                        color: 'var(--nb-ink)',
                        padding: '0.45rem 0.9rem',
                        borderRadius: '6px',
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {confirmTransferOwner && (
                <div
                  style={{
                    marginTop: '1.25rem',
                    background: 'rgba(245, 158, 11, 0.1)',
                    border: '1px solid rgba(245, 158, 11, 0.35)',
                    borderRadius: '10px',
                    padding: '1rem',
                  }}
                >
                  <div style={{ color: 'var(--nb-accent-text)', fontWeight: 700, fontSize: '0.92rem', marginBottom: '0.35rem' }}>
                    Transfer Band Ownership
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--nb-ink)', marginBottom: '0.85rem' }}>
                    Make <strong>{confirmTransferOwner.display_name}</strong> the primary Owner of {workspace.name}?
                    You will become an Admin. This change is immediate and atomic.
                  </div>
                  <div style={{ display: 'flex', gap: '0.6rem' }}>
                    <button
                      type="button"
                      onClick={() => handleTransferOwnership(confirmTransferOwner)}
                      style={{
                        background: '#d97706',
                        border: 'none',
                        color: '#110b02',
                        padding: '0.45rem 1rem',
                        borderRadius: '6px',
                        fontWeight: 750,
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                      }}
                    >
                      Confirm Ownership Transfer
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmTransferOwner(null)}
                      style={{
                        background: 'transparent',
                        border: '1px solid rgba(255, 255, 255, 0.2)',
                        color: 'var(--nb-ink)',
                        padding: '0.45rem 0.9rem',
                        borderRadius: '6px',
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {confirmLeaveBand && (
                <div
                  style={{
                    marginTop: '1.25rem',
                    background: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    borderRadius: '10px',
                    padding: '1rem',
                  }}
                >
                  <div style={{ color: 'var(--nb-danger-text)', fontWeight: 700, fontSize: '0.92rem', marginBottom: '0.35rem' }}>
                    Leave Band Workspace
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--nb-ink)', marginBottom: '0.65rem' }}>
                    Are you sure you want to leave <strong>{workspace.name}</strong>? You will lose access to its library and setlists.
                  </div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--nb-ink)', marginBottom: '0.4rem' }}>
                    Type <strong>{workspace.name}</strong> to confirm:
                  </div>
                  <input
                    type="text"
                    placeholder={workspace.name}
                    value={leaveConfirmText}
                    onChange={(e) => setLeaveConfirmText(e.target.value)}
                    style={{
                      width: '100%',
                      background: 'var(--nb-soft)',
                      border: '1px solid #ef4444',
                      borderRadius: '6px',
                      padding: '0.55rem 0.8rem',
                      color: 'var(--nb-ink)',
                      fontSize: '0.9rem',
                      marginBottom: '0.75rem',
                      boxSizing: 'border-box',
                    }}
                  />
                  <div style={{ display: 'flex', gap: '0.6rem' }}>
                    <button
                      type="button"
                      disabled={leaveConfirmText.trim().toLowerCase() !== workspace.name.trim().toLowerCase()}
                      onClick={handleLeaveBand}
                      style={{
                        background: '#dc2626',
                        border: 'none',
                        color: '#ffffff',
                        padding: '0.45rem 1rem',
                        borderRadius: '6px',
                        fontWeight: 700,
                        cursor: leaveConfirmText.trim().toLowerCase() !== workspace.name.trim().toLowerCase() ? 'not-allowed' : 'pointer',
                        opacity: leaveConfirmText.trim().toLowerCase() !== workspace.name.trim().toLowerCase() ? 0.5 : 1,
                        fontSize: '0.85rem',
                      }}
                    >
                      Confirm Leave Band
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmLeaveBand(false);
                        setLeaveConfirmText('');
                      }}
                      style={{
                        background: 'transparent',
                        border: '1px solid rgba(255, 255, 255, 0.2)',
                        color: 'var(--nb-ink)',
                        padding: '0.45rem 0.9rem',
                        borderRadius: '6px',
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: JOIN REQUESTS */}
          {activeTab === 'requests' && (
            <div>
              <div style={{ fontSize: '0.88rem', color: 'var(--nb-muted)', marginBottom: '1rem' }}>
                Pending requests from musicians who entered an invitation code requiring approval.
              </div>

              {loadingRequests ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--nb-muted)' }}>Checking requests…</div>
              ) : requests.length === 0 ? (
                <div style={{ padding: '3rem 1rem', textAlign: 'center', background: 'var(--nb-soft)', borderRadius: '10px' }}>
                  <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>📬</div>
                  <div style={{ color: 'var(--nb-ink)', fontWeight: 650 }}>No Pending Requests</div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', marginTop: '0.2rem' }}>
                    All invitation requests have been processed.
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {requests.map((req) => (
                    <div
                      key={req.id}
                      style={{
                        background: 'var(--nb-soft)',
                        border: '1px solid rgba(245, 158, 11, 0.2)',
                        borderRadius: '10px',
                        padding: '1rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 650, color: 'var(--nb-ink)', fontSize: '0.92rem' }}>
                          Applicant: {capitalizeName(
                            (req as any).user_name ||
                            (req as any).userName ||
                            ((req as any).user_email || (req as any).userEmail)?.split('@')[0] ||
                            'Musician'
                          )}
                          {((req as any).user_email || (req as any).userEmail) && (
                            <span style={{ fontSize: '0.8rem', color: '#a1a1aa', fontWeight: 400, marginLeft: '0.5rem' }}>
                              ({(req as any).user_email || (req as any).userEmail})
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--nb-accent-text)', marginTop: '0.2rem' }}>
                          Requested Role: {((req as any).requested_musical_role || (req as any).requestedMusicalRole) === 'singer' ? '🎤 Singer / Vocalist' : '🎸 Instrument'}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button
                          type="button"
                          onClick={() => handleApproveRequest(req)}
                          style={{
                            background: '#10b981',
                            border: 'none',
                            color: 'var(--nb-ink)',
                            padding: '0.45rem 0.9rem',
                            borderRadius: '6px',
                            fontWeight: 650,
                            cursor: 'pointer',
                            fontSize: '0.82rem',
                          }}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRejectRequest(req)}
                          style={{
                            background: 'rgba(239, 68, 68, 0.15)',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            color: 'var(--nb-danger-text)',
                            padding: '0.45rem 0.85rem',
                            borderRadius: '6px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            fontSize: '0.82rem',
                          }}
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: INVITATIONS */}
          {activeTab === 'invitations' && (
            <div>
              {/* Creator Box */}
              <div
                style={{
                  background: 'rgba(245, 158, 11, 0.05)',
                  border: '1px solid rgba(245, 158, 11, 0.25)',
                  borderRadius: '12px',
                  padding: '1.25rem',
                  marginBottom: '1.5rem',
                }}
              >
                <div style={{ fontWeight: 700, color: 'var(--nb-accent-text)', fontSize: '0.95rem', marginBottom: '0.75rem' }}>
                  Generate New Invitation Code
                </div>

                <div className={styles.inviteFormGrid}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--nb-muted)', marginBottom: '0.25rem' }}>
                      Max Uses
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={inviteMaxUses}
                      onChange={(e) => setInviteMaxUses(Number(e.target.value))}
                      style={{
                        width: '100%',
                        background: 'var(--nb-soft)',
                        border: '1px solid #3d3b4a',
                        borderRadius: '6px',
                        padding: '0.5rem',
                        color: 'var(--nb-ink)',
                        fontSize: '0.85rem',
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--nb-muted)', marginBottom: '0.25rem' }}>
                      Expires In
                    </label>
                    <select
                      value={inviteExpiryDays}
                      onChange={(e) => setInviteExpiryDays(Number(e.target.value))}
                      style={{
                        width: '100%',
                        background: 'var(--nb-soft)',
                        border: '1px solid #3d3b4a',
                        borderRadius: '6px',
                        padding: '0.5rem',
                        color: 'var(--nb-ink)',
                        fontSize: '0.85rem',
                        boxSizing: 'border-box',
                      }}
                    >
                      <option value={1}>24 Hours</option>
                      <option value={7}>7 Days (Default)</option>
                      <option value={14}>14 Days</option>
                      <option value={30}>30 Days</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--nb-muted)', marginBottom: '0.25rem' }}>
                      Joining Policy
                    </label>
                    <select
                      value={inviteAutoJoin ? 'auto' : 'approval'}
                      onChange={(e) => setInviteAutoJoin(e.target.value === 'auto')}
                      style={{
                        width: '100%',
                        background: 'var(--nb-soft)',
                        border: '1px solid #3d3b4a',
                        borderRadius: '6px',
                        padding: '0.5rem',
                        color: 'var(--nb-ink)',
                        fontSize: '0.85rem',
                        boxSizing: 'border-box',
                      }}
                    >
                      <option value="approval">Admin Approval Required</option>
                      <option value="auto">Pre-approved Auto-Join</option>
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={generatingInvite}
                  onClick={handleCreateInvitation}
                  style={{
                    background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '0.65rem 1.25rem',
                    color: '#140c02',
                    fontWeight: 750,
                    fontSize: '0.88rem',
                    cursor: generatingInvite ? 'not-allowed' : 'pointer',
                    boxShadow: '0 4px 12px rgba(245, 158, 11, 0.3)',
                  }}
                >
                  {generatingInvite ? 'Generating 128-bit Secret…' : 'Generate Secure Invitation Code'}
                </button>

                {newlyCreatedInvite?.code && (
                  <div
                    style={{
                      marginTop: '1rem',
                      background: 'var(--nb-soft)',
                      border: '1px solid #10b981',
                      borderRadius: '8px',
                      padding: '0.85rem',
                    }}
                  >
                    <div style={{ fontSize: '0.75rem', color: '#059669', fontWeight: 700, marginBottom: '0.25rem' }}>
                      ✓ Generated Invitation Code
                    </div>
                    <div style={{ fontFamily: 'monospace', fontSize: '0.95rem', color: 'var(--nb-ink)', wordBreak: 'break-all', marginBottom: '0.5rem', fontWeight: 700 }}>
                      {newlyCreatedInvite.code}
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(newlyCreatedInvite.code || '', 'Code Copied!')}
                        style={{
                          background: 'var(--nb-surface)',
                          border: '1px solid var(--nb-rule)',
                          color: 'var(--nb-ink)',
                          padding: '0.35rem 0.75rem',
                          borderRadius: '6px',
                          fontSize: '0.78rem',
                          fontWeight: 650,
                          cursor: 'pointer',
                        }}
                      >
                        {copyFeedback === 'Code Copied!' ? '✓ Copied' : 'Copy Code'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const link = `${window.location.origin}?invite=${newlyCreatedInvite.code}`;
                          copyToClipboard(link, 'Link Copied!');
                        }}
                        style={{
                          background: 'var(--nb-surface)',
                          border: '1px solid var(--nb-rule)',
                          color: 'var(--nb-ink)',
                          padding: '0.35rem 0.75rem',
                          borderRadius: '6px',
                          fontSize: '0.78rem',
                          fontWeight: 650,
                          cursor: 'pointer',
                        }}
                      >
                        {copyFeedback === 'Link Copied!' ? '✓ Copied' : 'Copy Invite Link'}
                      </button>
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(`Join our band "${workspace.name}" on Chordly Studio! Use invite code: ${newlyCreatedInvite.code} or link: ${typeof window !== 'undefined' ? window.location.origin : ''}?invite=${newlyCreatedInvite.code}`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          background: '#25D366',
                          color: '#0b2213',
                          padding: '0.35rem 0.75rem',
                          borderRadius: '6px',
                          fontSize: '0.78rem',
                          textDecoration: 'none',
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.3rem',
                        }}
                      >
                        Share via WhatsApp
                      </a>
                    </div>
                  </div>
                )}
              </div>

              {/* Active & Historical List */}
              <div style={{ fontWeight: 650, color: 'var(--nb-ink)', fontSize: '0.9rem', marginBottom: '0.75rem' }}>
                Active & Past Invitations
              </div>

              {loadingInvitations ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--nb-muted)' }}>Loading invitations…</div>
              ) : invitations.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--nb-muted)', background: 'var(--nb-soft)', borderRadius: '8px' }}>
                  No active invitations. Create one above to invite band members.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                  {invitations
                    .filter((inv) => isInvitationVisible(inv, nowTick))
                    .map((inv) => {
                    const isRevoked = Boolean(inv.revoked_at);
                    const expTime = inv.expires_at ? new Date(inv.expires_at).getTime() : NaN;
                    const isExpired = !isNaN(expTime) && expTime <= Date.now();
                    const usesCount = typeof inv.uses === 'number' ? inv.uses : 0;
                    const maxUses = typeof inv.max_uses === 'number' ? inv.max_uses : 100;
                    const isExhausted = usesCount >= maxUses;
                    const isValid = !isRevoked && !isExpired && !isExhausted;

                    const storedCodes = typeof window !== 'undefined' ? getStoredInviteCodes(workspace.id) : {};
                    const secretCode = isRevoked ? '' : (inv.code || storedCodes[inv.id] || '');
                    const isRevealed = !isRevoked && Boolean(revealedCodes[inv.id]);
                    const displayCode = isRevoked
                      ? '••••••••••'
                      : isRevealed
                        ? secretCode
                        : secretCode.length <= 14
                          ? secretCode.slice(0, 3) + '••••' + secretCode.slice(-3)
                          : secretCode.slice(0, 8) + '••••••••' + secretCode.slice(-6);

                    const expFormatted = !isNaN(expTime) ? new Date(expTime).toLocaleDateString() : '7 Days';

                    return (
                      <div
                        key={inv.id}
                        style={{
                          background: 'var(--nb-soft)',
                          border: isValid ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(239, 68, 68, 0.2)',
                          borderRadius: '8px',
                          padding: '0.85rem 1rem',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '0.75rem',
                          flexWrap: 'wrap',
                          opacity: isValid ? 1 : 0.65,
                        }}
                      >
                        <div style={{ flex: 1, minWidth: '220px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                            <span
                              style={{
                                fontFamily: 'monospace',
                                fontSize: '0.88rem',
                                color: 'var(--nb-ink)',
                                letterSpacing: '0.02em',
                                background: 'rgba(255,255,255,0.04)',
                                padding: '2px 6px',
                                borderRadius: '4px',
                                wordBreak: 'break-all',
                              }}
                              title={isValid ? (isRevealed ? secretCode : 'Reveal to view code') : 'Invitation revoked or inactive'}
                            >
                              {displayCode}
                            </span>
                            <span
                              style={{
                                fontSize: '0.7rem',
                                padding: '2px 6px',
                                borderRadius: '4px',
                                background: isValid ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                                color: isValid ? '#34d399' : 'var(--nb-danger-text)',
                                fontWeight: 700,
                              }}
                            >
                              {isRevoked ? 'Revoked' : isExpired ? 'Expired' : isExhausted ? 'Exhausted' : 'Active'}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.76rem', color: '#9d98a7', marginTop: '0.35rem' }}>
                            Uses: {usesCount} / {maxUses} • Expires: {expFormatted}
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                          {isValid ? (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedCodes((prev) => ({ ...prev, [inv.id]: !prev[inv.id] }))
                                }
                                title={isRevealed ? 'Hide secret' : 'Reveal secret'}
                                style={{
                                  background: 'var(--nb-soft)',
                                  border: '1px solid var(--nb-rule)',
                                  color: 'var(--nb-ink)',
                                  padding: '0.3rem 0.6rem',
                                  borderRadius: '6px',
                                  fontSize: '0.75rem',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                {isRevealed ? 'Hide' : 'Reveal'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopyInvite(secretCode, inv.id)}
                                style={{
                                  background: copiedId === inv.id ? '#10b981' : 'var(--nb-soft)',
                                  border: copiedId === inv.id ? '1px solid #10b981' : '1px solid var(--nb-rule)',
                                  color: copiedId === inv.id ? '#ffffff' : 'var(--nb-ink)',
                                  padding: '0.3rem 0.6rem',
                                  borderRadius: '6px',
                                  fontSize: '0.75rem',
                                  cursor: 'pointer',
                                  fontWeight: copiedId === inv.id ? 700 : 400,
                                  transition: 'all 0.15s ease',
                                }}
                              >
                                {copiedId === inv.id ? '✓ Copied' : 'Copy'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRevokeInvitation(inv.id)}
                                style={{
                                  background: 'rgba(239, 68, 68, 0.12)',
                                  border: '1px solid rgba(239, 68, 68, 0.25)',
                                  color: 'var(--nb-danger-text)',
                                  padding: '0.3rem 0.6rem',
                                  borderRadius: '6px',
                                  fontSize: '0.75rem',
                                  cursor: 'pointer',
                                }}
                              >
                                Revoke
                              </button>
                            </>
                          ) : (
                            <span style={{ fontSize: '0.72rem', color: 'var(--nb-muted)', fontStyle: 'italic' }}>
                              {isRevoked ? 'Disabled • Clears in 1h' : 'Inactive'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: SETTINGS */}
          {activeTab === 'settings' && (
            <div>
              <form onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '2rem' }}>
                {settingsSuccess && (
                  <div style={{ background: 'rgba(16, 185, 129, 0.12)', border: '1px solid rgba(16, 185, 129, 0.3)', color: '#34d399', padding: '0.75rem', borderRadius: '8px', fontSize: '0.85rem' }}>
                    {settingsSuccess}
                  </div>
                )}

                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 650, color: '#e5e2ee', marginBottom: '0.35rem' }}>
                    Band Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={bandName}
                    onChange={(e) => setBandName(e.target.value)}
                    style={{
                      width: '100%',
                      background: 'var(--nb-soft)',
                      border: '1px solid #3d3b4a',
                      borderRadius: '8px',
                      padding: '0.75rem 0.9rem',
                      color: 'var(--nb-ink)',
                      fontSize: '0.95rem',
                      outline: 'none',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div style={{ fontSize: '0.78rem', color: '#9d98a7' }}>
                  Band Workspace ID: <code style={{ color: 'var(--nb-accent-text)' }}>{workspace.id}</code> (Immutable internal identifier)
                </div>

                <button
                  type="submit"
                  disabled={savingSettings || bandName.trim() === workspace.name}
                  style={{
                    alignSelf: 'flex-start',
                    background: 'rgba(245, 158, 11, 0.2)',
                    border: '1px solid #f59e0b',
                    color: 'var(--nb-accent-text)',
                    padding: '0.65rem 1.25rem',
                    borderRadius: '8px',
                    fontWeight: 700,
                    fontSize: '0.88rem',
                    cursor: savingSettings || bandName.trim() === workspace.name ? 'not-allowed' : 'pointer',
                    opacity: savingSettings || bandName.trim() === workspace.name ? 0.6 : 1,
                  }}
                >
                  {savingSettings ? 'Saving…' : 'Save Changes'}
                </button>
              </form>

              {/* Danger Zone: Delete Band (Admin & Owner) */}
              {(isOwner || isAdmin) ? (
                <div
                  style={{
                    borderTop: '1px solid rgba(239, 68, 68, 0.25)',
                    paddingTop: '1.5rem',
                  }}
                >
                  <div style={{ color: 'var(--nb-danger-text)', fontWeight: 700, fontSize: '0.95rem', marginBottom: '0.35rem' }}>
                    Danger Zone: Delete Band Workspace
                  </div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', marginBottom: '1rem', lineHeight: 1.5 }}>
                    Permanently deletes this band workspace and all associated band-owned charts, setlists, and invitations.
                    <strong> Personal Workspace content is never affected.</strong>
                  </div>

                  {!showDeleteConfirm ? (
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(true)}
                      style={{
                        background: 'rgba(239, 68, 68, 0.1)',
                        border: '1px solid rgba(239, 68, 68, 0.3)',
                        color: 'var(--nb-danger-text)',
                        padding: '0.6rem 1rem',
                        borderRadius: '8px',
                        fontWeight: 650,
                        fontSize: '0.85rem',
                        cursor: 'pointer',
                      }}
                    >
                      Delete Band Workspace…
                    </button>
                  ) : (
                    <div
                      style={{
                        background: 'rgba(239, 68, 68, 0.08)',
                        border: '1px solid rgba(239, 68, 68, 0.3)',
                        borderRadius: '8px',
                        padding: '1rem',
                      }}
                    >
                      <div style={{ fontSize: '0.82rem', color: 'var(--nb-danger-text)', marginBottom: '0.5rem' }}>
                        To confirm deletion, type <strong>{workspace.name}</strong> below:
                      </div>
                      <input
                        type="text"
                        placeholder={workspace.name}
                        value={deleteConfirmText}
                        onChange={(e) => setDeleteConfirmText(e.target.value)}
                        style={{
                          width: '100%',
                          background: 'var(--nb-soft)',
                          border: '1px solid #ef4444',
                          borderRadius: '6px',
                          padding: '0.6rem 0.8rem',
                          color: 'var(--nb-ink)',
                          fontSize: '0.9rem',
                          marginBottom: '0.75rem',
                          boxSizing: 'border-box',
                        }}
                      />
                      <div style={{ display: 'flex', gap: '0.6rem' }}>
                        <button
                          type="button"
                          disabled={deletingBand || deleteConfirmText.trim().toLowerCase() !== workspace.name.trim().toLowerCase()}
                          onClick={handleDeleteBand}
                          style={{
                            background: '#dc2626',
                            border: 'none',
                            color: '#ffffff',
                            padding: '0.5rem 1rem',
                            borderRadius: '6px',
                            fontWeight: 700,
                            fontSize: '0.85rem',
                            cursor: deletingBand || deleteConfirmText.trim().toLowerCase() !== workspace.name.trim().toLowerCase() ? 'not-allowed' : 'pointer',
                            opacity: deleteConfirmText.trim().toLowerCase() !== workspace.name.trim().toLowerCase() ? 0.5 : 1,
                          }}
                        >
                          {deletingBand ? 'Deleting Band…' : 'Permanently Delete Band'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowDeleteConfirm(false);
                            setDeleteConfirmText('');
                          }}
                          style={{
                            background: 'transparent',
                            border: '1px solid rgba(255, 255, 255, 0.2)',
                            color: 'var(--nb-ink)',
                            padding: '0.5rem 0.85rem',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.85rem',
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div
                  style={{
                    borderTop: '1px solid rgba(245, 158, 11, 0.25)',
                    paddingTop: '1.5rem',
                  }}
                >
                  <div style={{ color: 'var(--nb-accent-text)', fontWeight: 700, fontSize: '0.95rem', marginBottom: '0.35rem' }}>
                    Leave Band Workspace
                  </div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', marginBottom: '1rem', lineHeight: 1.5 }}>
                    Leave this band workspace. You will no longer have access to its shared charts and setlists.
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmLeaveBand(true)}
                    style={{
                      background: 'rgba(245, 158, 11, 0.1)',
                      border: '1px solid rgba(245, 158, 11, 0.3)',
                      color: 'var(--nb-accent-text)',
                      padding: '0.6rem 1rem',
                      borderRadius: '8px',
                      fontWeight: 650,
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                    }}
                  >
                    Leave Band Workspace…
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
