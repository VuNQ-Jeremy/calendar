import { test, expect, type Locator } from '@playwright/test';
import { crudGuard, expandAllNavSections, openConfigEntry, signInStaff, ui } from './crud-helpers';

/**
 * Class levels (trình độ) — the managed enum that pairs with a grade level to form the cohort a
 * class competes in on /rankings — and subjects (môn học). Their own file rather than growing
 * crud-config, matching the existing crud-config2 split. The seeded rows (Cơ bản / Nâng cao, and
 * the subjects derived from existing classes) are re-asserted by scripts/test-accounts.sql on
 * every reset and must be left alone: the class and rankings specs pick them from the class form.
 */

test.describe('CRUD: class levels and subjects', () => {
  crudGuard();

  test.beforeEach(async ({ page }) => {
    await signInStaff(page);
    await page.goto('/config');
  });

  test('subject: create, rename, deactivate, delete', async ({ page }) => {
    const k = ui(page);
    const name = `E2E subject ${Date.now()}`;
    const card = await openConfigEntry(page, 'Subjects');

    await card.getByRole('button', { name: 'Add subject' }).click();
    await k.dlgOf('Add subject').locator('input.mochi-input').fill(name);
    let post = k.posted('/config');
    await k.submit().click();
    await post;
    const row = (n: string) => card.locator('.lrow', { hasText: n });
    await expect(row(name)).toBeVisible();

    await row(name).getByRole('button', { name: 'Rename' }).click();
    await k.dlgOf('Rename').locator('input.mochi-input').fill(`${name} v2`);
    post = k.posted('/config');
    await k.submit().click();
    await post;
    await expect(row(`${name} v2`)).toBeVisible();

    await row(`${name} v2`).getByRole('button', { name: 'Deactivate' }).click();
    post = k.posted('/config');
    await k.dlgOf('Deactivate').getByRole('button', { name: 'Confirm' }).click();
    await post;
    await expect(row(`${name} v2`).getByText('Inactive')).toBeVisible();

    await row(`${name} v2`).getByRole('button', { name: 'Delete' }).click();
    await expect(k.confirmDanger('Delete subject?')).toBeVisible();
    // Escape answers the confirm only: the config modal under it stays open, nothing is deleted.
    await page.keyboard.press('Escape');
    await expect(k.dlgOf('Delete subject?')).toHaveCount(0);
    await expect(row(`${name} v2`)).toBeVisible();

    // Enter confirms, even though focus is still on the row's own Delete button.
    await row(`${name} v2`).getByRole('button', { name: 'Delete' }).click();
    await expect(k.confirmDanger('Delete subject?')).toBeVisible();
    post = k.posted('/config');
    await page.keyboard.press('Enter');
    await post;
    await expect(k.dlgOf('Delete subject?')).toHaveCount(0);
    await expect(row(`${name} v2`)).toHaveCount(0);

    // The subjects seeded from the existing classes must survive: the class form picks from them.
    await expect(row('Science')).toBeVisible();
  });

  test('class level: create, rename, deactivate, delete', async ({ page }) => {
    const k = ui(page);
    const name = `E2E clevel ${Date.now()}`;
    const card = await openConfigEntry(page, 'Class levels');

    await card.getByRole('button', { name: 'Add class level' }).click();
    await k.dlgOf('Add class level').locator('input.mochi-input').fill(name);
    let post = k.posted('/config');
    await k.submit().click();
    await post;
    const row = (n: string) => card.locator('.lrow', { hasText: n });
    await expect(row(name)).toBeVisible();

    await row(name).getByRole('button', { name: 'Rename' }).click();
    await k.dlgOf('Rename').locator('input.mochi-input').fill(`${name} v2`);
    post = k.posted('/config');
    await k.submit().click();
    await post;
    await expect(row(`${name} v2`)).toBeVisible();

    // Deactivate asks for confirmation; the badge flips to Inactive. A deactivated level stays
    // pickable only on classes that already point at it — see the class form's filter.
    await row(`${name} v2`).getByRole('button', { name: 'Deactivate' }).click();
    post = k.posted('/config');
    await k.dlgOf('Deactivate').getByRole('button', { name: 'Confirm' }).click();
    await post;
    await expect(row(`${name} v2`).getByText('Inactive')).toBeVisible();

    await row(`${name} v2`).getByRole('button', { name: 'Delete' }).click();
    post = k.posted('/config');
    await k.confirmDanger('Delete class level?').click();
    await post;
    await expect(row(`${name} v2`)).toHaveCount(0);

    // The seeded pair must survive: the class form requires a trình độ, so an empty table
    // would dead-end every later spec that creates a class.
    await expect(row('Cơ bản')).toBeVisible();
    await expect(row('Nâng cao')).toBeVisible();
  });
});

test.describe('CRUD: behavior types', () => {
  crudGuard();

  test('create, edit, reorder, log it, blocked delete, turn off, clean up', async ({ page }) => {
    const k = ui(page);
    const name = `E2E behavior ${Date.now()}`;
    const renamed = `${name} v2`;
    const note = `E2E note ${Date.now()}`;
    await signInStaff(page);
    await page.goto('/config');
    let card = await openConfigEntry(page, 'Behavior types');
    let current = name;
    const row = () => card.locator('.lrow', { hasText: current });
    const titles = () => card.locator('.lrow .lrow__title');
    // Through the menu, not page.goto: a full load would drop the route cache and hide a stale one.
    const viaSidebar = async (path: string) => {
      await expandAllNavSections(page);
      await page.locator(`.sb a[href="${path}"]`).click();
      await page.waitForURL((url) => url.pathname === path);
    };

    await card.getByRole('button', { name: 'Add behavior type' }).click();
    const form = k.on(k.dlgOf('Add behavior type').last());
    await form.textIn('Behavior name').fill(name);
    await form.textIn('Points').fill('-2.5');
    let post = k.posted('/config');
    await k.dlgOf('Add behavior type').last().getByRole('button', { name: 'Save' }).click();
    await post;
    await expect(row().getByText('-2.5')).toBeVisible();

    // Edit name and points through the dialog.
    await row().getByRole('button', { name: 'Edit' }).click();
    const editDlg = k.dlgOf('Edit behavior type').last();
    await k.on(editDlg).textIn('Behavior name').fill(renamed);
    await k.on(editDlg).textIn('Points').fill('-3.5');
    post = k.posted('/config');
    await editDlg.getByRole('button', { name: 'Save' }).click();
    await post;
    current = renamed;
    await expect(row().getByText('-3.5')).toBeVisible();

    // Drag the new row to second place. Second, not first: crud-assess relies on "Late" being the
    // first active type. Playwright's dragTo is flaky on a list that reorders mid-drag, so the
    // HTML5 events are dispatched with one shared DataTransfer, as in crud-config2.
    const fire = (l: Locator, type: 'dragstart' | 'dragover' | 'dragend') =>
      l.evaluate((el, t) => {
        const w = window as Window & { __dt?: DataTransfer };
        if (t === 'dragstart') w.__dt = new DataTransfer();
        el.dispatchEvent(
          new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: w.__dt }),
        );
      }, type);
    const before = await titles().allInnerTexts();
    const others = before.filter((x) => x !== renamed);
    const moved = [others[0], renamed, ...others.slice(1)];
    await fire(row(), 'dragstart');
    await expect(row()).toHaveClass(/is-dragging/); // React flushed dragId
    await fire(card.locator('.lrow').nth(1), 'dragover');
    await expect(titles()).toHaveText(moved);
    post = k.posted('/config');
    await fire(row(), 'dragend');
    await post;
    await page.reload();
    card = await openConfigEntry(page, 'Behavior types');
    await expect(titles()).toHaveText(moved); // persisted

    // Protected types offer no delete.
    const late = card.locator('.lrow').filter({ has: page.getByText('Late', { exact: true }) });
    await expect(late).toBeVisible();
    await expect(late.getByRole('button', { name: 'Delete' })).toHaveCount(0);

    // Log a record with it.
    await page.goto('/assessments');
    await page.getByRole('tab', { name: 'Attitude & behavior' }).click();
    await page.getByRole('button', { name: 'Log behavior' }).click();
    await k.pickSel('Type', renamed);
    await k.textIn('Notes').fill(note);
    post = k.posted('/assessments');
    await k.submit().click();
    await post;
    const rec = page.locator('.lrow', { hasText: note });
    await expect(rec.getByText(renamed)).toBeVisible();

    // Now it is used: no delete, but it can be turned off.
    await page.goto('/config');
    card = await openConfigEntry(page, 'Behavior types');
    await expect(row().getByRole('button', { name: 'Delete' })).toHaveCount(0);
    await row().getByRole('button', { name: 'Deactivate' }).click();
    post = k.posted('/config');
    await k.dlgOf('Deactivate').last().getByRole('button', { name: 'Confirm' }).click();
    await post;
    await expect(row().getByText('Inactive')).toBeVisible();

    // Clean up: the record first, then the type.
    await page.keyboard.press('Escape');
    await expect(k.dlg).toHaveCount(0);
    await viaSidebar('/assessments');
    await page.getByRole('tab', { name: 'Attitude & behavior' }).click();
    await rec.getByRole('button', { name: 'Delete' }).click();
    post = k.posted('/assessments');
    await k.dlgOf('Delete').getByRole('button', { name: 'Confirm' }).click();
    await post;
    // The type is unused again, and the cached /config page has to notice.
    await viaSidebar('/config');
    card = await openConfigEntry(page, 'Behavior types');
    await row().getByRole('button', { name: 'Delete' }).click();
    post = k.posted('/config');
    await k.confirmDanger('Delete behavior type?').click();
    await post;
    await expect(row()).toHaveCount(0);
  });
});
