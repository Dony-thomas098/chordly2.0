import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';

const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_PUBLISHABLE_KEY;
const secret = process.env.TEST_SUPABASE_SERVICE_KEY;
const app = process.env.TEST_APP_ORIGIN;
const enabled = Boolean(url && key && secret && app);
if (process.env.REQUIRE_INTEGRATION === '1' && !enabled) {
  throw new Error('Configure all four TEST_* variables before running integration tests.');
}
const test = enabled ? it : it.skip;

async function command(client: SupabaseClient, action: string, workspace: string | null, input = {}) {
  return client.rpc('workspace_command', { action, workspace, input });
}

test('isolates two bands and enforces invitation, membership and chart permission workflows', async () => {
  if (!url || !key || !secret || !app) throw new Error('Missing integration environment');
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const service = createClient(url, secret, options);
  const alice = createClient(url, key, options);
  const bob = createClient(url, key, options);
  const users: string[] = [];
  const bands: string[] = [];

  try {
    expect((await fetch(new URL('/api/me', app))).status).toBe(401);

    for (const client of [alice, bob]) {
      const email = `${randomUUID()}@example.com`;
      const password = randomUUID();
      const registration = await service.auth.admin.createUser({ email, password, email_confirm: true });
      expect(registration.error).toBeNull();
      const id = registration.data.user!.id;
      users.push(id);
      expect((await client.auth.signInWithPassword({ email, password })).error).toBeNull();
      const profile = await client.from('profiles').select('id').single();
      expect(profile.data?.id).toBe(id);
      const personal = await client.from('workspaces').select().eq('kind', 'personal').single();
      expect(personal.data?.owner_id).toBe(id);
      const duplicate = await service.from('workspaces').insert({ kind: 'personal', name: 'Duplicate', owner_id: id });
      expect(duplicate.error?.code).toBe('23505');
      const band = await command(client, 'create', null, { name: 'Integration Band' });
      expect(band.error).toBeNull();
      bands.push(band.data.id);
    }

    const [aliceId, bobId] = users;
    const [firstBand, secondBand] = bands;
    const chartInput = { title: 'Song', content: { schemaVersion: 1, sections: [] } };
    const chart = await command(alice, 'create-chart', firstBand, chartInput);
    expect(chart.error).toBeNull();
    expect((await bob.from('charts').select().eq('id', chart.data.id)).data).toEqual([]);
    expect((await command(bob, 'create-chart', firstBand, chartInput)).error?.code).toBe('PT404');
    expect((await alice.from('workspaces').select().eq('id', secondBand)).data).toEqual([]);
    expect((await bob.storage.from('workspace-assets').upload(
      `${firstBand}/${randomUUID()}.txt`, new Blob(['asset']),
    )).error).toBeTruthy();

    const invite = async () => {
      const created = await command(alice, 'invite', firstBand);
      expect(created.error).toBeNull();
      expect(created.data.code_hash).toBeUndefined();
      return created.data;
    };
    const redeem = (code: string) => bob.rpc('redeem_band_invitation', { code });
    const expired = await invite();
    expect((await service.from('band_invitations').update({ expires_at: '2000-01-01T00:00:00Z' })
      .eq('id', expired.id)).error).toBeNull();
    expect((await redeem(expired.code)).data.outcome).toBe('invalid');
    const revoked = await invite();
    expect((await command(alice, 'revoke', firstBand, { id: revoked.id })).error).toBeNull();
    expect((await redeem(revoked.code)).data.outcome).toBe('invalid');

    const active = await invite();
    const [one, two] = await Promise.all([redeem(active.code), redeem(active.code)]);
    expect(one.data.outcome).toBe('pending');
    expect(two.data.requestId).toBe(one.data.requestId);
    expect((await alice.from('band_invitations').select('uses').eq('id', active.id).single()).data?.uses).toBe(1);
    expect((await bob.from('workspaces').select().eq('id', firstBand)).data).toEqual([]);
    expect((await command(alice, 'reject', firstBand, { id: one.data.requestId })).data.state).toBe('rejected');
    const next = (await redeem(active.code)).data.requestId;
    expect(next).not.toBe(one.data.requestId);
    expect((await command(alice, 'approve', firstBand, { id: next })).data.state).toBe('approved');
    expect((await redeem(active.code)).data.outcome).toBe('already_member');
    expect((await command(bob, 'create-chart', firstBand, chartInput)).error).toBeNull();
    expect((await bob.from('charts').insert({ workspace_id: firstBand, title: 'Direct write' })).error).toBeTruthy();

    const setRole = (role: string, musicalRole: string) =>
      command(alice, 'member-role', firstBand, { id: bobId, role, musicalRole });
    expect((await setRole('editor', 'singer')).error).toBeNull();
    expect((await command(bob, 'create-chart', firstBand, chartInput)).error).toBeNull();
    const lyrics = (client: typeof alice, action: string, input: object = {}) =>
      client.rpc('lyrics_command', { workspace: firstBand, action, input });
    const lyric = await lyrics(bob, 'create-sheet', { title: 'Lyrics', lyrics: 'Verse', folderId: null });
    expect(lyric.error).toBeNull();
    const lyricId = lyric.data.id;
    expect((await lyrics(bob, 'trash-sheet', { id: lyricId, revision: 1 })).error).toBeNull();
    expect((await bob.from('lyric_sheets').select('id').eq('id', lyricId)).data).toEqual([]);
    expect((await lyrics(bob, 'trash-list')).data).toEqual([expect.objectContaining({ id: lyricId, revision: 2 })]);
    expect((await lyrics(bob, 'purge-sheet', { id: lyricId, revision: 2 })).error?.code).toBe('PT403');
    expect((await lyrics(bob, 'restore-sheet', { id: lyricId, revision: 2 })).error).toBeNull();
    expect((await lyrics(bob, 'trash-sheet', { id: lyricId, revision: 3 })).error).toBeNull();
    expect((await lyrics(alice, 'purge-sheet', { id: lyricId, revision: 4 })).error).toBeNull();
    expect((await lyrics(bob, 'trash-list')).data).toEqual([]);
    expect((await setRole('editor', 'instrument')).error).toBeNull();
    expect((await command(bob, 'create-chart', firstBand, chartInput)).error).toBeNull();
    const edit = { ...chartInput, id: chart.data.id, revision: 1 };
    const edits = await Promise.all([
      command(alice, 'update-chart', firstBand, { ...edit, title: 'Alice edit' }),
      command(bob, 'update-chart', firstBand, { ...edit, title: 'Bob edit' }),
    ]);
    expect(edits.filter(({ error }) => !error)).toHaveLength(1);
    expect(edits.filter(({ error }) => error?.code === 'PT409')).toHaveLength(1);
    expect((await command(bob, 'invite', firstBand)).error?.code).toBe('PT403');
    const nextChart = await command(alice, 'create-chart', firstBand, { ...chartInput, title: 'Next song' });
    expect(nextChart.error).toBeNull();
    const playingId = chart.data.id;
    const nextId = nextChart.data.id;
    const saveSetlist = (songs: string[], target: string | null, revision: number | null) =>
      alice.rpc('save_setlist', {
        workspace: firstBand, title: 'Band rehearsal', songs, target, expected_revision: revision,
      });
    const savedSetlist = await saveSetlist([playingId, nextId], null, null);
    expect(savedSetlist.error).toBeNull();
    const setlistId = savedSetlist.data.id;
    const live = (client: typeof alice, action: string, input: object = {}) =>
      client.rpc('band_live', { workspace: firstBand, action, input });
    expect((await live(alice, 'start', { setlistId })).error).toBeNull();
    expect((await saveSetlist([nextId, playingId], setlistId, 1)).error).toBeNull();
    expect((await live(bob, 'read')).data.session).toMatchObject({
      setlistId, index: 2, count: 2, chart: { id: playingId },
    });
    expect((await saveSetlist([nextId], setlistId, 2)).error).toBeNull();
    const finishing = (await live(bob, 'read')).data.session;
    expect(finishing).toMatchObject({ index: 1, count: 2, chart: { id: playingId } });
    expect((await live(alice, 'move', { sessionId: finishing.id, revision: finishing.revision, index: 2 })).error).toBeNull();
    expect((await live(bob, 'read')).data.session).toMatchObject({ index: 1, count: 1, chart: { id: nextId } });
    const trash = (client: typeof alice, action: string, target?: string) =>
      client.rpc('chart_trash', { workspace: firstBand, action, target });
    expect((await trash(bob, 'usage', nextId)).data).toContain('Band rehearsal');
    expect((await trash(bob, 'trash', nextId)).error).toBeNull();
    expect((await bob.from('charts').select('id').eq('id', nextId)).data).toEqual([]);
    expect((await bob.from('setlist_items').select('chart_id').eq('setlist_id', setlistId)).data)
      .toEqual([{ chart_id: nextId }]);
    expect((await live(bob, 'read')).data.session.chart.id).toBe(nextId);
    expect((await trash(bob, 'purge', nextId)).error?.code).toBe('PT403');
    expect((await trash(alice, 'purge', nextId)).error?.code).toBe('PT409');
    expect((await live(alice, 'end', { sessionId: finishing.id })).error).toBeNull();
    expect((await trash(bob, 'restore', nextId)).error).toBeNull();
    expect((await bob.from('charts').select('id').eq('id', nextId)).data).toEqual([{ id: nextId }]);
    expect((await trash(bob, 'trash', nextId)).error).toBeNull();
    expect((await trash(alice, 'purge', nextId)).error).toBeNull();
    expect((await bob.from('setlist_items').select('chart_id').eq('setlist_id', setlistId)).data).toEqual([]);
    expect((await setRole('admin', 'instrument')).error).toBeNull();
    expect((await command(bob, 'invite', firstBand)).error).toBeNull();
    expect((await command(bob, 'remove', firstBand, { id: aliceId })).error?.code).toBe('PT403');
    expect((await command(alice, 'transfer', firstBand, { id: bobId })).data.owner_id).toBe(bobId);
    expect((await command(bob, 'leave', firstBand)).error?.code).toBe('PT409');
    expect((await command(bob, 'remove', firstBand, { id: aliceId })).error).toBeNull();
    expect((await alice.from('charts').select().eq('workspace_id', firstBand)).data).toEqual([]);
    expect((await command(alice, 'create-chart', firstBand, chartInput)).error?.code).toBe('PT404');
    for (let attempt = 0; attempt < 10; attempt++) await redeem('0'.repeat(32));
    expect((await redeem('0'.repeat(32))).data.outcome).toBe('rate_limited');
  } finally {
    if (bands.length) await service.from('workspaces').delete().in('id', bands);
    if (users.length) await service.from('workspaces').delete().eq('kind', 'personal').in('owner_id', users);
    for (const id of users) await service.auth.admin.deleteUser(id);
  }
}, 60_000);

test('applies owner-assigned setlist roles to Live Sync', async () => {
  if (!url || !key || !secret) throw new Error('Missing integration environment');
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const service = createClient(url, secret, options);
  const alice = createClient(url, key, options);
  const bob = createClient(url, key, options);
  const users: string[] = [];
  let bandId: string | undefined;

  try {
    for (const client of [alice, bob]) {
      const email = `${randomUUID()}@example.com`;
      const password = randomUUID();
      const registration = await service.auth.admin.createUser({ email, password, email_confirm: true });
      expect(registration.error).toBeNull();
      users.push(registration.data.user!.id);
      expect((await client.auth.signInWithPassword({ email, password })).error).toBeNull();
    }
    const bobId = users[1];
    const band = await command(alice, 'create', null, { name: 'Live Sync permissions' });
    expect(band.error).toBeNull();
    const firstBand: string = band.data.id;
    bandId = firstBand;
    expect((await service.from('workspace_members').insert({
      workspace_id: firstBand, user_id: bobId, role: 'viewer',
      chords_access: true, lyrics_access: true, musical_role: 'singer',
    })).error).toBeNull();
    const chart = await command(alice, 'create-chart', firstBand, {
      title: 'Live Song', content: { schemaVersion: 1, sections: [] },
    });
    expect(chart.error).toBeNull();
    const playingId = chart.data.id;
    const setlist = await alice.rpc('save_setlist', {
      workspace: firstBand, title: 'Live Setlist', songs: [playingId], target: null, expected_revision: null,
    });
    expect(setlist.error).toBeNull();
    const setlistId = setlist.data.id;
    const live = (client: typeof alice, action: string, input: object = {}) =>
      client.rpc('band_live', { workspace: firstBand, action, input });
    expect((await live(bob, 'start', { setlistId })).error?.code).toBe('PT403');
    const ownerSession = await live(alice, 'start', { setlistId });
    expect(ownerSession.error).toBeNull();
    const { id: sessionId, revision: liveRevision } = ownerSession.data.session;
    expect((await live(bob, 'read')).data.session).toMatchObject({ id: sessionId, host: false });
    expect((await live(bob, 'move', { sessionId, revision: liveRevision, index: 2 })).error?.code).toBe('PT403');
    expect((await live(alice, 'assign-backup', { sessionId, revision: liveRevision, userId: bobId })).error?.code).toBe('PT400');
    expect((await service.from('workspace_members').update({ chords_access: false })
      .eq('workspace_id', firstBand).eq('user_id', bobId)).error).toBeNull();
    expect((await live(bob, 'read')).error?.code).toBe('PT403');
    const lyricSnapshot = await live(bob, 'lyrics-read');
    expect(lyricSnapshot.error).toBeNull();
    expect(lyricSnapshot.data.session.chart).toMatchObject({ id: playingId, content: { sections: [] } });
    expect(lyricSnapshot.data.session.chart.workspace_id).toBeUndefined();
    expect((await live(alice, 'end', { sessionId })).error).toBeNull();

    for (const role of ['editor', 'admin']) {
      expect((await service.from('workspace_members').update({ role, chords_access: true, musical_role: 'instrument' })
        .eq('workspace_id', firstBand).eq('user_id', bobId)).error).toBeNull();
      const hosted = await live(bob, 'start', { setlistId });
      expect(hosted.error).toBeNull();
      expect((await live(bob, 'end', { sessionId: hosted.data.session.id })).error).toBeNull();
    }
  } finally {
    if (bandId) await service.from('workspaces').delete().eq('id', bandId);
    if (users.length) await service.from('workspaces').delete().eq('kind', 'personal').in('owner_id', users);
    for (const id of users) await service.auth.admin.deleteUser(id);
  }
}, 60_000);
