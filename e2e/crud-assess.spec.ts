import { test, expect } from '@playwright/test';
import { crudGuard, signInStaff, ui } from './crud-helpers';

/**
 * Assessments CRUD: scores, behavior records, and the monthly remark.
 *
 * Records are created with today's date, and the page's Month filter is then
 * set to the current month — seed scores all live in May/June 2026, so the
 * filtered list contains exactly the rows these tests created.
 */

const monthLabel = () => new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

test.describe('CRUD: assessments', () => {
  crudGuard();

  test.beforeEach(async ({ page }) => {
    await signInStaff(page);
    await page.goto('/assessments'); // defaults to the first seeded student
  });

  test('score: create, edit, delete', async ({ page }) => {
    const k = ui(page);

    // The Scores tab opens on the whole-class sheet; single records live in the other view.
    await page.getByRole('button', { name: 'One student' }).click();
    await page.getByRole('button', { name: 'Add score' }).click();
    await k.dlg.locator('.m-dialog__body input[type="number"]').fill('8.5');
    await k.pickSel('Assessment type', 'Giữa kỳ');
    let post = k.posted('/assessments');
    await k.submit().click(); // "Save" — disabled until a score is typed
    await post;

    await k.on(page).pickSel('Month', monthLabel());
    const row = page.locator('.lrow', { hasText: 'Giữa kỳ' });
    await expect(row).toHaveCount(1);
    await expect(row.locator('.mchip', { hasText: '8.5' })).toBeVisible();

    await row.getByRole('button', { name: 'Edit' }).click();
    await k.dlg.locator('.m-dialog__body input[type="number"]').fill('9');
    post = k.posted('/assessments');
    await k.submit().click();
    await post;
    await expect(row.locator('.mchip', { hasText: '9' })).toBeVisible();

    // Score deletes confirm with a generic "Delete? / Confirm" dialog.
    await row.getByRole('button', { name: 'Delete' }).click();
    post = k.posted('/assessments');
    await k.dlgOf('Delete').getByRole('button', { name: 'Confirm' }).click();
    await post;
    await expect(row).toHaveCount(0);
  });

  test('whole class: pick a unit card, then type, paste, correct and delete scores', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const k = ui(page);
    const stamp = Date.now();
    const book = `E2E sheet book ${stamp}`;
    const cls = `E2E sheet class ${stamp}`;
    // Stamped, so units left behind by a failed run cannot match this run's cards.
    const alpha = `E2E Alpha ${stamp}`;
    const beta = `E2E Beta ${stamp}`;
    const score = (name: string) => page.getByLabel(`Score for ${name}`, { exact: true });
    const row = (name: string) => page.locator('.assess-class__table tbody tr', { hasText: name });
    const savedRows = page.locator('.assess-class__status', { hasText: /^Saved$/ });

    // A Khối 9 book with two units, and a Khối 9 class: the cards come from the grade alone.
    await page.goto('/vocabulary');
    await page.getByRole('button', { name: 'New curriculum' }).click();
    await k.textIn('Name').fill(book);
    await k.pickSel('Grade', 'Khối 9');
    let made = k.posted('/vocabulary');
    await k.submit().click();
    await made;
    await page.getByText(book, { exact: false }).click();
    for (const name of [alpha, beta]) {
      await page.getByRole('button', { name: 'Add unit' }).click();
      await k.textIn('Unit name').fill(name);
      made = k.posted('/vocabulary');
      await k.submit().click();
      await made;
      await expect(page.locator('.lrow', { hasText: name })).toBeVisible();
    }
    await page.goto('/classes');
    await page.getByRole('button', { name: 'New class' }).click();
    await k.textIn('Class name').fill(cls);
    await k.pickSel('Grade', 'Khối 9');
    await k.pickSel('Level', 'Cơ bản');
    for (const name of ['Leo Park', 'Mia Chen', 'Ada Rivera']) {
      await k.dlg.getByRole('button', { name }).click();
    }
    made = k.posted('/classes');
    await k.dlg.getByRole('button', { name: 'Save class' }).click();
    await made;

    const card = (name: string) => page.locator('.assess-units').getByRole('button', { name });
    const openSheet = async () => {
      await page.goto('/assessments');
      await k.on(page).pickSel('Class', cls);
    };
    await openSheet();
    await expect(card(alpha)).toHaveAttribute('aria-pressed', 'true');
    await card(beta).click();
    await expect(card(beta)).toHaveAttribute('aria-pressed', 'true');
    await expect(card(beta)).toContainText('No tests');

    // Two vocabulary tests and a grammar one. The newest opens by itself and starts blank.
    const picker = page.locator('.assess-tests');
    const testTab = (kind: 'Vocabulary' | 'Grammar', name: string) =>
      picker.getByRole('group', { name: kind }).getByRole('button', { name });
    const addTest = async (kind: 'vocabulary' | 'grammar') => {
      await picker.getByRole('button', { name: `Add ${kind} test` }).click();
      const saved = k.posted('/assessments');
      await k.dlg.getByRole('button', { name: 'Save', exact: true }).click();
      await saved;
      await expect(k.dlg).toHaveCount(0);
    };
    await addTest('vocabulary');
    await addTest('grammar');
    await addTest('vocabulary');
    await expect(card(beta)).toContainText('3 tests');
    const vocab2 = testTab('Vocabulary', 'Test 2');
    await expect(vocab2).toHaveAttribute('aria-pressed', 'true');
    await expect(vocab2).toContainText('0/3');

    // Enter walks down the list, whatever order the roster comes in; a decimal comma is a decimal.
    const boxes = page.locator('.assess-class__table [data-score]');
    await boxes.nth(0).fill('8,5');
    await boxes.nth(0).press('Enter');
    await expect(boxes.nth(1)).toBeFocused();
    // Nothing to press: the score saves itself.
    await expect(savedRows).toHaveCount(1);
    // Out of 20 questions; the scores that follow start with the same count.
    const counts = page.locator('.assess-class__table [data-questions]');
    await counts.nth(0).fill('20');
    await expect(vocab2).toContainText('1/3');
    await expect(savedRows).toHaveCount(1);

    // Out of range is flagged on its row and is not saved.
    await boxes.nth(1).fill('11');
    await expect(page.getByText('Use 0 to 10')).toBeVisible();

    // Paste a spreadsheet column from the second row down.
    await boxes.nth(1).evaluate((el) => {
      const data = new DataTransfer();
      data.setData('text', '4\n9\n');
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    await expect(savedRows).toHaveCount(3);

    // Saved for real: the class opens on the unit and test being marked.
    await openSheet();
    await expect(card(beta)).toHaveAttribute('aria-pressed', 'true');
    await expect(vocab2).toContainText('3/3');
    await expect(boxes.nth(0)).toHaveValue('8.5');
    for (let i = 0; i < 3; i++) await expect(counts.nth(i)).toHaveValue('20');

    // Hide a student: gone from the list and the count, kept after a reload, then brought back.
    let post = k.posted('/assessments');
    await page.getByRole('button', { name: 'Hide Mia Chen' }).click();
    await post;
    await expect(row('Mia Chen')).toHaveCount(0);
    await expect(vocab2).toContainText('2/2');
    await openSheet();
    await expect(row('Mia Chen')).toHaveCount(0);
    post = k.posted('/assessments');
    await page.getByRole('button', { name: 'Show Mia Chen again' }).click();
    await post;
    await expect(row('Mia Chen')).toHaveCount(1);
    await expect(vocab2).toContainText('3/3');
    // The other tests are untouched, and the averages show all three.
    await testTab('Grammar', 'Test 1').click();
    await expect(boxes.nth(0)).toHaveValue('');
    await boxes.nth(0).fill('6');
    await expect(testTab('Grammar', 'Test 1')).toContainText('1/3');
    await expect(savedRows).toHaveCount(1);
    await boxes.nth(0).fill('');
    await boxes.nth(1).focus();
    await expect(testTab('Grammar', 'Test 1')).toContainText('0/3');
    await picker.getByRole('button', { name: 'Unit average' }).click();
    await expect(page.locator('.assess-averages')).toContainText('8.5');
    await vocab2.click();

    // Reorder: with the arrows, then by dragging the last row to the top. Kept after a reload.
    const names = page.locator('.assess-class__name');
    const before = await names.allTextContents();
    post = k.posted('/assessments');
    await page.getByRole('button', { name: `Move ${before[0]} down` }).click();
    await post;
    await expect(names).toHaveText([before[1]!, before[0]!, before[2]!]);
    const grip = (await page.locator('.assess-class__grip').nth(2).boundingBox())!;
    const top = (await names.nth(0).boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2, top.y - 4, { steps: 8 });
    post = k.posted('/assessments');
    await page.mouse.up();
    await post;
    await expect(names).toHaveText([before[2]!, before[1]!, before[0]!]);
    await openSheet();
    await expect(names).toHaveText([before[2]!, before[1]!, before[0]!]);

    // A unit with scores cannot be deleted.
    await page.goto('/vocabulary');
    await page.getByText(book, { exact: false }).click();
    await page.locator('.lrow', { hasText: beta }).getByRole('button', { name: 'Delete' }).click();
    await k.confirmDanger('Delete this unit?').click();
    await expect(page.getByText('This unit has test scores', { exact: false })).toBeVisible();
    await openSheet();

    // Correct one in place, with a note.
    await score('Mia Chen').fill('7');
    await page.getByLabel('Notes for Mia Chen').fill('E2E class note');
    await expect(row('Mia Chen').getByText('Not saved yet')).toBeVisible();
    await expect(row('Mia Chen').getByText('Saved', { exact: true })).toBeVisible();

    // A half-typed decimal survives its own save.
    await score('Mia Chen').fill('6.');
    await expect(row('Mia Chen').getByText('Saved', { exact: true })).toBeVisible();
    await expect(score('Mia Chen')).toHaveValue('6.');

    // Leaving waits for the save, with no question asked.
    await score('Mia Chen').fill('6.5');
    await page.locator('.sb__item', { hasText: 'Rankings' }).click();
    await page.waitForURL(/\/rankings/);
    await openSheet();
    await expect(score('Mia Chen')).toHaveValue('6.5');

    // What cannot be saved is asked about, and survives a look at the other view.
    await score('Mia Chen').fill('11');
    await page.getByRole('button', { name: 'One student' }).click();
    await page.getByRole('button', { name: 'Whole class' }).click();
    await expect(score('Mia Chen')).toHaveValue('11');
    await page.locator('.sb__item', { hasText: 'Rankings' }).click();
    await k.dlgOf('Leave without saving?').getByRole('button', { name: 'Cancel' }).click();
    await expect(score('Mia Chen')).toHaveValue('11');

    // Clearing a score deletes it, once its row is left.
    await page.getByLabel('Notes for Mia Chen').fill('');
    for (let i = 0; i < 3; i++) await boxes.nth(i).fill('');
    // Rows already left may still be saving, so one to three of them can say it.
    await expect(page.getByText('Will be deleted').first()).toBeVisible();
    await boxes.nth(2).blur();
    await expect(vocab2).toContainText('0/3');

    // A score added for one student can be put in a test: it takes the test's class and shows here.
    await page.getByRole('button', { name: 'One student' }).click();
    await k.on(page).pickSel('Student', 'Mia Chen');
    await page.getByRole('button', { name: 'Add score' }).click();
    await k.dlg.locator('.m-dialog__body input[type="number"]').fill('5');
    post = k.posted('/assessments');
    await k.submit().click();
    await post;
    const loose = page.locator('.lrow').filter({ has: page.locator('.mchip', { hasText: /^5$/ }) });
    await loose.first().getByRole('button', { name: 'Edit' }).click();
    await k.dlg.getByRole('combobox').first().click();
    await page.getByRole('option', { name: /^Unit \d+ · Vocabulary · Test 2/ }).click();
    await expect(k.dlg.getByText('The class and date come from the test.')).toBeVisible();
    post = k.posted('/assessments');
    await k.submit().click();
    await post;
    await openSheet();
    await expect(vocab2).toContainText('1/3');
    await expect(score('Mia Chen')).toHaveValue('5');

    // Rename the test, then delete it: only that one goes.
    await page.getByRole('button', { name: 'Edit test' }).click();
    await k.textIn('Test name').fill('E2E quiz');
    post = k.posted('/assessments');
    await k.dlg.getByRole('button', { name: 'Save', exact: true }).click();
    await post;
    await expect(testTab('Vocabulary', 'E2E quiz')).toHaveCount(1);
    await page.getByRole('button', { name: 'Edit test' }).click();
    await k.dlg.getByRole('button', { name: 'Delete', exact: true }).click();
    post = k.posted('/assessments');
    await k.confirmDanger('Delete this test?').click();
    await post;
    await expect(card(beta)).toContainText('2 tests');

    // Clean up: the class, then the book and its units.
    await page.goto('/classes');
    await page
      .locator('.mochi-card', { hasText: cls })
      .getByRole('button', { name: 'Delete' })
      .click();
    made = k.posted('/classes');
    await k.confirmDanger('Delete class?').click();
    await made;
    await page.goto('/vocabulary');
    await page
      .locator('span.m-row', { hasText: book })
      .getByRole('button', { name: 'Edit' })
      .click();
    await k.dlg.getByRole('button', { name: 'Delete', exact: true }).click();
    made = k.posted('/vocabulary');
    await k.confirmDanger('Delete this curriculum?').click();
    await made;
  });

  test('every tab is the same width', async ({ page }) => {
    // Wider than the --layout-xl rail, where a capped tab differs from a full-bleed one.
    await page.setViewportSize({ width: 1920, height: 900 });
    const widths: number[] = [];
    for (const name of ['Scores', 'Attitude & behavior', 'Monthly report']) {
      const tab = page.getByRole('tab', { name });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      widths.push(await page.locator('.assess-page').evaluate((el) => el.clientWidth));
    }
    expect(new Set(widths).size).toBe(1);
  });

  test('behavior record: create, delete', async ({ page }) => {
    const k = ui(page);
    await page.getByRole('tab', { name: 'Attitude & behavior' }).click();

    // Defaults (the first active type, "Late" after a reset, and today's date) are a valid record as-is.
    await page.getByRole('button', { name: 'Log behavior' }).click();
    await k.textIn('Notes').fill('E2E behavior note');
    let post = k.posted('/assessments');
    await k.submit().click();
    await post;

    await k.on(page).pickSel('Month', monthLabel());
    const row = page.locator('.lrow', { hasText: 'E2E behavior note' });
    await expect(row).toBeVisible();

    // Edit: flip the type from the default "Late" to "Did not review old lesson".
    await row.getByRole('button', { name: 'Edit' }).click();
    await k.pickSel('Type', 'Did not review old lesson');
    post = k.posted('/assessments');
    await k.submit().click();
    await post;
    await expect(row.getByText('Did not review old lesson')).toBeVisible();

    // And again to "Praise", the one positive type.
    await row.getByRole('button', { name: 'Edit' }).click();
    await k.pickSel('Type', 'Praise');
    post = k.posted('/assessments');
    await k.submit().click();
    await post;
    await expect(row.getByText('Praise')).toBeVisible();

    await row.getByRole('button', { name: 'Delete' }).click();
    post = k.posted('/assessments');
    await k.dlgOf('Delete').getByRole('button', { name: 'Confirm' }).click();
    await post;
    await expect(row).toHaveCount(0);
  });

  test('monthly remark: rate all criteria, save report, delete', async ({ page }) => {
    const k = ui(page);
    await page.getByRole('tab', { name: 'Monthly report' }).click();
    const card = page.locator('.mochi-card', {
      has: page.getByRole('heading', { name: 'Monthly remark' }),
    });

    // "Save report" stays disabled until every active criterion has a rating —
    // the seed migration ships four criteria.
    await expect(card.getByRole('button', { name: '4', exact: true })).toHaveCount(4);
    for (const star of await card.getByRole('button', { name: '4', exact: true }).all()) {
      await star.click();
    }
    await card.locator('textarea.mochi-input').fill('E2E monthly comment');
    let post = k.posted('/assessments');
    await card.getByRole('button', { name: 'Save report' }).click();
    await post;
    await expect(card.locator('a', { hasText: 'Print report' })).toBeVisible();

    // Second save is an update (upsert on student+month): tweak the comment.
    await card.locator('textarea.mochi-input').fill('E2E monthly comment v2');
    post = k.posted('/assessments');
    await card.getByRole('button', { name: 'Save report' }).click();
    await post;
    await expect(card.locator('textarea.mochi-input')).toHaveValue('E2E monthly comment v2');

    await card.getByRole('button', { name: 'Delete' }).click();
    post = k.posted('/assessments');
    await k.dlgOf('Delete').getByRole('button', { name: 'Confirm' }).click();
    await post;
    await expect(card.locator('a', { hasText: 'Print report' })).toHaveCount(0);
  });

  /**
   * The garden block on the monthly report. Read-only — it has no write path of its own — so
   * what is worth pinning down is that it fetches the pair actually on screen and refetches when
   * either half of that pair changes. Both are the kind of thing a stale-key bug breaks silently.
   */
  test('garden progress: loads for the shown student and month, and refetches on change', async ({
    page,
  }) => {
    const k = ui(page);
    /**
     * Resolves on the GET for one student's month summary.
     *
     * `/garden-month`, not `/api/garden/month/:id` — /api/* is bearer-only and 401s a browser.
     * Single-fetch appends `.data` to the path a `useFetcher().load` asks for. The `r.ok()` here
     * is the whole point of the assertion: the first version of this card pointed at /api/* and
     * every call came back 401, which the card's degrade-to-null branch hid completely.
     */
    const monthLoad = (studentId?: string) =>
      page.waitForResponse((r) => {
        const u = new URL(r.url());
        return (
          r.request().method() === 'GET' &&
          u.pathname.startsWith('/garden-month') &&
          (!studentId || u.searchParams.get('student') === studentId) &&
          r.ok()
        );
      });

    // Local-time month, not toISOString().slice(0,7) (always UTC) — the app's own "current
    // month" default is local-time by design (shared/logic/dates.ts's iso()), and near a
    // UTC/local day-boundary crossing (this app's audience is ICT, UTC+7) toISOString() can
    // name the WRONG month, exactly the class of bug already fixed once for the dashboard's
    // "today" (see the dashboard-today-is-utc fix). Match the style already used for this in
    // crud-calendar-drag.spec.ts / crud-core.spec.ts rather than reaching for shared/.
    const now = new Date();
    const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    // The screen opens on the first seeded student, so the first fetch must be Leo's.
    let load = monthLoad('s1');
    await page.getByRole('tab', { name: 'Monthly report' }).click();
    // The month it asked for is the one the report is showing — the current month by default,
    // since the Month filter starts cleared.
    expect(new URL((await load).url()).searchParams.get('month')).toBe(thisMonth);

    const card = page.locator('.mochi-card', {
      has: page.getByRole('heading', { name: 'Vocabulary garden' }),
    });
    await expect(card).toBeVisible();
    // Six tiles, and every one carries a number rather than the em-dash placeholder that shows
    // while the fetch is still in flight.
    const tiles = card.locator('.statcard__num');
    await expect(tiles).toHaveCount(6);
    for (const n of await tiles.allTextContents()) expect(n).toMatch(/^\d+$/);

    // A different student is a different summary: switching to Mia refetches under her id.
    load = monthLoad('s2');
    await k.on(page).pickSel('Student', 'Mia Chen');
    expect(new URL((await load).url()).searchParams.get('month')).toBe(thisMonth);
    await expect(tiles).toHaveCount(6);

    // So is a different month. Seed scores live in May/June 2026, so that month is in the picker.
    load = monthLoad('s2');
    await k.on(page).pickSel('Month', 'June 2026');
    expect(new URL((await load).url()).searchParams.get('month')).toBe('2026-06');
    await expect(tiles).toHaveCount(6);
  });

  test('report roster: coverage counter, status badges, row click switches student', async ({
    page,
  }) => {
    const k = ui(page);
    await page.getByRole('tab', { name: 'Monthly report' }).click();

    const roster = page.locator('.mochi-card', {
      has: page.getByRole('heading', { name: 'Students', exact: true }),
    });
    await expect(roster).toBeVisible();
    // Coverage header always reads n/m — n depends on rows other tests may have left behind.
    await expect(roster.getByText(/\d+\/\d+ reports written/)).toBeVisible();
    // Four seeded students, one row each (default class filter is "All classes").
    await expect(roster.locator('.assess-report__roster-row')).toHaveCount(4);

    // Clicking a roster row drives the same state as the Student dropdown: the remark form
    // re-keys to the clicked student, so its print link now carries her id.
    await roster.locator('.assess-report__roster-row', { hasText: 'Mia Chen' }).click();
    const card = page.locator('.mochi-card', {
      has: page.getByRole('heading', { name: 'Monthly remark' }),
    });

    // Writing a report flips the badge to Written and bumps the counter by one.
    const before = await roster.getByText(/\d+\/\d+ reports written/).textContent();
    const beforeN = Number(before!.match(/(\d+)\//)![1]);
    for (const star of await card.getByRole('button', { name: '5', exact: true }).all()) {
      await star.click();
    }
    let post = k.posted('/assessments');
    await card.getByRole('button', { name: 'Save report' }).click();
    await post;
    await expect(card.locator('a', { hasText: 'Print report' })).toHaveAttribute(
      'href',
      /\/s2\/report$/,
    );
    const miaRow = roster.locator('.assess-report__roster-row', { hasText: 'Mia Chen' });
    // `exact` on every status assertion in this test: the badge reads "Written" once a report
    // exists and "Not written" before, and getByText is a case-insensitive SUBSTRING match — so
    // the bare 'Written' matched BOTH. It made this line pass vacuously and the toHaveCount(0)
    // after the delete impossible to satisfy, because the row correctly said "Not written".
    await expect(miaRow.getByText('Written', { exact: true })).toBeVisible();
    // Zalo is disabled in the test env, so a Sent badge can never appear here.
    await expect(miaRow.getByText('Sent')).toHaveCount(0);
    await expect(roster.getByText(`${beforeN + 1}/`)).toBeVisible();

    // Clean up the row this test created.
    post = k.posted('/assessments');
    await card.getByRole('button', { name: 'Delete' }).click();
    await k.dlgOf('Delete').getByRole('button', { name: 'Confirm' }).click();
    await post;
    await expect(miaRow.getByText('Written', { exact: true })).toHaveCount(0);
    await expect(miaRow.getByText('Not written', { exact: true })).toBeVisible();
  });

  test('report slip: prints real attendance and per-class scores for a seeded month', async ({
    page,
  }) => {
    // June 2026 is the seeded month: attendance rows exist only for 2026-06-22 (s1 present in
    // Biology 9A), and s1 has June scores in c1 and c3. Navigate the document route directly.
    await page.goto('/assessments/2026-06/s1/report');
    await expect(page.getByRole('heading', { name: 'MONTHLY STUDENT REPORT' })).toBeVisible();

    // Attendance section: the real roll, per class.
    await expect(page.getByText('Attendance', { exact: true })).toBeVisible();
    await expect(page.locator('.rslip__table', { hasText: 'Biology 9A' }).first()).toBeVisible();

    // Per-class scores: Biology 9A (7.5, 8.5 -> 8) and World Lit (8) both print.
    await expect(page.getByText('Scores by class')).toBeVisible();
    // A CELL whose text starts with the class name: plain getByText('World Lit') also matched the
    // header's "Biology 9A · World Lit" class list, and a cell carries the subject suffix
    // ("World Lit · English"), so anchor the match instead of spelling the subject out.
    await expect(page.getByRole('cell', { name: /^World Lit/ })).toBeVisible();

    // No vocab assignments are seeded for June, so the homework section stays off the slip.
    await expect(page.getByText('Vocabulary homework')).toHaveCount(0);
  });
});
