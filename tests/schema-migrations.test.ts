import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const migrationsDir = path.resolve(__dirname, '../supabase/migrations');

function readAllMigrations(): string {
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  return files
    .map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8'))
    .join('\n');
}

describe('Supabase database migrations and RLS coverage', () => {
  it('enables Row Level Security on every public table', () => {
    const sql = readAllMigrations();
    const tableMatches = [
      ...sql.matchAll(/create\s+table(?:\s+if\s+not\s+exists)?\s+public\.([a-z0-9_]+)/gi),
    ].map((m) => m[1].toLowerCase());

    const uniqueTables = [...new Set(tableMatches)];
    expect(uniqueTables.length).toBeGreaterThanOrEqual(10);

    for (const table of uniqueTables) {
      const rlsRegex = new RegExp(
        `alter\\s+table\\s+public\\.${table}\\s+enable\\s+row\\s+level\\s+security`,
        'i'
      );
      expect(sql, `Missing ENABLE ROW LEVEL SECURITY on public.${table}`).toMatch(rlsRegex);
    }
  });

  it('includes all required Step 3 tables and sync columns', () => {
    const sql = readAllMigrations();
    const requiredTables = [
      'workspaces',
      'workspace_members',
      'band_invitations',
      'membership_requests',
      'folders',
      'charts',
      'chart_revisions',
      'setlists',
      'setlist_items',
      'live_sessions',
    ];

    for (const table of requiredTables) {
      expect(sql).toMatch(new RegExp(`public\\.${table}`, 'i'));
    }

    const latest = fs.readFileSync(
      path.join(migrationsDir, '202611260001_production_schema_rls.sql'),
      'utf8'
    );

    // Drops legacy permissive SELECT policies
    expect(latest).toMatch(/drop policy if exists folder_read on public\.folders/i);
    expect(latest).toMatch(/drop policy if exists chart_read on public\.charts/i);

    // Adds sync columns & updated_at trigger
    for (const col of ['created_at', 'updated_at', 'deleted_at', 'revision']) {
      expect(latest).toContain(col);
    }
    expect(latest).toContain('private.touch_updated_at()');
  });

  it('has unique numeric migration version prefixes across supabase/migrations', () => {
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    const seen = new Map<string, string>();
    for (const file of files) {
      const version = file.split('_')[0];
      expect(seen.has(version), `Duplicate migration version ${version}: ${seen.get(version)} and ${file}`).toBe(false);
      seen.set(version, file);
    }
  });
});
