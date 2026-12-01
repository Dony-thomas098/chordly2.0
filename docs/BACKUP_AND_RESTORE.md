# Database Backup & Restore Procedure

This document describes how Chordly Studio protects, backs up, and restores its Supabase PostgreSQL database.

## 1. Recovery Objectives
- **RPO (Recovery Point Objective):** ≤ 1 hour (with Supabase Point-in-Time Recovery enabled in production) or ≤ 24 hours (daily automated snapshots).
- **RTO (Recovery Time Objective):** ≤ 30 minutes for schema + data restore to a replacement database or point-in-time branch.

## 2. Automated Backups (Supabase Managed)
1. Enable **Daily Backups** (and **Point-in-Time Recovery / PITR** for production) in **Supabase Dashboard → Database → Backups**.
2. Retain daily backups for at least **14–30 days** in production.
3. Verify backup status weekly via the Supabase Dashboard or Management API before major releases or migrations.

## 3. Manual Logical Backup (`pg_dump`)
Before running destructive migrations or major releases, take a logical backup using the direct database connection string (`DATABASE_URL`, never commit credentials):

```bash
pg_dump "$DATABASE_URL" \
  --format=custom \
  --no-owner \
  --no-privileges \
  --schema=public \
  --schema=private \
  --file="chordly-backup-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

Verify the dump archive is readable:

```bash
pg_restore --list chordly-backup-*.dump | head -n 30
```

## 4. Restore Procedure (`pg_restore` or PITR)

### Option A: Point-in-Time Recovery (Preferred for Production Incidents)
1. Open **Supabase Dashboard → Database → Backups → Point in Time**.
2. Select the target UTC timestamp prior to the incident.
3. Restore to a staging/recovery project first to validate data integrity (`workspaces`, `workspace_members`, `folders`, `charts`, `chart_revisions`, `setlists`, `live_sessions`, `live_presence`).
4. Once validated, promote or cut over `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` if restoring to a new instance, or perform the production PITR restore.

### Option B: Logical Restore from `.dump` File
1. Provision a clean target database and apply all migrations in `supabase/migrations/` in order:
   ```bash
   supabase db push
   ```
2. Restore data into the target database:
   ```bash
   pg_restore "$TARGET_DATABASE_URL" \
     --data-only \
     --no-owner \
     --no-privileges \
     --single-transaction \
     chordly-backup-YYYYMMDDTHHMMSSZ.dump
   ```
3. Verify row counts and RLS policies on critical tables, then check `/api/health` returns `200 OK` with `"database": "connected"`.

## 5. Restore Drill Cadence
- Run a restore drill into staging at least **once per quarter** and record the actual RTO and any schema/seed issues in the release log.
