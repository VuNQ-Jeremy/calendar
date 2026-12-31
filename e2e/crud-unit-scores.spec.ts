import { test, expect } from '@playwright/test';
import { crudGuard, signInStaff, ui } from './crud-helpers';

/**
 * Score entry by unit, end to end: a throwaway book, unit and class, one test, scores typed into the
 * grid, and the guard that keeps a unit with scores from being deleted.
 *
 * The grid is the one screen here that does NOT close or save optimistically, so assertions wait on
 * its own status line ("All scores saved") rather than only on the POST.
 */
test.describe('CRUD: unit scores', () => {
  crudGuard();

  test('the page is switched off: its old link opens Assessments', async ({ page }) => {
    await signInStaff(page);
    await page.goto('/unit-scores');
    await expect(page).toHaveURL(/\/assessments$/);
    await expect(page.locator('a[href="/unit-scores"]')).toHaveCount(0);
  });

  // Skipped while the page is switched off (see app/routes.ts). Run it again when the page returns.
  test.skip('test and scores: create, average, edit, guard, delete', async ({ page }) => {
    const k = ui(page);
    const stamp = Date.now();
    const book = `E2E scores book ${stamp}`;
    const cls = `E2E scores class ${stamp}`;
    await signInStaff(page);

    // A book with one unit.
    await page.goto('/vocabulary');
    await page.getByRole('button', { name: 'New curriculum' }).click();
    await k.textIn('Name').fill(book);
    let post = k.posted('/vocabulary');
    await k.submit().click();
    await post;
    await page.getByText(book, { exact: false }).click();
    await page.getByRole('button', { name: 'Add unit' }).click();
    await k.textIn('Unit name').fill('E2E Unit');
    post = k.posted('/vocabulary');
    await k.submit().click();
    await post;

    // A class that uses it, with one seeded student.
    await page.goto('/classes');
    await page.getByRole('button', { name: 'New class' }).click();
    await k.textIn('Class name').fill(cls);
    await k.pickSel('Grade', 'Khối 9');
    await k.pickSel('Level', 'Cơ bản');
    await k.dlg.getByRole('button', { name: book }).click();
    await k.dlg.getByRole('button', { name: 'Leo Park' }).click();
    post = k.posted('/classes');
    await k.dlg.getByRole('button', { name: 'Save class' }).click();
    await post;

    await page.goto('/unit-scores');
    await k.on(page).pickSel('Class', cls);
    await expect(page.getByText('No tests in this unit yet')).toBeVisible();

    await page.getByRole('button', { name: 'Add test' }).click();
    await expect(k.textIn('Test name')).toHaveValue('Test 1');
    post = k.posted('/unit-scores');
    await k.submit().click();
    await post;

    // Out of range is refused before any request; a comma is a decimal point.
    const vocab = page.getByLabel('Leo Park, Test 1, Vocabulary');
    const grammar = page.getByLabel('Leo Park, Test 1, Grammar');
    const save = page.getByRole('button', { name: 'Save scores' });
    await vocab.fill('11');
    await expect(page.getByText('Scores must be from 0 to 10')).toBeVisible();
    await expect(save).toBeDisabled();
    await vocab.fill('7,5');
    await grammar.fill('6.1');
    await expect(page.getByText('2 unsaved scores')).toBeVisible();
    post = k.posted('/unit-scores');
    await save.click();
    await post;
    await expect(page.getByText('All scores saved')).toBeVisible();

    // Saved for real, and the overall is the mean of the two halves.
    await page.reload();
    await expect(vocab).toHaveValue('7.5');
    await expect(page.locator('.us-grid tbody tr', { hasText: 'Leo Park' })).toContainText('6.8');

    // The month's report now prints by unit. `s1` is Leo Park in seed.sql.
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    await page.goto(`/assessments/${month}/s1/report`);
    await expect(page.getByRole('heading', { name: 'Unit 1: tests' })).toBeVisible();
    await expect(page.locator('.nr__rank--me')).toContainText('6.8');
    // A month with no unit scores keeps the original slip.
    await page.goto('/assessments/2026-06/s1/report');
    await expect(page.locator('.rslip__title')).toBeVisible();
    await page.goto('/unit-scores');
    await k.on(page).pickSel('Class', cls);

    // Clearing one half keeps the other.
    await vocab.fill('');
    post = k.posted('/unit-scores');
    await save.click();
    await post;
    await expect(page.getByText('All scores saved')).toBeVisible();
    await page.reload();
    await expect(vocab).toHaveValue('');
    await expect(grammar).toHaveValue('6.1');

    // A unit with scores cannot be deleted.
    await page.goto('/vocabulary');
    await page.getByText(book, { exact: false }).click();
    await page
      .locator('.lrow', { hasText: 'E2E Unit' })
      .getByRole('button', { name: 'Delete' })
      .click();
    await k.confirmDanger('Delete this unit?').click();
    await expect(page.getByText('This unit has test scores', { exact: false })).toBeVisible();

    // Clean up: the test, then the class, then the book and its unit.
    await page.goto('/unit-scores');
    await k.on(page).pickSel('Class', cls);
    await page.getByRole('button', { name: 'Edit Test 1' }).click();
    await k.dlg.getByRole('button', { name: 'Delete', exact: true }).click();
    post = k.posted('/unit-scores');
    await k.confirmDanger('Delete this test?').click();
    await post;
    await expect(page.getByText('No tests in this unit yet')).toBeVisible();

    await page.goto('/classes');
    await page
      .locator('.mochi-card', { hasText: cls })
      .getByRole('button', { name: 'Delete' })
      .click();
    post = k.posted('/classes');
    await k.confirmDanger('Delete class?').click();
    await post;
    await page.goto('/vocabulary');
    await page
      .locator('span.m-row', { hasText: book })
      .getByRole('button', { name: 'Edit' })
      .click();
    await k.dlg.getByRole('button', { name: 'Delete', exact: true }).click();
    post = k.posted('/vocabulary');
    await k.confirmDanger('Delete this curriculum?').click();
    await post;
  });
});
