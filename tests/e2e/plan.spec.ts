import { test, expect } from '@playwright/test';

test.describe('Study Plan Problem Navigation & Controls', () => {
  const planId = 'sql-beginner';

  test('filtering and sorting controls update visible problems and counter', async ({ page }) => {
    await page.goto(`/#/plans/${planId}`);
    await expect(page.locator('#problem-list-container')).toBeVisible();

    const filterSel = page.locator('#plan-filter-sel');
    const sortSel = page.locator('#plan-sort-sel');
    const planCount = page.locator('#plan-count');

    await expect(filterSel).toBeVisible();
    await expect(sortSel).toBeVisible();

    const initialRows = page.locator('.row');
    const totalCount = await initialRows.count();
    expect(totalCount).toBeGreaterThan(0);
    await expect(planCount).toContainText(`${totalCount} Problems`);

    // 1. Filter by Easy difficulty
    await filterSel.selectOption('easy');
    const easyRows = page.locator('.row');
    const easyCount = await easyRows.count();
    expect(easyCount).toBeGreaterThan(0);
    expect(easyCount).toBeLessThanOrEqual(totalCount);
    await expect(planCount).toContainText(`${easyCount} of ${totalCount} Problems`);

    for (let i = 0; i < easyCount; i++) {
      await expect(easyRows.nth(i).locator('.df')).toContainText('Easy');
    }

    // 2. Sort by Title ascending
    await sortSel.selectOption('title-asc');
    const firstAscTitle = (await page.locator('.row .t').first().innerText()).trim();
    const lastAscTitle = (await page.locator('.row .t').last().innerText()).trim();
    expect(firstAscTitle.localeCompare(lastAscTitle)).toBeLessThanOrEqual(0);

    // 3. Sort by Title descending
    await sortSel.selectOption('title-desc');
    const firstDescTitle = (await page.locator('.row .t').first().innerText()).trim();
    const lastDescTitle = (await page.locator('.row .t').last().innerText()).trim();
    expect(firstDescTitle.localeCompare(lastDescTitle)).toBeGreaterThanOrEqual(0);

    // 4. Reset filter to All
    await filterSel.selectOption('all');
    await expect(page.locator('.row')).toHaveCount(totalCount);
    await expect(planCount).toContainText(`${totalCount} Problems`);
  });

  test('clicking a problem row opens the problem workbench in a new tab with prev/next chevrons', async ({
    page,
    context,
  }) => {
    await page.goto(`/#/plans/${planId}`);
    await expect(page.locator('#problem-list-container')).toBeVisible();

    const firstRow = page.locator('.row').first();
    const secondRow = page.locator('.row').nth(1);
    await expect(firstRow).toBeVisible();
    const targetTitle = (await firstRow.locator('.t').innerText()).trim();
    const secondTitle = (await secondRow.locator('.t').innerText()).trim();
    const targetPid = await firstRow.getAttribute('data-pid');
    expect(targetPid).not.toBeNull();

    // Click problem row to open workbench in a new tab
    const [wbPage] = await Promise.all([
      context.waitForEvent('page'),
      firstRow.click(),
    ]);
    await wbPage.waitForLoadState();

    // Verify LeetCode-style frameless layout (zero sidebar) and shared header
    await expect(wbPage).toHaveURL(new RegExp(`#/problem/`));
    await expect(wbPage.locator('aside.side')).toHaveCount(0);
    await expect(wbPage.locator('#bento-workspace')).toBeVisible();
    await expect(wbPage.locator('#bento-left')).toContainText(targetTitle);
    await expect(wbPage.locator('#code-textarea')).toBeVisible();

    // Next chevron steps directly to the next study plan problem without leaving workbench
    await expect(wbPage.locator('#prev-problem-btn')).toBeDisabled();
    await expect(wbPage.locator('#next-problem-btn')).toBeEnabled();
    await wbPage.locator('#next-problem-btn').click();
    await expect(wbPage.locator('#bento-left')).toContainText(secondTitle);

    // Logo navigates to Home (#/dashboard)
    await wbPage.locator('#workbench-home-btn').click();
    await expect(wbPage).toHaveURL(/#\/dashboard/);
    await wbPage.close();
  });

  test('filter state persists when opening a workbench tab and reloading plan view', async ({
    page,
    context,
  }) => {
    await page.goto(`/#/plans/${planId}`);
    await expect(page.locator('#problem-list-container')).toBeVisible();

    const filterSel = page.locator('#plan-filter-sel');
    await expect(filterSel).toBeVisible();

    const initialTotal = await page.locator('.row').count();
    expect(initialTotal).toBeGreaterThan(0);

    // 1. Filter by Easy
    await filterSel.selectOption('easy');
    const easyCount = await page.locator('.row').count();
    expect(easyCount).toBeGreaterThan(0);
    expect(easyCount).toBeLessThanOrEqual(initialTotal);

    // 2. Click first problem to spawn workbench in new tab
    const firstRow = page.locator('.row').first();
    const [wbPage] = await Promise.all([
      context.waitForEvent('page'),
      firstRow.click(),
    ]);
    await wbPage.waitForLoadState();
    await expect(wbPage.locator('#bento-workspace')).toBeVisible();
    await wbPage.close();

    // 3. Reload plan tab and verify 'easy' filter persisted in localStorage
    await page.reload();
    await expect(page.locator('#problem-list-container')).toBeVisible();

    const restoredFilterSel = page.locator('#plan-filter-sel');
    await expect(restoredFilterSel).toHaveValue('easy');

    // Rows and count should still reflect 'easy' filter
    const restoredRows = page.locator('.row');
    await expect(restoredRows).toHaveCount(easyCount);
    for (let i = 0; i < easyCount; i++) {
      await expect(restoredRows.nth(i).locator('.df')).toContainText('Easy');
    }

    // 4. Clean up: reset filter back to all
    await restoredFilterSel.selectOption('all');
    await expect(page.locator('.row')).toHaveCount(initialTotal);
  });
});
