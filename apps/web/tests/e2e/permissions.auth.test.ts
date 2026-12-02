import { expect, test, type APIRequestContext, type Browser } from '@playwright/test';

// Authorization regression tests. User A is the stored test user (admin of a party created here).
// User B is signed up fresh and acts first as an outsider, then as a viewer of A's party.
// No email is needed: B joins through the "Copy invite link" flow.

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);
// A fixed key, so every run overwrites the same ~70 byte object instead of adding new ones to the bucket
const UPLOAD_TEST_KEY = 'map/00000000-0000-4000-8000-00000000e2e0.png';

const post = (request: APIRequestContext, endpoint: string, data: unknown) =>
  request.post(`/api/${endpoint}`, { data });

const signUpNewUser = async (browser: Browser, baseURL: string, email: string) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto('/signup');
  await page.waitForLoadState('load');
  await page.getByTestId('signupSubmit').waitFor({ state: 'visible' });
  await page.getByTestId('email').fill(email);
  await page.getByTestId('password').fill('testpassword123');
  await page.getByTestId('confirmPassword').fill('testpassword123');
  await page.waitForTimeout(500);
  await page.getByTestId('signupSubmit').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/signup'), { timeout: 30000 });
  return { context, page };
};

test.describe('Party permissions', () => {
  test('outsiders and viewers cannot act on a party beyond their role', async ({ request, browser, baseURL }) => {
    test.setTimeout(180000);
    const stamp = Date.now();
    const viewerEmail = `playwright+viewer${stamp}@test.com`;

    // --- User A sets up a party, a session and a scene ---
    const createPartyResponse = await post(request, 'party/createParty', {
      partyData: { name: `Permissions ${stamp}`, plan: 'yearly' }
    });
    expect(createPartyResponse.status()).toBe(200);
    const { party } = await createPartyResponse.json();
    const partyId: string = party.id;

    await test.step('client cannot set billing fields on a party', async () => {
      expect(party.plan).not.toBe('yearly');
      const response = await post(request, 'party/updateParty', {
        partyId,
        partyData: { defaultTvSize: 42, plan: 'yearly', stripeCustomerId: 'cus_fake' }
      });
      expect(response.status()).toBe(200);
      const updated = (await response.json()).party;
      expect(updated.plan).not.toBe('yearly');
      expect(updated.stripeCustomerId).toBeNull();
    });

    const sessionResponse = await post(request, 'gameSessions/createGameSession', {
      partyId,
      gameSessionData: { name: `Session ${stamp}` }
    });
    expect(sessionResponse.status()).toBe(200);
    const gameSessionId: string = (await sessionResponse.json()).gameSession.id;

    const sceneResponse = await post(request, 'scenes/createScene', {
      partyId,
      sceneData: { gameSessionId, name: 'Scene A' }
    });
    expect(sceneResponse.status()).toBe(200);
    const sceneId: string = (await sceneResponse.json()).scene.id;

    // --- User B signs up ---
    const { context: viewerContext, page: viewerPage } = await signUpNewUser(browser, baseURL!, viewerEmail);
    const viewer = viewerContext.request;

    let viewerId = '';
    await test.step('a user cannot make themself a site admin', async () => {
      const response = await post(viewer, 'auth/updateUser', {
        userData: { name: 'Viewer B', role: 'admin', emailVerified: true, passwordHash: 'x' }
      });
      expect(response.status()).toBe(200);
      const { user } = await response.json();
      viewerId = user.id;
      expect(user.role).toBe('user');
      expect(user).not.toHaveProperty('passwordHash');
      expect(user).not.toHaveProperty('googleId');

      await viewerPage.goto('/admin');
      expect(new URL(viewerPage.url()).pathname.startsWith('/admin')).toBe(false);
    });

    await test.step('the removed users endpoint stays gone', async () => {
      expect((await request.get('/api/users')).status()).toBe(404);
    });

    await test.step('an outsider is refused by every party endpoint', async () => {
      const email = `playwright+nobody${stamp}@test.com`;
      const attempts: Array<[string, unknown]> = [
        ['party/updateParty', { partyId, partyData: { name: `Stolen ${stamp}` } }],
        ['party/deleteParty', { partyId }],
        ['partyMember/updatePartyMember', { partyId, userId: viewerId, role: 'admin' }],
        ['partyMember/deletePartyMember', { partyId, userId: viewerId }],
        ['partyInvite/createPartyInvite', { partyId, email: viewerEmail, role: 'admin' }],
        ['partyInvite/deletePartyInvite', { partyId, email }],
        ['partyInvite/resendPartyInvite', { partyId, email }],
        ['partyInvite/refreshPartyInviteLink', { partyId, email }],
        ['gameSessions/createGameSession', { partyId, gameSessionData: { name: 'Nope' } }],
        ['gameSessions/updateGameSession', { partyId, gameSessionId, gameSessionData: { name: 'Nope' } }],
        ['gameSessions/deleteGameSession', { partyId, gameSessionId }],
        ['scenes/createScene', { partyId, sceneData: { gameSessionId, name: 'Nope' } }],
        [
          'file/generatePresignedWriteUrl',
          { fileName: `fog/${sceneId}.png`, contentType: 'image/png', contentLength: 10 }
        ]
      ];
      for (const [endpoint, body] of attempts) {
        const response = await post(viewer, endpoint, body);
        expect(response.status(), `${endpoint} as an outsider`).toBe(401);
      }

      const playResponse = await viewerPage.goto(`/${party.slug}/play`);
      expect(playResponse?.status()).toBe(404);
    });

    await test.step('an outsider cannot pair their own party with another party’s session', async () => {
      const ownParty = (await (await post(viewer, 'party/createParty', {})).json()).party;
      const attempts: Array<[string, unknown]> = [
        ['gameSessions/updateGameSession', { partyId: ownParty.id, gameSessionId, gameSessionData: { name: 'Nope' } }],
        ['gameSessions/deleteGameSession', { partyId: ownParty.id, gameSessionId }],
        ['scenes/createScene', { partyId: ownParty.id, sceneData: { gameSessionId, name: 'Nope' } }]
      ];
      for (const [endpoint, body] of attempts) {
        const response = await post(viewer, endpoint, body);
        expect(response.status(), `${endpoint} with a foreign session`).toBe(401);
      }
      expect((await post(viewer, 'party/deleteParty', { partyId: ownParty.id })).status()).toBe(200);
    });

    // --- A invites B as a viewer and copies the link ---
    expect(
      (await post(request, 'partyInvite/createPartyInvite', { partyId, email: viewerEmail, role: 'viewer' })).status()
    ).toBe(200);
    const linkResponse = await post(request, 'partyInvite/refreshPartyInviteLink', { partyId, email: viewerEmail });
    expect(linkResponse.status()).toBe(200);
    const invitePath = new URL((await linkResponse.json()).inviteUrl).pathname;

    await test.step('a copied invite link does not log a visitor in as the invited user', async () => {
      const anonymous = await browser.newContext({ baseURL: baseURL!, storageState: { cookies: [], origins: [] } });
      const anonymousPage = await anonymous.newPage();
      await anonymousPage.goto(invitePath);
      await anonymousPage.waitForURL((url) => url.pathname.startsWith('/login'), { timeout: 15000 });
      const cookies = await anonymous.cookies();
      expect(cookies.find((cookie) => cookie.name === 'session')).toBeUndefined();
      await anonymous.close();
    });

    await test.step('the invited user can accept the copied link once logged in', async () => {
      await viewerPage.goto(invitePath);
      await viewerPage.getByRole('button', { name: 'Accept' }).click();
      await viewerPage.waitForURL((url) => url.pathname === `/${party.slug}`, { timeout: 15000 });
    });

    await test.step('a viewer can write scenes but cannot manage the party', async () => {
      const adminOnly: Array<[string, unknown]> = [
        ['party/updateParty', { partyId, partyData: { name: `Stolen ${stamp}` } }],
        ['party/deleteParty', { partyId }],
        ['partyMember/updatePartyMember', { partyId, userId: viewerId, role: 'admin' }],
        ['partyInvite/createPartyInvite', { partyId, email: `playwright+friend${stamp}@test.com`, role: 'admin' }],
        ['gameSessions/createGameSession', { partyId, gameSessionData: { name: 'Nope' } }],
        ['gameSessions/deleteGameSession', { partyId, gameSessionId }]
      ];
      for (const [endpoint, body] of adminOnly) {
        const response = await post(viewer, endpoint, body);
        expect(response.status(), `${endpoint} as a viewer`).toBe(401);
      }

      const sceneAsViewer = await post(viewer, 'scenes/createScene', {
        partyId,
        sceneData: { gameSessionId, name: 'Viewer scene' }
      });
      expect(sceneAsViewer.status()).toBe(200);

      const fogAsViewer = await post(viewer, 'file/generatePresignedWriteUrl', {
        fileName: `fog/${sceneId}.png`,
        contentType: 'image/png',
        contentLength: TINY_PNG.length
      });
      expect(fogAsViewer.status()).toBe(200);
    });

    await test.step('a viewer can leave the party', async () => {
      expect((await post(viewer, 'partyMember/deletePartyMember', { partyId, userId: viewerId })).status()).toBe(200);
      expect(
        (await post(viewer, 'scenes/createScene', { partyId, sceneData: { gameSessionId, name: 'Nope' } })).status()
      ).toBe(401);
    });

    await viewerContext.close();
    expect((await post(request, 'party/deleteParty', { partyId })).status()).toBe(200);
  });

  test('upload URLs are limited to allowed keys and the declared size', async ({ request, playwright }) => {
    const presign = (body: { fileName: string; contentType: string; contentLength: number }) =>
      post(request, 'file/generatePresignedWriteUrl', body);

    // Shared static assets and non-uuid keys are never writable
    expect(
      (await presign({ fileName: 'map/pirateking-30x60.jpg', contentType: 'image/jpeg', contentLength: 10 })).status()
    ).toBe(401);

    // Over the 15MB image limit
    expect(
      (await presign({ fileName: UPLOAD_TEST_KEY, contentType: 'image/png', contentLength: 16 * 1024 * 1024 })).status()
    ).toBe(400);

    const response = await presign({
      fileName: UPLOAD_TEST_KEY,
      contentType: 'image/png',
      contentLength: TINY_PNG.length
    });
    expect(response.status()).toBe(200);
    const { signedUrl } = await response.json();

    // Talk to R2 directly, without the app's cookies
    const r2 = await playwright.request.newContext();
    const headers = { 'Content-Type': 'image/png' };

    // A body of a different size than was signed is rejected, so nothing larger can be stored
    const oversized = await r2.put(signedUrl, { headers, data: Buffer.concat([TINY_PNG, TINY_PNG]) });
    expect(oversized.ok()).toBe(false);

    const wrongType = await r2.put(signedUrl, { headers: { 'Content-Type': 'text/html' }, data: TINY_PNG });
    expect(wrongType.ok()).toBe(false);

    const exact = await r2.put(signedUrl, { headers, data: TINY_PNG });
    expect(exact.ok()).toBe(true);

    await r2.dispose();
  });
});
