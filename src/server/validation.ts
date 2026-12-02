import { z } from 'zod';

export const uuid = z.uuid();
const name = z.string().trim().min(1).max(120);
const musical = {
  musicalRole: z.enum(['instrument', 'singer']),
  instrument: z.string().trim().min(1).max(80).optional(),
};
const consistent = (value: { musicalRole?: string; instrument?: string }) =>
  !value.instrument || value.musicalRole !== 'singer';
const chart = {
  title: z.string().trim().min(1).max(200),
  folderId: uuid.nullable().optional(),
  content: z.object({
    schemaVersion: z.literal(1),
    sections: z.array(z.record(z.string(), z.unknown())),
  }).passthrough(),
};

export const memberAreaPermissionsSchema = z.strictObject({
  chords_access: z.boolean(),
  lyrics_access: z.boolean(),
  chords_admin: z.boolean().optional(),
  lyrics_admin: z.boolean().optional(),
}).refine(
  (data) => (!data.chords_admin || data.chords_access) && (!data.lyrics_admin || data.lyrics_access),
  { message: 'Admin status requires access to be granted for that area' }
);

export const workspaceInputs = {
  create: z.object({
    name,
    ...musical,
    musicalRole: musical.musicalRole.optional(),
    description: z.string().trim().max(300).optional(),
    organization: z.string().trim().max(120).optional(),
    membershipPolicy: z.enum(['approval', 'auto_join']).optional(),
    avatar: z.string().trim().max(500).optional(),
    additionalInstruments: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  }).strict().refine(consistent),
  rename: z.strictObject({ name }),
  invite: z.strictObject({
    maxUses: z.number().int().min(1).max(100).optional(),
    expiresInDays: z.number().int().min(1).max(90).optional(),
    autoJoin: z.boolean().optional(),
  }),
  'member-role': z.strictObject({
    role: z.enum(['admin', 'editor', 'viewer']).optional(),
    ...musical,
    chords_access: z.boolean().optional(),
    lyrics_access: z.boolean().optional(),
    chords_admin: z.boolean().optional(),
    lyrics_admin: z.boolean().optional(),
    additionalInstruments: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  }).refine(consistent),
  'member-area-permissions': memberAreaPermissionsSchema,
  'create-folder': z.strictObject({ name, parentId: uuid.nullable().optional() }),
  'create-chart': z.strictObject(chart),
  'update-chart': z.strictObject({ ...chart, revision: z.number().int().positive() }),
};
export const inviteCode = z
  .string()
  .trim()
  .transform((val) => val.replace(/-/g, ''))
  .refine((val) => /^[A-Za-z0-9]{8,14}$/.test(val) || /^[a-fA-F0-9]{32}$/.test(val), {
    message: 'Invalid invitation code format',
  });
export const inviteRedeem = z.strictObject({
  code: inviteCode,
  musicalRole: z.enum(['singer', 'instrument']).optional(),
  instrument: z.string().trim().min(1).max(80).optional(),
  additionalInstruments: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
}).refine(consistent);
export const credentials = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(1).max(72),
});
export const newPassword = z.string().min(12).max(72).refine(
  (password) => new TextEncoder().encode(password).length <= 72,
);

// ─── Route Param, Query & Body Schemas (Step 7) ──────────────────────────────

export const entityId = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/);

export const authActionParam = z.enum([
  'register',
  'resend-confirmation',
  'login',
  'refresh',
  'google',
  'email-link',
  'logout',
  'reset',
  'confirm',
  'password',
]);

export const requestStatusQuery = z.strictObject({
  id: entityId,
});

export const chartsSearchQuery = z.strictObject({
  q: z.string().trim().min(1).max(200),
});

export const chartsListQuery = z.strictObject({
  mode: z.enum(['chords', 'lyrics']).optional(),
});

export const serverWorkspaceCreate = z
  .strictObject({
    id: entityId.optional(),
    name: z.string().trim().min(1).max(120),
    musicalRole: z.enum(['instrument', 'singer']).optional(),
    instrument: z.string().trim().min(1).max(80).nullable().optional(),
    description: z.string().trim().max(300).optional(),
    organization: z.string().trim().max(120).optional(),
    membershipPolicy: z.enum(['approval', 'auto_join']).optional(),
    avatar: z.string().trim().max(500).optional(),
    additionalInstruments: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  })
  .refine((v) => !v.instrument || v.musicalRole !== 'singer', {
    message: 'Singers cannot specify an instrument',
  });

const chartContentSchema = z
  .object({
    schemaVersion: z.literal(1).optional(),
    sections: z.array(z.record(z.string(), z.unknown())).max(200).optional(),
    key: z.string().trim().max(20).nullable().optional(),
    bpm: z.union([z.string().trim().max(20), z.number().int().min(1).max(400)]).nullable().optional(),
    timeSignature: z.string().trim().max(20).nullable().optional(),
    text: z.string().max(60000).nullable().optional(),
  })
  .passthrough();

export const serverChartCreate = z.strictObject({
  id: entityId.optional(),
  title: z.string().trim().min(1).max(200),
  folderId: z.union([entityId, z.literal('')]).nullable().optional(),
  folder_id: z.union([entityId, z.literal('')]).nullable().optional(),
  content: chartContentSchema.optional(),
  key: z.string().trim().max(20).nullable().optional(),
  bpm: z.union([z.string().trim().max(20), z.number().int().min(1).max(400)]).nullable().optional(),
  timeSignature: z.string().trim().max(20).nullable().optional(),
  revision: z.number().int().positive().max(2147483647).optional(),
  mode: z.enum(['chords', 'lyrics']).optional(),
  lyrics: z.string().max(60000).nullable().optional(),
  chart_id: z.union([entityId, z.literal('')]).nullable().optional(),
  chartId: z.union([entityId, z.literal('')]).nullable().optional(),
  chart_ids: z.array(entityId).max(50).optional(),
  chartIds: z.array(entityId).max(50).optional(),
  trashed_at: z.string().max(64).nullable().optional(),
  trashed_by_name: z.string().max(120).nullable().optional(),
  created_by: z.string().trim().max(200).nullable().optional(),
  updatedAt: z.string().max(64).optional(),
  updatedTimestamp: z.number().optional(),
});

export const serverChartPatch = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
  folderId: z.union([entityId, z.literal('')]).nullable().optional(),
  folder_id: z.union([entityId, z.literal('')]).nullable().optional(),
  content: chartContentSchema.optional(),
  key: z.string().trim().max(20).nullable().optional(),
  bpm: z.union([z.string().trim().max(20), z.number().int().min(1).max(400)]).nullable().optional(),
  timeSignature: z.string().trim().max(20).nullable().optional(),
  revision: z.number().int().positive().max(2147483647).optional(),
  mode: z.enum(['chords', 'lyrics']).optional(),
  lyrics: z.string().max(60000).nullable().optional(),
  chart_id: z.union([entityId, z.literal('')]).nullable().optional(),
  chartId: z.union([entityId, z.literal('')]).nullable().optional(),
  chart_ids: z.array(entityId).max(50).optional(),
  chartIds: z.array(entityId).max(50).optional(),
  trashed_at: z.string().max(64).nullable().optional(),
  trashed_by_name: z.string().max(120).nullable().optional(),
  created_by: z.string().trim().max(200).nullable().optional(),
  updatedAt: z.string().max(64).optional(),
  updatedTimestamp: z.number().optional(),
});

export const serverFolderCreate = z.strictObject({
  id: entityId.optional(),
  name: z.string().trim().min(1).max(120),
  parentId: entityId.nullable().optional(),
  parent_id: entityId.nullable().optional(),
  themeId: z.string().trim().max(60).optional(),
  manualOrder: z.number().int().min(0).max(10000).optional(),
  mode: z.enum(['chords', 'lyrics']).optional(),
  created_by: z.string().trim().max(200).optional(),
});

export const serverFolderPatch = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  parentId: entityId.nullable().optional(),
  parent_id: entityId.nullable().optional(),
  themeId: z.string().trim().max(60).optional(),
  manualOrder: z.number().int().min(0).max(10000).optional(),
  revision: z.number().int().positive().max(2147483647).optional(),
  mode: z.enum(['chords', 'lyrics']).optional(),
});

export const serverWorkspaceSync = z.strictObject({
  folders: z
    .array(
      z.object({
        id: entityId,
        name: z.string().trim().min(1).max(120),
        parent_id: entityId.nullable().optional(),
        themeId: z.string().trim().max(60).optional(),
        manualOrder: z.number().int().min(0).max(10000).optional(),
        revision: z.number().int().positive().max(2147483647).optional(),
        updatedAt: z.string().max(64).optional(),
        updatedTimestamp: z.number().optional(),
        mode: z.enum(['chords', 'lyrics']).optional(),
        deleted_at: z.string().max(64).nullable().optional(),
      })
    )
    .max(500)
    .optional(),
  charts: z
    .array(
      z.object({
        id: entityId,
        title: z.string().trim().min(1).max(200),
        folder_id: z.union([entityId, z.literal('')]).nullable().optional(),
        key: z.string().trim().max(20).nullable().optional(),
        bpm: z.union([z.string().trim().max(20), z.number().int().min(1).max(400)]).nullable().optional(),
        timeSignature: z.string().trim().max(20).nullable().optional(),
        revision: z.number().int().positive().max(2147483647).optional(),
        mode: z.enum(['chords', 'lyrics']).optional(),
        content: chartContentSchema.optional(),
        lyrics: z.string().max(60000).nullable().optional(),
        chart_id: z.union([entityId, z.literal('')]).nullable().optional(),
        chartId: z.union([entityId, z.literal('')]).nullable().optional(),
        chart_ids: z.array(entityId).max(50).optional(),
        chartIds: z.array(entityId).max(50).optional(),
        updatedAt: z.string().max(64).optional(),
        updatedTimestamp: z.number().optional(),
        trashed_at: z.string().max(64).nullable().optional(),
        deleted_at: z.string().max(64).nullable().optional(),
      })
    )
    .max(1000)
    .optional(),
  clientRevision: z.number().int().nonnegative().max(2147483647).optional(),
});

export const serverInviteCreate = z.strictObject({
  maxUses: z.number().int().min(1).max(100).optional(),
  expiresInDays: z.number().int().min(1).max(90).optional(),
  autoJoin: z.boolean().optional(),
  membershipPolicy: z.enum(['approval', 'auto_join']).optional(),
  bandName: z.string().trim().min(1).max(120).optional(),
  organization: z.string().trim().max(120).optional(),
  description: z.string().trim().max(300).optional(),
});

export const serverMemberPatch = z
  .strictObject({
    role: z.enum(['admin', 'editor', 'viewer']).optional(),
    musicalRole: z.enum(['instrument', 'singer']).optional(),
    instrument: z.string().trim().min(1).max(80).nullable().optional(),
    chords_access: z.boolean().optional(),
    lyrics_access: z.boolean().optional(),
    chords_admin: z.boolean().optional(),
    lyrics_admin: z.boolean().optional(),
    additionalInstruments: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
  })
  .refine((v) => !v.instrument || v.musicalRole !== 'singer', {
    message: 'Singers cannot specify an instrument',
  });

export const serverLivePresence = z.strictObject({
  session: entityId.optional(),
  connection: entityId.optional(),
  leaving: z.boolean().optional(),
});

export const serverLivePause = z.strictObject({
  sessionId: entityId.optional(),
  action: z.enum(['pause', 'resume']),
});

export const serverLiveRecovery = z.strictObject({
  sessionId: z.string().trim().min(1).max(128),
  role: z.enum(['host', 'backup', 'member']).optional(),
  lastSongId: z.string().trim().min(1).max(128).nullable().optional(),
  lastSectionId: z.string().trim().min(1).max(128).nullable().optional(),
  lastBar: z.number().int().min(1).max(9999).nullable().optional(),
  lastRevision: z.number().int().min(1).max(2147483647).nullable().optional(),
});

export const serverLiveRegister = z.strictObject({
  sessionId: entityId.optional(),
});

export const musicProfileSchema = z.discriminatedUnion('role', [
  z.strictObject({ role: z.literal('singer') }),
  z.strictObject({ role: z.literal('instrument'), instrument: z.string().trim().min(1).max(80) }),
]);

export const serverMePatch = z.strictObject({
  display_name: z.string().trim().min(1).max(120).optional(),
  music_profile: musicProfileSchema.optional(),
  preferred_instrument: z.enum(['piano', 'guitar']).optional(),
  capo: z.strictObject({
    songId: z.string().trim().min(1).max(128),
    fret: z.number().int().min(0).max(11),
  }).optional(),
  capo_display_mode: z.enum(['shapes_only', 'shapes_and_concert']).optional(),
  default_chart_zoom: z.enum(['compact', 'standard', 'large']).optional(),
  show_recovery_prompt: z.boolean().optional(),
  keep_screen_awake: z.boolean().optional(),
  focus_reminder: z.boolean().optional(),
});

export const serverLiveAction = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('start'),
    setlistId: z.string().trim().min(1).max(128).optional(),
    setlistName: z.string().trim().min(1).max(120).optional(),
    songs: z.array(z.string().trim().min(1).max(128)).max(200).optional(),
  }),
  z.strictObject({
    action: z.literal('end'),
    sessionId: z.string().trim().min(1).max(128).optional(),
  }),
  z.strictObject({
    action: z.literal('heartbeat'),
    sessionId: z.string().trim().min(1).max(128).optional(),
  }),
  z.strictObject({
    action: z.literal('move'),
    sessionId: z.string().trim().min(1).max(128).optional(),
    index: z.number().int().min(1).max(201),
    revision: z.number().int().min(1).max(2147483647).optional(),
  }),
  z.strictObject({
    action: z.literal('section'),
    sessionId: z.string().trim().min(1).max(128).optional(),
    sectionId: z.string().trim().min(1).max(128).nullable().optional(),
    line: z.number().int().min(1).max(524288).nullable().optional(),
    revision: z.number().int().min(1).max(2147483647).optional(),
    chartRevision: z.number().int().positive().optional(),
  }),
  z.strictObject({
    action: z.literal('append-chart'),
    sessionId: z.string().trim().min(1).max(128).optional(),
    chartId: z.string().trim().min(1).max(128),
    revision: z.number().int().min(1).max(2147483647).optional(),
  }),
  z.strictObject({
    action: z.literal('assign-backup'),
    sessionId: z.string().trim().min(1).max(128).optional(),
    userId: z.string().trim().min(1).max(128).nullable().optional(),
    revision: z.number().int().min(1).max(2147483647).optional(),
  }),
  z.strictObject({
    action: z.enum(['request-handoff', 'approve-handoff', 'decline-handoff', 'take-over']),
    sessionId: z.string().trim().min(1).max(128).optional(),
    revision: z.number().int().min(1).max(2147483647).optional(),
  }),
  z.strictObject({
    action: z.literal('publish-chart'),
    sessionId: z.string().trim().min(1).max(128).optional(),
    chartId: z.string().trim().min(1).max(128),
    sessionRevision: z.number().int().positive().optional(),
    chartRevision: z.number().int().positive().optional(),
    title: z.string().trim().min(1).max(200),
    content: chartContentSchema,
    key: z.string().trim().max(20).optional(),
    bpm: z.string().trim().max(20).optional(),
    timeSignature: z.string().trim().max(20).optional(),
  }),
  z.strictObject({
    action: z.literal('publish-lyrics'),
    sessionId: z.string().trim().min(1).max(128).optional(),
    chartId: z.string().trim().min(1).max(128),
    lyricSheetId: z.string().trim().min(1).max(128).optional(),
    sessionRevision: z.number().int().positive().optional(),
    chartRevision: z.number().int().positive().optional(),
    lyricsRevision: z.number().int().positive().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    lyrics: z.string().max(60000),
  }),
  z.strictObject({
    action: z.literal('concert-key'),
    sessionId: z.string().trim().min(1).max(128).optional(),
    chartId: z.string().trim().min(1).max(128),
    key: z.string().trim().min(1).max(20),
    revision: z.number().int().min(1).max(2147483647).optional(),
  }),
]);

export const serverBookmarkCreate = z.strictObject({
  workspaceId: z.string().trim().min(1).max(128),
  chartId: z.string().trim().min(1).max(128),
  sectionId: z.string().trim().min(1).max(128).nullable().optional(),
  barId: z.string().trim().min(1).max(128).nullable().optional(),
  title: z.string().trim().max(120).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  targetLabel: z.string().trim().max(120).nullable().optional(),
  updateIfExists: z.boolean().optional(),
});

export const serverBookmarkPatch = z.strictObject({
  title: z.string().trim().max(120).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

export const serverFavoriteCreate = z.strictObject({
  workspaceId: z.string().trim().min(1).max(128),
  itemId: z.string().trim().min(1).max(128),
  songId: z.string().trim().min(1).max(128),
  version: z.enum(['chords', 'lyrics']),
  titleSnapshot: z.string().trim().max(200).nullable().optional(),
});

