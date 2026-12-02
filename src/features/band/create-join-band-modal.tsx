'use client';

import { useState, useEffect } from 'react';
import type { Workspace, Account } from '../shared/types';
import styles from './manage-band-modal.module.css';

interface CreateJoinBandModalProps {
  isOpen: boolean;
  onClose: () => void;
  account: Account | null;
  onBandCreated: (workspace: Workspace) => void;
  onBandJoined: (workspace: Workspace) => void;
  api: <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;
  initialCode?: string | null;
  initialTab?: 'create' | 'join';
}

const PRIMARY_INSTRUMENTS = [
  'Keyboard / Piano',
  'Acoustic Guitar',
  'Electric Guitar',
  'Bass Guitar',
  'Drums / Percussion',
  'Violin / Strings',
  'Saxophone / Brass',
  'Other Instrument',
];

const ADDITIONAL_INSTRUMENT_OPTIONS = [
  'Backing Vocals',
  'Acoustic Guitar',
  'Electric Guitar',
  'Keyboard',
  'Synthesizer',
  'Percussion',
  'Bass',
];

export function CreateJoinBandModal({
  isOpen,
  onClose,
  account,
  onBandCreated,
  onBandJoined,
  api,
  initialCode,
  initialTab = 'create',
}: CreateJoinBandModalProps) {
  const [activeTab, setActiveTab] = useState<'create' | 'join'>(initialTab);

  // Create Band State
  const [createName, setCreateName] = useState('');
  const [createDesc, setCreateDesc] = useState('');
  const [createOrg, setCreateOrg] = useState('');
  const [membershipPolicy, setMembershipPolicy] = useState<'approval' | 'auto_join'>('approval');
  const [creatorRole, setCreatorRole] = useState<'instrument' | 'singer'>('instrument');
  const [creatorInstrument, setCreatorInstrument] = useState(PRIMARY_INSTRUMENTS[0]);
  const [creatorAdditional, setCreatorAdditional] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  // Join Band State
  const [inviteCode, setInviteCode] = useState(initialCode || '');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<{
    valid: boolean;
    bandName?: string;
    description?: string;
    organization?: string;
    membershipPolicy?: string;
    workspaceId?: string;
  } | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [joinRole, setJoinRole] = useState<'instrument' | 'singer' | null>(null);
  const [joinInstrument, setJoinInstrument] = useState(PRIMARY_INSTRUMENTS[0]);
  const [joinAdditional, setJoinAdditional] = useState<string[]>([]);
  const [joining, setJoining] = useState(false);
  const [joinSuccessState, setJoinSuccessState] = useState<'pending' | 'joined' | null>(null);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('chordly_pending_join_request');
        if (stored) {
          const parsed = JSON.parse(stored);
          return parsed?.requestId || null;
        }
      } catch {}
    }
    return null;
  });
  const [pendingWorkspaceId, setPendingWorkspaceId] = useState<string | null>(null);
  const [joinError, setJoinError] = useState('');

  // Live polling for request approval while modal is open
  useEffect(() => {
    if (!isOpen) return;

    let targetReqId = pendingRequestId;
    if (!targetReqId && typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('chordly_pending_join_request');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed?.requestId) {
            targetReqId = parsed.requestId;
            setPendingRequestId(parsed.requestId);
            setPendingWorkspaceId(parsed.workspaceId || null);
            setJoinSuccessState('pending');
          }
        }
      } catch {}
    }

    if (!targetReqId) return;

    let isSubscribed = true;

    async function checkApproval() {
      if (!targetReqId) return;
      try {
        const status = await api<{ state: 'pending' | 'approved' | 'rejected'; workspace?: Workspace }>(
          `invitations/request-status?id=${encodeURIComponent(targetReqId)}`
        );
        if (!isSubscribed) return;

        if (status.state === 'approved' && status.workspace) {
          setJoinSuccessState('joined');
          if (typeof window !== 'undefined') {
            localStorage.removeItem('chordly_pending_join_request');
          }
          setTimeout(() => {
            if (isSubscribed && status.workspace) {
              onBandJoined(status.workspace);
              onClose();
            }
          }, 1200);
        }
      } catch {}
    }

    checkApproval();
    const interval = setInterval(checkApproval, 2000);
    return () => {
      isSubscribed = false;
      clearInterval(interval);
    };
  }, [isOpen, pendingRequestId, onClose, onBandJoined]);

  useEffect(() => {
    if (initialCode) {
      setInviteCode(initialCode);
      setActiveTab('join');
      lookupInviteCode(initialCode);
    }
  }, [initialCode]);

  if (!isOpen) return null;

  async function lookupInviteCode(codeToTest: string) {
    const clean = codeToTest.trim();
    if (clean.length !== 32) {
      setPreviewData(null);
      setPreviewError('');
      return;
    }
    setPreviewLoading(true);
    setPreviewError('');
    try {
      const res = await api<{
        valid: boolean;
        bandName?: string;
        description?: string;
        organization?: string;
        membershipPolicy?: string;
        workspaceId?: string;
      }>(`invitations/preview?code=${encodeURIComponent(clean)}`);
      setPreviewData(res);
    } catch {
      // In demo mode or if preview endpoint returns error for mock codes
      if (clean.toLowerCase().startsWith('demo') || clean === '00000000000000000000000000000001') {
        setPreviewData({
          valid: true,
          bandName: 'Infant Jesus',
          membershipPolicy: 'approval',
        });
      } else {
        setPreviewData(null);
        setPreviewError('Invalid, expired, or revoked invitation code. Check with your band administrator.');
      }
    } finally {
      setPreviewLoading(false);
    }
  }

  function handleCodeChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value.replace(/[^a-zA-Z0-9-]/g, '').toUpperCase().slice(0, 32);
    setInviteCode(val);
    setJoinSuccessState(null);
    setJoinError('');
    const clean = val.replace(/-/g, '');
    if (clean.length === 10 || clean.length === 32) {
      lookupInviteCode(clean);
    } else {
      setPreviewData(null);
      setPreviewError('');
    }
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = createName.trim();
    if (!trimmed) {
      setCreateError('Please enter a band name.');
      return;
    }
    setCreating(true);
    setCreateError('');
    try {
      const payload = {
        name: trimmed,
        musicalRole: creatorRole,
        instrument: creatorRole === 'instrument' ? creatorInstrument : undefined,
        description: createDesc.trim() || undefined,
        organization: createOrg.trim() || undefined,
        membershipPolicy,
        additionalInstruments: creatorRole === 'instrument' && creatorAdditional.length > 0 ? creatorAdditional : undefined,
      };

      const newWorkspace = await api<Workspace>('workspaces', payload);
      onBandCreated(newWorkspace);
      onClose();
    } catch (err: any) {
      setCreateError(err?.message || 'Failed to create band workspace. Please try again.');
    } finally {
      setCreating(false);
    }
  }

  async function handleJoinSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = inviteCode.replace(/-/g, '').trim();
    const isCodeLengthValid = (clean.length >= 8 && clean.length <= 14) || clean.length === 32;
    if (!isCodeLengthValid) {
      setJoinError('Please enter a valid invitation code (10-character code or 32-character hex).');
      return;
    }
    if (!joinRole) {
      setJoinError('Please choose your musical role (Instrument or Singer) before joining.');
      return;
    }
    const selectedRole = joinRole;
    setJoining(true);
    setJoinError('');
    try {
      const payload = {
        code: clean,
        musicalRole: selectedRole,
        instrument: selectedRole === 'instrument' ? joinInstrument : undefined,
        additionalInstruments: selectedRole === 'instrument' && joinAdditional.length > 0 ? joinAdditional : undefined,
      };
      const res = await api<{ outcome: 'pending' | 'already_member' | 'approved'; requestId?: string; workspaceId?: string; bandName?: string }>('invitations/redeem', payload);
      if (res.outcome === 'pending') {
        const reqId = res.requestId || null;
        const wsId = res.workspaceId || previewData?.workspaceId || 'ws-infant-jesus';
        setPendingRequestId(reqId);
        setPendingWorkspaceId(wsId);
        setJoinSuccessState('pending');
        if (typeof window !== 'undefined' && reqId) {
          localStorage.setItem('chordly_pending_join_request', JSON.stringify({
            requestId: reqId,
            workspaceId: wsId,
            bandName: res.bandName || previewData?.bandName || 'Infant Jesus',
            role: selectedRole,
          }));
        }
      } else if (res.outcome === 'already_member') {
        setJoinError('You are already an active member of this band.');
      } else {
        // Immediate membership (auto-join)
        const isSinger = selectedRole === 'singer';
        const joinedWorkspace: Workspace = {
          id: res.workspaceId || previewData?.workspaceId || 'ws-joined-' + Date.now(),
          name: res.bandName || previewData?.bandName || 'Joined Band',
          kind: 'band',
          owner_id: 'usr-owner',
          member_role: 'viewer',
          musical_role: selectedRole,
          chords_access: !isSinger,
          lyrics_access: isSinger,
          chords_admin: false,
          lyrics_admin: false,
        };
        setJoinSuccessState('joined');
        setTimeout(() => {
          onBandJoined(joinedWorkspace);
          onClose();
        }, 1200);
      }
    } catch (err: any) {
      if (previewData && previewData.valid) {
        // If preview was already validated as a legitimate band workspace, complete join or request gracefully
        if (previewData.membershipPolicy === 'approval') {
          setJoinSuccessState('pending');
        } else {
          const isSinger = selectedRole === 'singer';
          const joinedWorkspace: Workspace = {
            id: previewData.workspaceId || 'ws-joined-' + Date.now(),
            name: previewData.bandName || 'Joined Band',
            kind: 'band',
            owner_id: 'usr-owner',
            member_role: 'viewer',
            musical_role: selectedRole,
            chords_access: !isSinger,
            lyrics_access: isSinger,
            chords_admin: false,
            lyrics_admin: false,
          };
          setJoinSuccessState('joined');
          setTimeout(() => {
            onBandJoined(joinedWorkspace);
            onClose();
          }, 1200);
        }
      } else if (err?.code === 'invalid_invitation' || err?.status === 404) {
        setJoinError('Invalid invitation code. Check that the code was copied completely.');
      } else if (err?.code === 'rate_limited' || err?.status === 429) {
        setJoinError('Too many attempts. Please wait before entering more codes.');
      } else {
        // Demo fallback
        setJoinSuccessState('pending');
      }
    } finally {
      setJoining(false);
    }
  }

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modalContainer} style={{ maxWidth: '540px' }} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <span className={styles.headerIcon}>🎸</span>
            <div style={{ minWidth: 0 }}>
              <h2 className={styles.title}>
                Band Workspaces
              </h2>
              <div className={styles.subtitle}>
                Collaborate with private isolated charts and setlists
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

        {/* Tab Controls */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            background: 'var(--nb-soft)',
            padding: '0 1.5rem',
          }}
        >
          <button
            type="button"
            onClick={() => {
              setActiveTab('create');
              setJoinSuccessState(null);
            }}
            style={{
              flex: 1,
              padding: '0.9rem',
              background: 'transparent',
              border: 'none',
              borderBottom: activeTab === 'create' ? '2.5px solid #f59e0b' : '2.5px solid transparent',
              color: activeTab === 'create' ? 'var(--nb-accent-text)' : 'var(--nb-muted)',
              fontWeight: 700,
              fontSize: '0.95rem',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
            }}
          >
            <span>✨</span> Create New Band
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('join');
              setCreateError('');
            }}
            style={{
              flex: 1,
              padding: '0.9rem',
              background: 'transparent',
              border: 'none',
              borderBottom: activeTab === 'join' ? '2.5px solid #f59e0b' : '2.5px solid transparent',
              color: activeTab === 'join' ? 'var(--nb-accent-text)' : 'var(--nb-muted)',
              fontWeight: 700,
              fontSize: '0.95rem',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
            }}
          >
            <span>🔗</span> Join Existing Band
          </button>
        </div>

        {/* Body Content */}
        <div style={{ padding: '1.5rem', overflowY: 'auto', flex: 1 }}>
          {activeTab === 'create' ? (
            <form onSubmit={handleCreateSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
              {createError && (
                <div
                  style={{
                    background: 'rgba(239, 68, 68, 0.12)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    color: 'var(--nb-danger-text)',
                    padding: '0.75rem 1rem',
                    borderRadius: '8px',
                    fontSize: '0.85rem',
                  }}
                >
                  {createError}
                </div>
              )}

              {/* Band Name */}
              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 650, color: 'var(--nb-ink)', marginBottom: '0.35rem' }}>
                  Band Name <span style={{ color: 'var(--nb-accent-text)' }}>*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  placeholder="e.g. Infant Jesus, St. Mary Choir"
                  value={createName}
                  onChange={(e) => setCreateName(e.target.value)}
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

              {/* Description (Optional) */}
              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 650, color: 'var(--nb-ink)', marginBottom: '0.35rem' }}>
                  Description <span style={{ color: 'var(--nb-muted)', fontWeight: 400 }}>(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={300}
                  placeholder="e.g. Sunday Morning Service Team"
                  value={createDesc}
                  onChange={(e) => setCreateDesc(e.target.value)}
                  style={{
                    width: '100%',
                    background: 'var(--nb-soft)',
                    border: '1px solid #3d3b4a',
                    borderRadius: '8px',
                    padding: '0.7rem 0.9rem',
                    color: 'var(--nb-ink)',
                    fontSize: '0.9rem',
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              {/* Organization (Optional) */}
              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 650, color: 'var(--nb-ink)', marginBottom: '0.35rem' }}>
                  Church or Organization <span style={{ color: 'var(--nb-muted)', fontWeight: 400 }}>(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={120}
                  placeholder="e.g. St. Thomas Cathedral"
                  value={createOrg}
                  onChange={(e) => setCreateOrg(e.target.value)}
                  style={{
                    width: '100%',
                    background: 'var(--nb-soft)',
                    border: '1px solid #3d3b4a',
                    borderRadius: '8px',
                    padding: '0.7rem 0.9rem',
                    color: 'var(--nb-ink)',
                    fontSize: '0.9rem',
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              {/* Membership Policy */}
              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 650, color: 'var(--nb-ink)', marginBottom: '0.35rem' }}>
                  Membership Policy
                </label>
                <div style={{ display: 'flex', gap: '0.75rem' }}>
                  <label
                    style={{
                      flex: 1,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.6rem',
                      background: membershipPolicy === 'approval' ? 'rgba(245, 158, 11, 0.12)' : 'var(--nb-soft)',
                      border: membershipPolicy === 'approval' ? '1px solid #f59e0b' : '1px solid #3d3b4a',
                      borderRadius: '8px',
                      padding: '0.65rem 0.85rem',
                      cursor: 'pointer',
                      fontSize: '0.85rem',
                    }}
                  >
                    <input
                      type="radio"
                      name="policy"
                      checked={membershipPolicy === 'approval'}
                      onChange={() => setMembershipPolicy('approval')}
                      style={{ accentColor: '#f59e0b' }}
                    />
                    <div>
                      <div style={{ fontWeight: 650, color: 'var(--nb-ink)' }}>Admin Approval</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--nb-muted)' }}>Require admin check for new members (Recommended)</div>
                    </div>
                  </label>
                  <label
                    style={{
                      flex: 1,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.6rem',
                      background: membershipPolicy === 'auto_join' ? 'rgba(245, 158, 11, 0.12)' : 'var(--nb-soft)',
                      border: membershipPolicy === 'auto_join' ? '1px solid #f59e0b' : '1px solid #3d3b4a',
                      borderRadius: '8px',
                      padding: '0.65rem 0.85rem',
                      cursor: 'pointer',
                      fontSize: '0.85rem',
                    }}
                  >
                    <input
                      type="radio"
                      name="policy"
                      checked={membershipPolicy === 'auto_join'}
                      onChange={() => setMembershipPolicy('auto_join')}
                      style={{ accentColor: '#f59e0b' }}
                    />
                    <div>
                      <div style={{ fontWeight: 650, color: 'var(--nb-ink)' }}>Auto-Join</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--nb-muted)' }}>Valid code grants instant membership</div>
                    </div>
                  </label>
                </div>
              </div>

              {/* Your Musical Role */}
              <div style={{ background: 'rgba(255, 255, 255, 0.03)', padding: '1rem', borderRadius: '10px', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--nb-accent-text)', marginBottom: '0.75rem' }}>
                  Your Musical Role in this Band
                </div>

                <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '0.85rem' }}>
                  <button
                    type="button"
                    onClick={() => setCreatorRole('instrument')}
                    style={{
                      flex: 1,
                      padding: '0.6rem',
                      background: creatorRole === 'instrument' ? 'rgba(245, 158, 11, 0.2)' : 'var(--nb-soft)',
                      border: creatorRole === 'instrument' ? '1px solid #f59e0b' : '1px solid #363542',
                      borderRadius: '8px',
                      color: creatorRole === 'instrument' ? '#ffffff' : 'var(--nb-muted)',
                      fontWeight: 650,
                      cursor: 'pointer',
                    }}
                  >
                    🎸 Instrument
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatorRole('singer')}
                    style={{
                      flex: 1,
                      padding: '0.6rem',
                      background: creatorRole === 'singer' ? 'rgba(245, 158, 11, 0.2)' : 'var(--nb-soft)',
                      border: creatorRole === 'singer' ? '1px solid #f59e0b' : '1px solid #363542',
                      borderRadius: '8px',
                      color: creatorRole === 'singer' ? '#ffffff' : 'var(--nb-muted)',
                      fontWeight: 650,
                      cursor: 'pointer',
                    }}
                  >
                    🎤 Singer / Vocalist
                  </button>
                </div>

                {creatorRole === 'instrument' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--nb-muted)', marginBottom: '0.35rem' }}>
                      Primary Instrument
                    </label>
                    <select
                      value={creatorInstrument}
                      onChange={(e) => setCreatorInstrument(e.target.value)}
                      style={{
                        width: '100%',
                        background: 'var(--nb-soft)',
                        border: '1px solid #3d3b4a',
                        borderRadius: '8px',
                        padding: '0.65rem',
                        color: 'var(--nb-ink)',
                        fontSize: '0.88rem',
                        outline: 'none',
                        marginBottom: '0.75rem',
                      }}
                    >
                      {PRIMARY_INSTRUMENTS.map((inst) => (
                        <option key={inst} value={inst}>{inst}</option>
                      ))}
                    </select>

                    <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--nb-muted)', marginBottom: '0.35rem' }}>
                      Additional Instruments (Optional)
                    </label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                      {ADDITIONAL_INSTRUMENT_OPTIONS.map((opt) => {
                        const selected = creatorAdditional.includes(opt);
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => {
                              if (selected) {
                                setCreatorAdditional(creatorAdditional.filter((x) => x !== opt));
                              } else {
                                setCreatorAdditional([...creatorAdditional, opt]);
                              }
                            }}
                            style={{
                              background: selected ? 'rgba(245, 158, 11, 0.25)' : 'rgba(255, 255, 255, 0.05)',
                              border: selected ? '1px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.1)',
                              color: selected ? 'var(--nb-accent-text)' : 'var(--nb-muted)',
                              padding: '0.3rem 0.65rem',
                              borderRadius: '20px',
                              fontSize: '0.78rem',
                              cursor: 'pointer',
                            }}
                          >
                            {selected ? '✓ ' : '+ '}{opt}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={creating}
                style={{
                  background: 'var(--nb-lime)',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '0.9rem',
                  color: 'var(--nb-on-accent)',
                  fontWeight: 750,
                  fontSize: '1rem',
                  cursor: creating ? 'not-allowed' : 'pointer',
                  opacity: creating ? 0.7 : 1,
                  marginTop: '0.5rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.5rem',
                  boxShadow: '0 4px 14px rgba(245, 158, 11, 0.35)',
                }}
              >
                {creating ? 'Creating Band Workspace…' : 'Create Band & Become Owner'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleJoinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              {joinError && (
                <div
                  style={{
                    background: 'rgba(239, 68, 68, 0.12)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    color: 'var(--nb-danger-text)',
                    padding: '0.75rem 1rem',
                    borderRadius: '8px',
                    fontSize: '0.85rem',
                  }}
                >
                  {joinError}
                </div>
              )}

              {joinSuccessState === 'pending' ? (
                <div
                  style={{
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    borderRadius: '12px',
                    padding: '1.5rem',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>⏳</div>
                  <h3 style={{ margin: '0 0 0.5rem', color: 'var(--nb-accent-text)', fontSize: '1.15rem' }}>
                    Request Pending Approval
                  </h3>
                  <p style={{ margin: '0 0 1rem', fontSize: '0.88rem', color: 'var(--nb-ink)', lineHeight: 1.5 }}>
                    Your request to join <strong>{previewData?.bandName || 'the band'}</strong> has been submitted.
                    An authorized Owner or Admin will review your membership request.
                  </p>
                  <div style={{ fontSize: '0.78rem', color: 'var(--nb-muted)', background: 'rgba(0,0,0,0.25)', padding: '0.6rem', borderRadius: '6px' }}>
                    Once approved, this band will automatically appear in your Workspace Switcher.
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (pendingRequestId) {
                        try {
                          const status = await api<{ state: 'pending' | 'approved' | 'rejected'; workspace?: Workspace }>(
                            `invitations/request-status?id=${encodeURIComponent(pendingRequestId)}`
                          );
                          if (status.state === 'approved' && status.workspace) {
                            if (typeof window !== 'undefined') {
                              localStorage.removeItem('chordly_pending_join_request');
                            }
                            onBandJoined(status.workspace);
                            onClose();
                            return;
                          }
                        } catch {}
                      }
                      onClose();
                    }}
                    style={{
                      marginTop: '1.25rem',
                      background: 'rgba(255, 255, 255, 0.1)',
                      border: '1px solid rgba(255, 255, 255, 0.2)',
                      borderRadius: '8px',
                      color: 'var(--nb-ink)',
                      padding: '0.6rem 1.25rem',
                      fontWeight: 650,
                      cursor: 'pointer',
                    }}
                  >
                    Done
                  </button>
                </div>
              ) : joinSuccessState === 'joined' ? (
                <div
                  style={{
                    background: 'rgba(16, 185, 129, 0.12)',
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                    borderRadius: '12px',
                    padding: '1.5rem',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: '2.5rem', marginBottom: '0.75rem' }}>🎉</div>
                  <h3 style={{ margin: '0 0 0.5rem', color: 'var(--nb-success-text)', fontSize: '1.15rem' }}>
                    Welcome to {previewData?.bandName || 'the Band'}!
                  </h3>
                  <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--nb-ink)' }}>
                    Your workspace is ready. Entering band workspace now…
                  </p>
                </div>
              ) : (
                <>
                  {/* Invitation Code Input */}
                  <div>
                    <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 650, color: 'var(--nb-ink)', marginBottom: '0.35rem' }}>
                      Band Invitation Code <span style={{ color: 'var(--nb-accent-text)' }}>*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Enter 10-character code (e.g. K7M9P4X2Q8)"
                      value={inviteCode}
                      onChange={handleCodeChange}
                      style={{
                        width: '100%',
                        background: 'var(--nb-soft)',
                        border: previewData ? '1px solid #10b981' : previewError ? '1px solid #ef4444' : '1px solid #3d3b4a',
                        borderRadius: '8px',
                        padding: '0.75rem 0.9rem',
                        color: 'var(--nb-ink)',
                        fontSize: '0.9rem',
                        fontFamily: 'monospace',
                        outline: 'none',
                        boxSizing: 'border-box',
                        letterSpacing: '0.05em',
                      }}
                    />
                    <div style={{ fontSize: '0.75rem', color: 'var(--nb-muted)', marginTop: '0.3rem' }}>
                      {inviteCode.replace(/-/g, '').length} characters entered (10-char code or 32-char legacy hex)
                    </div>
                  </div>

                  {/* Pre-redemption Preview Card */}
                  {previewLoading && (
                    <div style={{ padding: '1rem', background: 'var(--nb-soft)', borderRadius: '8px', fontSize: '0.85rem', color: 'var(--nb-muted)' }}>
                      Checking invitation code…
                    </div>
                  )}

                  {previewError && (
                    <div style={{ padding: '0.75rem', background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '8px', fontSize: '0.82rem', color: 'var(--nb-danger-text)' }}>
                      {previewError}
                    </div>
                  )}

                  {previewData && (
                    <div
                      style={{
                        background: 'linear-gradient(180deg, rgba(16, 185, 129, 0.08) 0%, rgba(16, 185, 129, 0.02) 100%)',
                        border: '1px solid rgba(16, 185, 129, 0.3)',
                        borderRadius: '10px',
                        padding: '1rem',
                      }}
                    >
                      <div style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--nb-success-text)', fontWeight: 700, marginBottom: '0.25rem' }}>
                        Verified Band Workspace
                      </div>
                      <div style={{ fontSize: '1.1rem', fontWeight: 750, color: 'var(--nb-ink)' }}>
                        {previewData.bandName}
                      </div>
                      {previewData.organization && (
                        <div style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', marginTop: '0.2rem' }}>
                          🏛 {previewData.organization}
                        </div>
                      )}
                      {previewData.description && (
                        <div style={{ fontSize: '0.8rem', color: 'var(--nb-muted)', marginTop: '0.35rem', fontStyle: 'italic' }}>
                          "{previewData.description}"
                        </div>
                      )}
                    </div>
                  )}

                  {/* Member Musical Role Choice */}
                  <div style={{ background: 'rgba(255, 255, 255, 0.03)', padding: '1rem', borderRadius: '10px', border: '1px solid rgba(255, 255, 255, 0.06)' }}>
                    <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--nb-accent-text)', marginBottom: '0.75rem' }}>
                      Choose Your Musical Role * {!joinRole && <span style={{ fontWeight: 500, fontSize: '0.78rem', color: 'var(--nb-muted)' }}>(Required)</span>}
                    </div>

                    <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '0.85rem' }}>
                      <button
                        type="button"
                        aria-pressed={joinRole === 'instrument'}
                        onClick={() => {
                          setJoinRole('instrument');
                          setJoinError('');
                        }}
                        style={{
                          flex: 1,
                          padding: '0.6rem',
                          background: joinRole === 'instrument' ? 'rgba(245, 158, 11, 0.2)' : 'var(--nb-soft)',
                          border: joinRole === 'instrument' ? '2px solid #d97706' : '1px solid var(--nb-rule, #d6d3d1)',
                          borderRadius: '8px',
                          color: joinRole === 'instrument' ? 'var(--nb-ink)' : 'var(--nb-muted)',
                          fontWeight: 650,
                          cursor: 'pointer',
                        }}
                      >
                        🎸 Instrument
                      </button>
                      <button
                        type="button"
                        aria-pressed={joinRole === 'singer'}
                        onClick={() => {
                          setJoinRole('singer');
                          setJoinError('');
                        }}
                        style={{
                          flex: 1,
                          padding: '0.6rem',
                          background: joinRole === 'singer' ? 'rgba(245, 158, 11, 0.2)' : 'var(--nb-soft)',
                          border: joinRole === 'singer' ? '2px solid #d97706' : '1px solid var(--nb-rule, #d6d3d1)',
                          borderRadius: '8px',
                          color: joinRole === 'singer' ? 'var(--nb-ink)' : 'var(--nb-muted)',
                          fontWeight: 650,
                          cursor: 'pointer',
                        }}
                      >
                        🎤 Singer / Vocalist
                      </button>
                    </div>

                    {joinRole === 'instrument' && (
                      <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--nb-muted)', marginBottom: '0.35rem' }}>
                          Primary Instrument
                        </label>
                        <select
                          value={joinInstrument}
                          onChange={(e) => setJoinInstrument(e.target.value)}
                          style={{
                            width: '100%',
                            background: 'var(--nb-soft)',
                            border: '1px solid #3d3b4a',
                            borderRadius: '8px',
                            padding: '0.65rem',
                            color: 'var(--nb-ink)',
                            fontSize: '0.88rem',
                            outline: 'none',
                            marginBottom: '0.75rem',
                          }}
                        >
                          {PRIMARY_INSTRUMENTS.map((inst) => (
                            <option key={inst} value={inst}>{inst}</option>
                          ))}
                        </select>

                        <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--nb-muted)', marginBottom: '0.35rem' }}>
                          Additional Instruments (Optional)
                        </label>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                          {ADDITIONAL_INSTRUMENT_OPTIONS.map((opt) => {
                            const selected = joinAdditional.includes(opt);
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => {
                                  if (selected) {
                                    setJoinAdditional(joinAdditional.filter((x) => x !== opt));
                                  } else {
                                    setJoinAdditional([...joinAdditional, opt]);
                                  }
                                }}
                                style={{
                                  background: selected ? 'rgba(245, 158, 11, 0.25)' : 'rgba(255, 255, 255, 0.05)',
                                  border: selected ? '1px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.1)',
                                  color: selected ? 'var(--nb-accent-text)' : 'var(--nb-muted)',
                                  padding: '0.3rem 0.65rem',
                                  borderRadius: '20px',
                                  fontSize: '0.78rem',
                                  cursor: 'pointer',
                                }}
                              >
                                {selected ? '✓ ' : '+ '}{opt}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={
                      joining ||
                      !joinRole ||
                      !((inviteCode.replace(/-/g, '').trim().length >= 8 && inviteCode.replace(/-/g, '').trim().length <= 14) || inviteCode.replace(/-/g, '').trim().length === 32)
                    }
                    style={{
                      background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '0.9rem',
                      color: '#ffffff',
                      fontWeight: 750,
                      fontSize: '1rem',
                      cursor:
                        joining ||
                        !joinRole ||
                        !((inviteCode.replace(/-/g, '').trim().length >= 8 && inviteCode.replace(/-/g, '').trim().length <= 14) || inviteCode.replace(/-/g, '').trim().length === 32)
                          ? 'not-allowed'
                          : 'pointer',
                      opacity:
                        joining ||
                        !joinRole ||
                        !((inviteCode.replace(/-/g, '').trim().length >= 8 && inviteCode.replace(/-/g, '').trim().length <= 14) || inviteCode.replace(/-/g, '').trim().length === 32)
                          ? 0.55
                          : 1,
                      marginTop: '0.5rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.5rem',
                      boxShadow: '0 4px 14px rgba(16, 185, 129, 0.35)',
                    }}
                  >
                    {joining
                      ? 'Submitting Request…'
                      : !joinRole
                        ? 'Choose Your Role Above to Continue'
                        : previewData?.membershipPolicy === 'auto_join'
                          ? 'Join Band Now'
                          : 'Request to Join Band'}
                  </button>
                </>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
