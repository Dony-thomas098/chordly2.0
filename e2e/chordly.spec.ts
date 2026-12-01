import { test, expect, type Page } from '@playwright/test';

async function ensureAuthScreen(page: Page) {
  await page.goto('/');
  const signInEmail = page.locator('#signin-email');
  const profileBtn = page.locator('[title="Profile Settings"]');

  await Promise.race([
    signInEmail.waitFor({ state: 'visible', timeout: 20_000 }),
    profileBtn.waitFor({ state: 'visible', timeout: 20_000 }),
  ]);

  if (!(await signInEmail.isVisible())) {
    await profileBtn.click();
    await page.getByRole('button', { name: /^sign out$/i }).click();
    await signInEmail.waitFor({ state: 'visible', timeout: 15_000 });
  }
}

async function signInViaUi(page: Page, email: string, password = 'Password12345!') {
  await ensureAuthScreen(page);
  await page.locator('#signin-email').fill(email);
  await page.locator('#signin-password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('complementary', { name: 'Main Navigation' })).toBeVisible({ timeout: 20_000 });
}

async function openWorkspaceSwitcher(page: Page) {
  const switcher = page.getByRole('button', { name: /workspace switcher/i });
  const expanded = await switcher.getAttribute('aria-expanded');
  if (expanded !== 'true') {
    await switcher.dispatchEvent('click');
  }
  await page.getByRole('menuitem', { name: /create or join band/i }).waitFor({ state: 'attached', timeout: 10_000 });
}

async function apiFetch<T = any>(
  page: Page,
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; data?: unknown } = {}
): Promise<{ ok: boolean; status: number; data: T }> {
  return page.evaluate(
    async ({ url, method, data }) => {
      const res = await fetch(url, {
        method,
        headers: data ? { 'Content-Type': 'application/json' } : undefined,
        body: data ? JSON.stringify(data) : undefined,
      });
      const text = await res.text();
      let parsed: any = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      const unwrapped =
        parsed && typeof parsed === 'object' && 'data' in parsed && !('error' in parsed)
          ? parsed.data
          : parsed;
      return { ok: res.ok, status: res.status, data: unwrapped };
    },
    { url: path, method: options.method ?? 'GET', data: options.data }
  );
}

test.describe('Chordly Studio E2E Critical Flows', () => {
  test('1. Register and log in through the AuthScreen UI', async ({ page }) => {
    const newEmail = `e2e-new-${Date.now()}@example.com`;
    const newPassword = 'ChordlyE2EPass!987';

    await ensureAuthScreen(page);
    await page.getByRole('button', { name: /create account/i }).click();
    await page.locator('#register-email').fill(newEmail);
    await page.locator('#register-password').fill(newPassword);
    await page.getByRole('button', { name: /create account/i }).last().click();

    await expect(page.getByText(/check your email/i)).toBeVisible({ timeout: 10_000 });

    // AuthScreen returns to Sign In after registration; sign in with the newly registered credentials
    await page.locator('#signin-email').fill(newEmail);
    await page.locator('#signin-password').fill(newPassword);
    await page.getByRole('button', { name: /sign in/i }).click();

    await expect(page.getByRole('complementary', { name: 'Main Navigation' })).toBeVisible({ timeout: 20_000 });
  });

  test('2 & 3. Create a band and join with an invite code across two browsers', async ({ browser }) => {
    test.setTimeout(60_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();

    try {
      const bandName = `E2E Band ${Date.now()}`;
      await test.step('Owner creates band', async () => {
        await signInViaUi(ownerPage, 'user1@chordly.studio');
        await openWorkspaceSwitcher(ownerPage);
        await ownerPage.getByRole('menuitem', { name: /create or join band/i }).dispatchEvent('click');
        await ownerPage.getByPlaceholder(/e\.g\. infant jesus/i).fill(bandName, { timeout: 8_000 });
        await ownerPage.getByText(/auto-join/i).click({ timeout: 8_000 });
        await ownerPage.getByRole('button', { name: /create band & become owner/i }).click({ timeout: 8_000 });
      });

      const createdBand = await test.step('Owner verifies band & creates invite', async () => {
        await expect.poll(async () => {
          const res = await apiFetch<any[]>(ownerPage, '/api/workspaces');
          return res.ok && Array.isArray(res.data) && res.data.some((w) => w.name === bandName);
        }, { timeout: 15_000 }).toBe(true);
        const wsRes = await apiFetch<any[]>(ownerPage, '/api/workspaces');
        const found = wsRes.data.find((w) => w.name === bandName);
        expect(found).toBeTruthy();
        return found;
      });

      const inviteRes = await apiFetch<{ code: string }>(
        ownerPage,
        `/api/workspaces/${createdBand.id}/invitations`,
        { method: 'POST', data: { maxUses: 5, expiresInDays: 7, membershipPolicy: 'auto_join', autoJoin: true } }
      );
      expect(inviteRes.ok).toBe(true);
      const inviteCode = inviteRes.data.code;
      expect(inviteCode).toBeTruthy();

      await test.step('Member joins band via invite code', async () => {
        await signInViaUi(memberPage, 'user2@chordly.studio');
        await openWorkspaceSwitcher(memberPage);
        await memberPage.getByRole('menuitem', { name: /create or join band/i }).dispatchEvent('click');
        await memberPage.getByRole('button', { name: /join.*band/i }).first().click({ timeout: 8_000 });
        await memberPage.getByPlaceholder(/paste|code|invite/i).first().fill(inviteCode, { timeout: 8_000 });
        await expect(memberPage.getByText(bandName)).toBeVisible({ timeout: 10_000 });
        await memberPage.getByRole('button', { name: /join band/i }).last().click({ timeout: 8_000 });
      });

      await test.step('Member verifies band membership', async () => {
        await expect.poll(async () => {
          const res = await apiFetch<any[]>(memberPage, '/api/workspaces');
          return res.ok && Array.isArray(res.data) && res.data.some((w) => w.id === createdBand.id);
        }, { timeout: 15_000 }).toBe(true);
      });
    } finally {
      await ownerContext.close();
      await memberContext.close();
    }
  });

  test('4 & 5. Create a chord chart, build a setlist, and navigate real routes', async ({ page }) => {
    await signInViaUi(page, 'user1@chordly.studio');

    // Create a band workspace owned by user1 so server-side workspace storage is used
    const bandRes = await apiFetch<any>(page, '/api/workspaces', {
      method: 'POST',
      data: { name: `Charts Band ${Date.now()}`, membershipPolicy: 'auto_join', musicalRole: 'instrument' },
    });
    expect(bandRes.ok).toBe(true);
    const band = bandRes.data;

    const chartTitle = `Amazing Grace E2E ${Date.now()}`;
    const chartCreate = await apiFetch<any>(page, `/api/workspaces/${band.id}/charts`, {
      method: 'POST',
      data: {
        title: chartTitle,
        key: 'G',
        mode: 'chords',
        content: {
          sections: [
            {
              id: 'sec-v1',
              label: 'Verse 1',
              lines: [
                { id: 'l1', chords: 'G       C       G', lyrics: 'Amazing grace how sweet the sound' },
              ],
            },
          ],
        },
      },
    });
    const wsList = await apiFetch<any[]>(page, '/api/workspaces');
    expect(chartCreate.ok, JSON.stringify({ band, chartCreate })).toBe(true);
    const chartId = chartCreate.data?.id || chartCreate.data?.chart?.id;
    expect(chartId).toBeTruthy();

    // Reload so account.workspaces includes the newly created band, then switch to it and navigate real routes
    await page.reload();
    await openWorkspaceSwitcher(page);
    await page.getByRole('menuitem', { name: new RegExp(band.name, 'i') }).dispatchEvent('click');

    await page.getByRole('button', { name: /^library$/i }).first().dispatchEvent('click');
    await expect(page).toHaveURL(/view=library|\/library/);
    await expect(page.getByText(chartTitle)).toBeVisible({ timeout: 15_000 });

    await page.getByText(chartTitle).first().click();
    await expect(page.getByText(chartTitle).first()).toBeVisible({ timeout: 15_000 });

    // Build a setlist in the UI via Setlists route
    const setlistName = `Sunday Setlist E2E ${Date.now()}`;
    await page.goto('/?view=setlists');
    await page.getByRole('button', { name: /new setlist/i }).first().click();
    await page.locator('input').last().fill(setlistName);
    await page.getByRole('button', { name: /^create setlist$/i }).click();
    await expect(page.getByText(setlistName).first()).toBeVisible({ timeout: 15_000 });
  });

  test('6. Run a live session with two browsers and sync position in real time', async ({ browser }) => {
    test.setTimeout(45_000);
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();
    const hostPage = await hostContext.newPage();
    const guestPage = await guestContext.newPage();

    try {
      await signInViaUi(hostPage, 'user1@chordly.studio');
      await signInViaUi(guestPage, 'user2@chordly.studio');

      const bandRes = await apiFetch<any>(hostPage, '/api/workspaces', {
        method: 'POST',
        data: {
          name: `Live Sync Band ${Date.now()}`,
          membershipPolicy: 'auto_join',
          musicalRole: 'instrument',
        },
      });
      expect(bandRes.ok).toBe(true);
      const band = bandRes.data;

      const invRes = await apiFetch<{ code: string }>(
        hostPage,
        `/api/workspaces/${band.id}/invitations`,
        { method: 'POST', data: { maxUses: 5, expiresInDays: 1, membershipPolicy: 'auto_join', autoJoin: true } }
      );
      expect(invRes.ok, JSON.stringify(invRes)).toBe(true);
      const redeemRes = await apiFetch(guestPage, '/api/invitations/redeem', {
        method: 'POST',
        data: { code: invRes.data.code, musicalRole: 'instrument' },
      });
      expect(redeemRes.ok).toBe(true);

      // Seed two songs in the band
      const c1 = await apiFetch<any>(hostPage, `/api/workspaces/${band.id}/charts`, {
        method: 'POST',
        data: {
          title: 'First Live Song',
          key: 'C',
          mode: 'chords',
          content: { sections: [{ id: 's1', label: 'Verse 1', lines: [{ id: 'l1', chords: 'C', lyrics: 'First song lyric' }] }] },
        },
      });
      expect(c1.ok).toBe(true);
      const song1Id = c1.data?.id || c1.data?.chart?.id;
      const c2 = await apiFetch<any>(hostPage, `/api/workspaces/${band.id}/charts`, {
        method: 'POST',
        data: {
          title: 'Second Live Song',
          key: 'D',
          mode: 'chords',
          content: { sections: [{ id: 's2', label: 'Chorus', lines: [{ id: 'l2', chords: 'D', lyrics: 'Second song lyric' }] }] },
        },
      });
      expect(c2.ok).toBe(true);
      const song2Id = c2.data?.id || c2.data?.chart?.id;

      // Host starts live session
      const startRes = await apiFetch<any>(hostPage, `/api/workspaces/${band.id}/live`, {
        method: 'POST',
        data: {
          action: 'start',
          setlistName: 'E2E Live Service',
          songs: [song1Id, song2Id],
        },
      });
      expect(startRes.ok, JSON.stringify(startRes)).toBe(true);
      const sessionId = startRes.data.session.id;

      await test.step('Host & guest enter live viewer', async () => {
        await hostPage.reload({ timeout: 8_000 });
        await openWorkspaceSwitcher(hostPage);
        await hostPage.getByRole('menuitem', { name: new RegExp(band.name, 'i') }).first().dispatchEvent('click', undefined, { timeout: 5_000 });
        await hostPage.getByRole('button', { name: /resume hosting/i }).click({ timeout: 8_000 });

        await guestPage.reload({ timeout: 8_000 });
        await openWorkspaceSwitcher(guestPage);
        await guestPage.getByRole('menuitem', { name: new RegExp(band.name, 'i') }).first().dispatchEvent('click', undefined, { timeout: 5_000 });
        const liveBanner = guestPage.getByRole('status', { name: 'Live Sync Notification' });
        await liveBanner.waitFor({ state: 'visible', timeout: 10_000 });
        await liveBanner.getByRole('button').first().click({ timeout: 8_000 });

        await expect(hostPage.getByText('First Live Song', { exact: true }).first()).toBeVisible({ timeout: 8_000 });
        await expect(guestPage.getByText('First Live Song', { exact: true }).first()).toBeVisible({ timeout: 8_000 });
      });

      await test.step('Host advances to song 2 and guest syncs', async () => {
        await hostPage.getByRole('button', { name: /next song/i }).click({ timeout: 8_000 });
        await expect(hostPage.getByText('Second Live Song', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
        await expect(guestPage.getByText('Second Live Song', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
      });
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });

  test('7. Role-restricted access blocks singer from chords area and viewer from mutations', async ({ browser }) => {
    const ownerContext = await browser.newContext();
    const singerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const singerPage = await singerContext.newPage();

    try {
      await signInViaUi(ownerPage, 'user1@chordly.studio');
      await signInViaUi(singerPage, 'user2@chordly.studio');

      const bandRes = await apiFetch<any>(ownerPage, '/api/workspaces', {
        method: 'POST',
        data: {
          name: `RBAC Band ${Date.now()}`,
          membershipPolicy: 'auto_join',
          musicalRole: 'instrument',
        },
      });
      expect(bandRes.ok).toBe(true);
      const band = bandRes.data;

      // Invite user2 as singer (lyrics-only area)
      const invRes = await apiFetch<{ code: string }>(
        ownerPage,
        `/api/workspaces/${band.id}/invitations`,
        { method: 'POST', data: { maxUses: 5, expiresInDays: 1, membershipPolicy: 'auto_join', autoJoin: true } }
      );
      expect(invRes.ok, JSON.stringify(invRes)).toBe(true);
      const redeemRes = await apiFetch(singerPage, '/api/invitations/redeem', {
        method: 'POST',
        data: { code: invRes.data.code, musicalRole: 'singer' },
      });
      expect(redeemRes.ok).toBe(true);

      // Singer can read lyrics area
      const lyricsRes = await apiFetch(singerPage, `/api/workspaces/${band.id}/charts?mode=lyrics`);
      expect(lyricsRes.ok, JSON.stringify(lyricsRes)).toBe(true);

      // Singer is forbidden from chords area (403)
      const chordsRes = await apiFetch(singerPage, `/api/workspaces/${band.id}/charts?mode=chords`);
      expect(chordsRes.status).toBe(403);

      // Singer/member cannot mutate chords chart
      const createChordRes = await apiFetch(singerPage, `/api/workspaces/${band.id}/charts`, {
        method: 'POST',
        data: {
          title: 'Blocked Chart',
          mode: 'chords',
          content: { sections: [] },
        },
      });
      expect(createChordRes.status).toBe(403);
    } finally {
      await ownerContext.close();
      await singerContext.close();
    }
  });

  test('8. Compliance UI: Privacy, Terms, Export Personal Data, and Delete Account', async ({ page }) => {
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { name: /privacy policy/i })).toBeVisible({ timeout: 15_000 });
    await page.goto('/terms');
    await expect(page.getByRole('heading', { name: /terms of service/i })).toBeVisible({ timeout: 15_000 });

    await signInViaUi(page, 'user1@chordly.studio');
    await page.locator('[title="Profile Settings"]').click();

    const exportLink = page.getByRole('link', { name: /export personal data/i });
    await expect(exportLink).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await exportLink.click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('chordly-personal-export.json');

    page.once('dialog', (dialog) => dialog.accept());
    const deleteResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/account') && res.request().method() === 'DELETE'
    );
    await page.getByRole('button', { name: /delete account/i }).click();
    const deleteRes = await deleteResponsePromise;
    expect(deleteRes.status()).toBe(200);
    await expect(page.locator('#signin-email')).toBeVisible({ timeout: 15_000 });
  });
});
