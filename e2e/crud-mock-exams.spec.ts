import { test, expect } from '@playwright/test';
import { crudGuard, signInStaff, ui } from './crud-helpers';

/**
 * Mock exams end to end: a throwaway class, one exam, a score and a comment, the printed report in
 * both shapes, then everything deleted again.
 */
test.describe('CRUD: mock exams', () => {
  crudGuard();

  test('exam: create, score and comment, report, rename, delete', async ({ page }) => {
    const k = ui(page);
    const cls = `E2E mock class ${Date.now()}`;
    await signInStaff(page);
    await page.goto('/classes');
    await page.getByRole('button', { name: 'New class' }).click();
    await k.textIn('Class name').fill(cls);
    await k.pickSel('Grade', 'Khối 9');
    await k.pickSel('Level', 'Cơ bản');
    await k.dlg.getByRole('button', { name: 'Leo Park' }).click();
    await k.dlg.getByRole('button', { name: 'Mia Chen' }).click();
    let post = k.posted('/classes');
    await k.dlg.getByRole('button', { name: 'Save class' }).click();
    await post;

    await page.goto('/mock-exams');
    await k.on(page).pickSel('Class', cls);
    await expect(page.getByText('No mock exams for this class yet')).toBeVisible();
    await page.getByRole('button', { name: 'Add mock exam' }).click();
    await expect(k.textIn('Exam name')).toHaveValue('Mock exam 1');
    post = k.posted('/mock-exams');
    await k.submit().click();
    await post;

    const save = page.getByRole('button', { name: 'Save scores' });
    await page.getByLabel('Leo Park, Score').fill('11');
    await expect(save).toBeDisabled();
    await page.getByLabel('Leo Park, Score').fill('7,5');
    await page.getByLabel('Leo Park, Comment').fill('E2E mock comment');
    await page.getByLabel('Mia Chen, Score').fill('9');
    post = k.posted('/mock-exams');
    await save.click();
    await post;
    await expect(page.getByText('All changes saved')).toBeVisible();

    // The report: Leo is second, and Mia's name is nowhere in the page, source included.
    const href = await page.getByRole('link', { name: 'Report for Leo Park' }).getAttribute('href');
    await page.goto(href!);
    await expect(page.locator('.nr__who')).toContainText(`Leo Park · ${cls} · Mock exam 1 ·`);
    await expect(page.locator('.nr__rank--me')).toContainText('Leo Park');
    await expect(page.locator('.nr__rank--me')).toContainText('2');
    await expect(page.locator('.nr')).toContainText('E2E mock comment');
    expect(await page.content()).not.toContain('Mia Chen');
    await page.getByRole('button', { name: 'Tall, for phones' }).click();
    await expect(page.locator('.nr--tall')).toBeVisible();
    await page.getByRole('button', { name: 'Two columns' }).click();
    await expect(page.locator('.nr--wide')).toBeVisible();

    await page.goto('/mock-exams');
    await k.on(page).pickSel('Class', cls);
    await page.getByRole('button', { name: 'Edit Mock exam 1' }).click();
    await k.textIn('Exam name').fill('E2E renamed');
    post = k.posted('/mock-exams');
    await k.submit().click();
    await post;
    await page.getByRole('button', { name: 'Edit E2E renamed' }).click();
    await k.dlg.getByRole('button', { name: 'Delete', exact: true }).click();
    post = k.posted('/mock-exams');
    await k.confirmDanger('Delete this mock exam?').click();
    await post;
    await expect(page.getByText('No mock exams for this class yet')).toBeVisible();

    await page.goto('/classes');
    await page
      .locator('.mochi-card', { hasText: cls })
      .getByRole('button', { name: 'Delete' })
      .click();
    post = k.posted('/classes');
    await k.confirmDanger('Delete class?').click();
    await post;
  });
});
