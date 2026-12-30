import { test, expect } from '@playwright/test';
import { crudGuard, signInStaff, ui } from './crud-helpers';

/**
 * Team climb: the projector game reached from a deck's Battle dialog. It writes nothing to the
 * server, so the lifecycle here is the throwaway deck; the game is driven through one full question.
 */
test.describe('Team climb', () => {
  crudGuard();

  test('opens from the Battle dialog, plays a question, and returns to the deck', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const k = ui(page);
    const topic = `E2E Climb ${Date.now()}`;
    const words = ['whisker', 'burrow', 'nest', 'antler', 'talon'];

    await signInStaff(page);
    await page.goto('/vocabulary');
    await page.getByRole('button', { name: 'New topic' }).click();
    await page.getByLabel('Topic name').fill(topic);
    let post = k.posted('/vocabulary');
    await k.submit().click();
    await post;
    await page.locator('.mochi-card', { hasText: topic }).getByText(topic).click();
    await page.waitForURL(/\/vocabulary\/.+/);
    const topicPath = new URL(page.url()).pathname;
    for (const w of words) {
      await page.getByRole('button', { name: 'Add word' }).click();
      await k.textIn('Word').fill(w);
      await k.textIn('Meaning (Vietnamese)').fill(`nghĩa ${w}`);
      post = k.posted(topicPath);
      await k.submit().click();
      await post;
    }

    await page.getByRole('button', { name: 'Battle' }).click();
    await page.getByRole('button', { name: 'Team climb on the big screen' }).click();
    await page.waitForURL(/\/climb\/.+/);

    // The deck's own words are in play, and the meaning on screen names the right answer.
    await expect(page.getByText('đang dùng 5 trong 5 mục từ')).toBeVisible();
    await page.getByRole('button', { name: 'Bắt đầu' }).click();
    await page.locator('.lv1[data-a="ask"]').click();
    const meaning = (await page.locator('#q .txt').textContent())!.trim();
    const answer = words.find((w) => meaning === `nghĩa ${w}`)!;
    await page.locator('#q .opts button', { hasText: answer }).click();
    await expect(page.locator('#q .word')).toHaveText(answer);

    await page.goto(topicPath.replace('/vocabulary/', '/climb/'));
    await page.getByRole('button', { name: 'Về bộ từ vựng' }).first().click();
    await page.waitForURL((u) => u.pathname === topicPath);

    // ---- Cleanup. ----
    await page.goto('/vocabulary');
    await page
      .locator('.mochi-card', { hasText: topic })
      .getByRole('button', { name: 'Delete' })
      .click();
    post = k.posted('/vocabulary');
    await k.dlgOf('Delete topic').locator('.mochi-btn.is-danger').click();
    await post;
    await expect(page.locator('.mochi-card', { hasText: topic })).toHaveCount(0);
  });
});
