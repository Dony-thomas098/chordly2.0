#!/usr/bin/env node
/**
 * Verifies Step 20 release checklist HTTP controls against a running server.
 * Usage: node scripts/verify-release-checklist.mjs http://127.0.0.1:3000
 */

const baseUrl = (process.argv[2] || process.env.STAGING_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');

async function assertCheck(name, fn) {
  try {
    const detail = await fn();
    console.log(`PASS: ${name}${detail ? ` (${detail})` : ''}`);
    return true;
  } catch (err) {
    console.error(`FAIL: ${name} -> ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

async function main() {
  const results = [];

  results.push(
    await assertCheck('GET /api/health', async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      const body = await res.json();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body)}`);
      return `status=${body.status}, database=${body.database}`;
    })
  );

  results.push(
    await assertCheck('Security headers on /', async () => {
      const res = await fetch(`${baseUrl}/`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const hsts = res.headers.get('strict-transport-security');
      const csp = res.headers.get('content-security-policy');
      const xfo = res.headers.get('x-frame-options');
      const xcto = res.headers.get('x-content-type-options');
      if (!hsts || !csp || xfo !== 'DENY' || xcto !== 'nosniff') {
        throw new Error(`Missing headers: hsts=${!!hsts} csp=${!!csp} xfo=${xfo} xcto=${xcto}`);
      }
      return 'HSTS, CSP, XFO, XCTO present';
    })
  );

  results.push(
    await assertCheck('GET /api/me mockAuthEnabled=false', async () => {
      const res = await fetch(`${baseUrl}/api/me`);
      const body = await res.json();
      const payload = body?.data ?? body;
      if (payload.mockAuthEnabled !== false) {
        throw new Error(`Expected mockAuthEnabled=false, got ${payload.mockAuthEnabled}`);
      }
      return 'mockAuthEnabled=false';
    })
  );

  results.push(
    await assertCheck('CSRF blocks foreign origin POST /api/workspaces', async () => {
      const res = await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: {
          origin: 'https://evil.example.com',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: 'Blocked' }),
      });
      if (res.status !== 403) {
        throw new Error(`Expected 403, got ${res.status}`);
      }
      return '403 invalid_origin';
    })
  );

  results.push(
    await assertCheck('Compliance routes /privacy and /terms', async () => {
      const [p, t] = await Promise.all([fetch(`${baseUrl}/privacy`), fetch(`${baseUrl}/terms`)]);
      if (!p.ok || !t.ok) throw new Error(`/privacy=${p.status}, /terms=${t.status}`);
      return '/privacy=200, /terms=200';
    })
  );

  const passed = results.filter(Boolean).length;
  console.log(`\nRelease checklist smoke result: ${passed}/${results.length} checks passed against ${baseUrl}`);
  if (passed !== results.length) process.exit(1);
}

main();
