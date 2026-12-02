import { expect, type Browser, type Page } from '@playwright/test';

/**
 * Creates a party and returns its slug.
 * Uses robust waiting strategies to avoid flakiness.
 */
export async function createParty(page: Page): Promise<string> {
  const start = Date.now();
  const partyName = `Test Party ${Date.now()}`;

  await page.goto('/create-party');
  console.log(`[createParty] navigated to /create-party after ${Date.now() - start}ms`);
  await page.waitForLoadState('networkidle');
  console.log(`[createParty] networkidle after ${Date.now() - start}ms`);

  // Wait for form to be ready
  const partyNameInput = page.getByTestId('partyName');
  await expect(partyNameInput).toBeVisible();
  // Use force:true to bypass stability checks that can timeout in CI
  await partyNameInput.click({ force: true });
  await partyNameInput.fill(partyName);
  console.log(`[createParty] form filled after ${Date.now() - start}ms`);

  // Wait for submit button to be enabled (form validation passed)
  const submitBtn = page.getByTestId('createPartySubmit');
  await expect(submitBtn).toBeEnabled({ timeout: 5000 });

  // Click and wait for navigation with retry logic
  await expect(async () => {
    await submitBtn.click({ force: true });
    await page.waitForURL((url) => !url.pathname.includes('create-party'), { timeout: 10000 });
  }).toPass({ timeout: 20000, intervals: [1000] });

  const slug = page.url().split('/').pop() || '';
  console.log(`[createParty] complete after ${Date.now() - start}ms, slug: ${slug}`);
  return slug;
}

/**
 * Creates a party and a game session, returns both slugs.
 * Uses robust waiting strategies to avoid flakiness.
 */
export async function createPartyAndSession(page: Page): Promise<{ partySlug: string; sessionSlug: string }> {
  const start = Date.now();
  const partySlug = await createParty(page);
  console.log(`[createPartyAndSession] createParty complete after ${Date.now() - start}ms`);

  // Wait for party page to fully load
  await page.waitForLoadState('networkidle');
  console.log(`[createPartyAndSession] party page networkidle after ${Date.now() - start}ms`);

  // Wait for and click the create session trigger
  const createSessionTrigger = page.getByTestId('createSessionTrigger');
  await expect(createSessionTrigger).toBeVisible({ timeout: 10000 });
  await createSessionTrigger.click({ force: true });
  console.log(`[createPartyAndSession] session trigger clicked after ${Date.now() - start}ms`);

  // Fill in session name
  const sessionNameInput = page.getByTestId('sessionName');
  await expect(sessionNameInput).toBeVisible({ timeout: 5000 });
  // Use force:true to bypass stability checks that can timeout in CI
  await sessionNameInput.click({ force: true });
  const sessionName = `Test Session ${Date.now()}`;
  await sessionNameInput.fill(sessionName);
  console.log(`[createPartyAndSession] session form filled after ${Date.now() - start}ms`);

  // Wait for submit button to be enabled
  const submitBtn = page.getByTestId('createSessionSubmit');
  await expect(submitBtn).toBeEnabled({ timeout: 5000 });
  await submitBtn.click({ force: true });
  console.log(`[createPartyAndSession] session submit clicked after ${Date.now() - start}ms`);

  // Wait for the session to appear - use heading which is more reliable
  await expect(page.getByRole('heading', { name: sessionName })).toBeVisible({ timeout: 20000 });
  console.log(`[createPartyAndSession] session heading visible after ${Date.now() - start}ms`);

  // Wait for network to settle after creation
  await page.waitForLoadState('networkidle');
  console.log(`[createPartyAndSession] final networkidle after ${Date.now() - start}ms`);

  // Get the session slug from the created session link
  const sessionCard = page.getByTestId('gameSessionCard').filter({ hasText: sessionName }).first();
  const sessionLink = sessionCard.locator('a').first();
  await expect(sessionLink).toBeVisible({ timeout: 5000 });
  const href = (await sessionLink.getAttribute('href')) || '';
  const sessionSlug = href.split('/').pop() || '';

  console.log(`[createPartyAndSession] complete after ${Date.now() - start}ms`);
  return { partySlug, sessionSlug };
}

/**
 * Waits for the scene editor to fully load including ThreeJS canvas.
 */
export async function waitForSceneEditor(page: Page) {
  const start = Date.now();
  console.log(`[waitForSceneEditor] starting at URL: ${page.url()}`);

  // Wait for the scenes container to be visible
  await page.getByTestId('scenesContainer').waitFor({ state: 'visible', timeout: 30000 });
  console.log(`[waitForSceneEditor] scenesContainer visible after ${Date.now() - start}ms`);

  // Wait for the "Add scene" button to be ready and enabled
  const addSceneBtn = page.getByTestId('addSceneButton');
  await expect(addSceneBtn).toBeVisible({ timeout: 10000 });
  await expect(addSceneBtn).not.toBeDisabled({ timeout: 10000 });
  console.log(`[waitForSceneEditor] addSceneButton ready after ${Date.now() - start}ms`);

  // Wait for canvas to be visible (ThreeJS initialization)
  // GPU initialization on CI runners can take 30+ seconds
  await page.waitForSelector('canvas', { state: 'visible', timeout: 45000 });
  console.log(`[waitForSceneEditor] canvas visible after ${Date.now() - start}ms`);

  // Wait for network to settle
  await page.waitForLoadState('networkidle');
  console.log(`[waitForSceneEditor] networkidle after ${Date.now() - start}ms`);

  // Wait for ThreeJS to fully initialize and become interactive
  // The canvas needs time to set up WebGL context and event handlers
  await page.waitForTimeout(2000);
  console.log(`[waitForSceneEditor] complete after ${Date.now() - start}ms`);
}

/**
 * Waits for the marker tool to be ready and activated.
 */
export async function activateMarkerTool(page: Page) {
  const markerToolBtn = page.getByTestId('markerToolButton');
  await expect(markerToolBtn).toBeVisible({ timeout: 10000 });

  // Use force:true to bypass tooltip overlay that can block clicks
  await markerToolBtn.click({ force: true });

  // Wait for marker panel to be visible (more reliable than text which may be hidden)
  await expect(page.getByTestId('markerManager')).toBeVisible({ timeout: 10000 });
}

/**
 * Clicks on the center of the canvas.
 */
export async function clickCanvasCenter(page: Page) {
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible({ timeout: 10000 });

  const canvasBox = await canvas.boundingBox();
  if (!canvasBox) throw new Error('Canvas bounding box not found');

  await page.mouse.click(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
}

/**
 * Uploads a file to the scene input with retry logic for CI stability.
 */
export async function uploadSceneFile(page: Page, filePath: string) {
  const start = Date.now();
  console.log(`[uploadSceneFile] starting upload of ${filePath}`);

  // Wait for the add scene button to be enabled
  const addSceneBtn = page.getByTestId('addSceneButton');
  await expect(addSceneBtn).toBeVisible({ timeout: 10000 });
  await expect(addSceneBtn).not.toBeDisabled({ timeout: 10000 });
  console.log(`[uploadSceneFile] addSceneButton ready after ${Date.now() - start}ms`);

  // Get the file input - it's hidden (opacity: 0) but still accessible
  const fileInput = page.getByTestId('sceneInput').locator('input[type="file"]');

  // Wait for the input to be attached to DOM
  await fileInput.waitFor({ state: 'attached', timeout: 10000 });
  console.log(`[uploadSceneFile] fileInput attached after ${Date.now() - start}ms`);

  // Set files with explicit timeout - CI can be slow
  await fileInput.setInputFiles(filePath, { timeout: 30000 });
  console.log(`[uploadSceneFile] file set after ${Date.now() - start}ms`);

  // Wait for the upload to be processed - look for loading indicator or network activity
  await page.waitForTimeout(1000);

  // Wait for network to settle after upload starts
  await page.waitForLoadState('networkidle', { timeout: 30000 });
  console.log(`[uploadSceneFile] networkidle after ${Date.now() - start}ms`);

  // Additional wait for scene to be created and rendered
  await page.waitForTimeout(2000);
  console.log(`[uploadSceneFile] complete after ${Date.now() - start}ms`);
}

/**
 * Waits for the playfield to fully load including ThreeJS canvas.
 * The playfield may show either the stage (with active scene) or a waiting message.
 */
export async function waitForPlayfield(page: Page) {
  const start = Date.now();
  console.log(`[waitForPlayfield] starting at URL: ${page.url()}`);

  // Wait for network to settle
  await page.waitForLoadState('networkidle');
  console.log(`[waitForPlayfield] networkidle after ${Date.now() - start}ms`);

  // Wait for either the stage or the waiting message to be visible
  // The playfield shows one or the other depending on whether there's an active scene
  const stageOrWaiting = page
    .getByTestId('playfieldStage')
    .or(page.getByTestId('playfieldWaitingMessage'))
    .or(page.getByTestId('playfieldPauseScreen'));

  await expect(stageOrWaiting.first()).toBeVisible({ timeout: 45000 });
  console.log(`[waitForPlayfield] stage or waiting message visible after ${Date.now() - start}ms`);

  // If the stage is visible, wait for canvas to load
  const stage = page.getByTestId('playfieldStage');
  if (await stage.isVisible()) {
    // GPU initialization on CI runners can take 30+ seconds
    await page.waitForSelector('canvas', { state: 'visible', timeout: 45000 });
    console.log(`[waitForPlayfield] canvas visible after ${Date.now() - start}ms`);

    // Wait for ThreeJS to fully initialize
    await page.waitForTimeout(2000);
  }

  console.log(`[waitForPlayfield] complete after ${Date.now() - start}ms`);
}

/**
 * Navigate to a URL with retry logic for CI flakiness.
 * Handles net::ERR_ABORTED errors that can occur when preview apps are still warming up.
 */
export async function gotoWithRetry(page: Page, url: string, maxRetries = 3) {
  const start = Date.now();
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`[gotoWithRetry] attempt ${attempt}/${maxRetries} for ${url}`);
      await page.goto(url, { timeout: 30000 });
      await page.waitForLoadState('domcontentloaded');
      console.log(`[gotoWithRetry] success after ${Date.now() - start}ms`);
      return;
    } catch (error) {
      lastError = error as Error;
      console.log(`[gotoWithRetry] attempt ${attempt} failed: ${lastError.message}`);
      if (attempt < maxRetries) {
        // Wait before retrying
        await page.waitForTimeout(2000);
      }
    }
  }

  throw lastError;
}

/**
 * Signs up a brand new user in its own browser context. Use it when a test needs a second account, or
 * needs per-user state (such as the checklist) that parallel tests on the shared account would overwrite.
 */
export const signUpNewUser = async (browser: Browser, baseURL: string, email: string) => {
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
