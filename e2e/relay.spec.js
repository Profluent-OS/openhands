import { test, expect } from '@playwright/test';

test('two peers complete a relay session', async ({ browser }) => {
  const context = await browser.newContext({
    permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'],
  });
  const room = `e2e-${Date.now()}`;
  const deaf = await context.newPage();
  const hearing = await context.newPage();

  await deaf.goto(`/?room=${room}`);
  await hearing.goto(`/?room=${room}`);

  await expect(deaf.locator('#room')).toHaveValue(room);
  await expect(hearing.locator('#room')).toHaveValue(room);

  await deaf.getByRole('button', { name: 'Join as Deaf signer' }).click();
  await hearing.getByRole('button', { name: 'Join as Hearing speaker' }).click();

  await expect(deaf.locator('#connectionState')).toHaveText('connected', { timeout: 20_000 });
  await expect(hearing.locator('#connectionState')).toHaveText('connected', { timeout: 20_000 });

  await hearing.locator('#messageInput').fill('hello from hearing');
  await hearing.locator('#sendMessage').click();
  await expect(deaf.locator('#messages')).toContainText('hello from hearing');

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

  await context.close();
});
