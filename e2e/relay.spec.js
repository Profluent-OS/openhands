import { test, expect } from '@playwright/test';

test('two peers complete a relay session', async ({ browser }) => {
  const context = await browser.newContext({
    permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'],
  });
  const room = `e2e-${Date.now()}`;
  expect(room).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  const deaf = await context.newPage();
  const hearing = await context.newPage();

  await deaf.goto(`/?room=${room}`);
  await hearing.goto(`/?room=${room}`);

  await expect(deaf.locator('#room')).toHaveValue(room);
  await expect(hearing.locator('#room')).toHaveValue(room);
  await expect(deaf.getByRole('heading', { name: /Two people/ })).toBeVisible();

  await deaf.getByRole('button', { name: /Join as Deaf signer/ }).click();
  await hearing.getByRole('button', { name: /Join as Hearing speaker/ }).click();

  await expect(deaf.locator('#call')).toBeVisible();
  await expect(hearing.locator('#call')).toBeVisible();
  await expect(deaf.locator('#connectionState')).toHaveText('connected', { timeout: 20_000 });
  await expect(hearing.locator('#connectionState')).toHaveText('connected', { timeout: 20_000 });

  await hearing.locator('#messageInput').fill('hello from hearing');
  await hearing.locator('#sendMessage').click();
  await expect(deaf.locator('#messages')).toContainText('hello from hearing');

  await deaf.locator('#advancedPanel summary').click();
  await deaf.locator('#signText').fill('HI');
  await deaf.locator('#sendSignText').click();
  await expect(hearing.locator('#messages')).toContainText('HI');

  await deaf.evaluate(() => {
    document.dispatchEvent(
      new CustomEvent('openhands-caption', { detail: { text: 'HELLO' } }),
    );
  });
  await expect(deaf.locator('#signOutputText')).toHaveText('HELLO');
  await expect(deaf.locator('#signAvatar svg')).toHaveAttribute(
    'aria-label',
    /ASL fingerspelling H/,
  );

  await deaf.locator('#copyRoomLink').click();
  await expect(deaf.locator('#remoteHint')).toContainText('Room link copied');

  await deaf.locator('#leaveCall').click();
  await expect(deaf.locator('#lobby')).toBeVisible();

  await context.close();
});

test('lobby and call fit a mobile viewport', async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: ['camera', 'microphone'],
  });
  const page = await context.newPage();

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Two people/ })).toBeVisible();

  const generatedRoom = await page.locator('#room').inputValue();
  expect(generatedRoom).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  expect(generatedRoom).not.toBe('demo');

  await page.locator('#newRoom').click();
  const regeneratedRoom = await page.locator('#room').inputValue();
  expect(regeneratedRoom).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  expect(regeneratedRoom).not.toBe(generatedRoom);
  await expect(page.locator('#remoteHint')).toHaveText('New room code generated.');

  const lobbyFits = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
  expect(lobbyFits).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('mobile-lobby.png'), fullPage: true });

  await page.getByRole('button', { name: /Join as Deaf signer/ }).click();
  await expect(page.locator('#call')).toBeVisible();

  const callFits = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
  expect(callFits).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('mobile-call.png'), fullPage: true });

  await context.close();
});
