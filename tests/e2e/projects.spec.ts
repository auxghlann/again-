import { test, expect } from '@playwright/test';

test.describe('Real-World Projects Multi-Step SQL Pipeline Workbench', () => {
  const projectId = 'ecommerce-sales-star-schema';
  let initialSubIds = new Set<string>();

  test.beforeEach(async ({ page, request }) => {
    try {
      const res = await request.get(`http://127.0.0.1:8000/api/projects/${projectId}/submissions`);
      if (res.ok()) {
        const data = await res.json();
        initialSubIds = new Set(data.map((s: { id: string }) => s.id));
      }
    } catch {
      // ignore if backend not reachable yet
    }

    await page.goto('/');
    await page.evaluate(() => {
      localStorage.clear();
    });
  });

  test.afterEach(async ({ request }) => {
    try {
      const res = await request.get(`http://127.0.0.1:8000/api/projects/${projectId}/submissions`);
      if (res.ok()) {
        const data = await res.json();
        for (const s of data) {
          if (!initialSubIds.has(s.id)) {
            await request.delete(`http://127.0.0.1:8000/api/projects/submissions/${s.id}`);
          }
        }
      }
    } catch {
      // ignore
    }
  });

  test('navigates via Projects sidebar tab, opens project workbench in new tab, steps through header circle stepper, and submits full 4-step pipeline', async ({
    page,
    context,
  }) => {
    // 1. Navigate to Projects tab under APPLY
    await page.goto('/');
    const projectsNav = page.locator('aside a[data-nav="projects"]');
    await expect(projectsNav).toBeVisible();
    await projectsNav.click();

    await expect(page).toHaveURL(/#\/projects/);
    await expect(page.locator('.topbar')).toContainText('Projects');

    // 2. Open flagship E-Commerce Retail Sales Star Schema project in a new workbench tab
    const projectCard = page.locator(`a[data-project-card="${projectId}"]`);
    await expect(projectCard).toBeVisible();
    const [wbPage] = await Promise.all([
      context.waitForEvent('page'),
      projectCard.click(),
    ]);
    await wbPage.waitForLoadState();

    await expect(wbPage).toHaveURL(new RegExp(`#/projects/${projectId}`));
    // Frameless LeetCode-style layout: zero sidebar, header circle stepper, no prev/next chevrons
    await expect(wbPage.locator('aside.side')).toHaveCount(0);
    await expect(wbPage.locator('#prev-problem-btn')).toHaveCount(0);
    await expect(wbPage.locator('#project-stepper button[data-editor-step]')).toHaveCount(5);

    // Verify nested bold+code markdown AND nested indented bullet lists render cleanly
    const specText = await wbPage.locator('#left-card-body').innerText();
    expect(specText).toContain('stg_customers');
    expect(specText).not.toContain('<code');
    await expect(wbPage.locator('#left-card-body strong code').first()).toContainText('stg_customers');
    await expect(wbPage.locator('#left-card-body ul > li > ul > li')).toHaveCount(5);

    // Verify MSSQL dialect shows live status dot and no redundant MSSQL settings button
    await wbPage.locator('#sql-dialect-select').selectOption('mssql');
    await expect(wbPage.locator('#mssql-config-btn')).toHaveCount(0);
    await expect(wbPage.locator('#mssql-status-dot')).toBeVisible();
    await wbPage.locator('#sql-dialect-select').selectOption('postgresql');

    // 3. Verify Raw Sources and Expected Output console tabs
    await expect(wbPage.locator('#console-card-body')).toContainText('raw_customers');
    await expect(wbPage.locator('#console-card-body')).toContainText('raw_orders');

    await wbPage.locator('button[data-ptab="expected"]').click();
    await expect(wbPage.locator('#console-card-body')).toContainText('stg_customers');
    await expect(wbPage.locator('#console-card-body')).toContainText('alice.tan@example.com');

    // Helper to replace active CodeMirror 6 content cleanly
    const setEditorSql = async (sql: string) => {
      const cmContent = wbPage.locator('#editor-mount .cm-content');
      await expect(cmContent).toBeVisible();
      await cmContent.click();
      await wbPage.keyboard.press('Control+a');
      await wbPage.keyboard.insertText(sql);
    };

    const step1Sql = `CREATE TABLE stg_customers (
    customer_id INT NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(120) NOT NULL,
    region VARCHAR(40) NOT NULL,
    signup_date DATE NOT NULL,
    updated_at TIMESTAMP NOT NULL
);
INSERT INTO stg_customers (customer_id, full_name, email, region, signup_date, updated_at)
SELECT customer_id, TRIM(full_name), LOWER(TRIM(email)), UPPER(TRIM(region)), CAST(signup_date AS DATE), updated_at
FROM raw_customers;`;

    const step2Sql = `CREATE TABLE stg_orders (
    order_id INT PRIMARY KEY,
    customer_id INT NOT NULL,
    order_date DATE NOT NULL,
    status VARCHAR(30) NOT NULL,
    gross_amount NUMERIC(10, 2) NOT NULL,
    discount_amount NUMERIC(10, 2) NOT NULL
);
INSERT INTO stg_orders (order_id, customer_id, order_date, status, gross_amount, discount_amount)
SELECT order_id, customer_id, CAST(order_date AS DATE), UPPER(TRIM(status)),
       gross_amount, COALESCE(discount_amount, 0.00)
FROM raw_orders;`;

    const step3Sql = `CREATE TABLE int_completed_orders (
    order_id INT PRIMARY KEY,
    customer_id INT NOT NULL,
    order_date DATE NOT NULL,
    gross_amount NUMERIC(10, 2) NOT NULL,
    discount_amount NUMERIC(10, 2) NOT NULL,
    net_amount NUMERIC(10, 2) NOT NULL
);
INSERT INTO int_completed_orders
SELECT order_id, customer_id, order_date, gross_amount, discount_amount, gross_amount - discount_amount
FROM stg_orders
WHERE status = 'COMPLETED';`;

    const step4Sql = `CREATE TABLE dim_customers (
    customer_id INT PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(120) NOT NULL,
    region VARCHAR(40) NOT NULL,
    signup_date DATE NOT NULL,
    lifetime_orders INT NOT NULL,
    lifetime_revenue NUMERIC(12, 2) NOT NULL,
    customer_tier VARCHAR(20) NOT NULL
);
INSERT INTO dim_customers
SELECT c.customer_id, c.full_name, c.email, c.region, c.signup_date,
       COUNT(o.order_id), COALESCE(SUM(o.net_amount), 0.00),
       CASE
           WHEN COALESCE(SUM(o.net_amount), 0.00) >= 500.00 THEN 'VIP'
           WHEN COALESCE(SUM(o.net_amount), 0.00) > 0.00 THEN 'Active'
           ELSE 'Prospect'
       END
FROM (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY updated_at DESC) AS rn
    FROM stg_customers
) c
LEFT JOIN int_completed_orders o ON c.customer_id = o.customer_id
WHERE c.rn = 1
GROUP BY c.customer_id, c.full_name, c.email, c.region, c.signup_date;`;

    const step5Sql = `CREATE TABLE fct_orders (
    order_id INT PRIMARY KEY,
    customer_id INT NOT NULL REFERENCES dim_customers(customer_id),
    region VARCHAR(40) NOT NULL,
    customer_tier VARCHAR(20) NOT NULL,
    order_date DATE NOT NULL,
    gross_amount NUMERIC(10, 2) NOT NULL,
    discount_amount NUMERIC(10, 2) NOT NULL,
    net_amount NUMERIC(10, 2) NOT NULL
);
INSERT INTO fct_orders
SELECT o.order_id, o.customer_id, d.region, d.customer_tier, o.order_date,
       o.gross_amount, o.discount_amount, o.net_amount
FROM int_completed_orders o
INNER JOIN dim_customers d ON o.customer_id = d.customer_id;`;

    // 4. Author Step 1 and click header Play Run button
    await setEditorSql(step1Sql);
    await wbPage.locator('#run-step-btn').click();
    await expect(wbPage.locator('#execution-status-pill')).toHaveText('READY', { timeout: 15000 });
    await expect(wbPage.locator('#pipeline-result-panel')).toContainText('Accepted');
    await expect(wbPage.locator('#project-steps-badge')).toContainText('1/5');
    // Step 1 circle turns emerald with check icon
    await expect(wbPage.locator('#project-stepper button[data-editor-step="1"]')).toHaveClass(/bg-emerald-600/);

    // 5. Author Steps 2..5 via header circle stepper and Submit full pipeline
    await wbPage.locator('#project-stepper button[data-editor-step="2"]').click();
    await setEditorSql(step2Sql);

    await wbPage.locator('#project-stepper button[data-editor-step="3"]').click();
    await setEditorSql(step3Sql);

    await wbPage.locator('#project-stepper button[data-editor-step="4"]').click();
    await setEditorSql(step4Sql);

    await wbPage.locator('#project-stepper button[data-editor-step="5"]').click();
    await setEditorSql(step5Sql);

    await wbPage.locator('#submit-pipeline-btn').click();
    await expect(wbPage.locator('#execution-status-pill')).toHaveText('READY', { timeout: 15000 });
    await expect(wbPage.locator('#pipeline-result-panel')).toContainText('Accepted');
    await expect(wbPage.locator('#project-steps-badge')).toContainText('5/5');

    // Logo navigates to Home (#/dashboard)
    await wbPage.locator('#workbench-home-btn').click();
    await expect(wbPage).toHaveURL(/#\/dashboard/);
    await wbPage.close();
  });

  test('heals stale shifted starter drafts in localStorage and exposes business domain filters without Data Warehousing', async ({
    page,
  }) => {
    // 1. Verify Real-World Projects catalog uses industry domains (no "Data Warehousing" anomaly)
    await page.goto('/#/projects');
    await expect(page.locator('#projects-chips button[data-chip="Data Warehousing"]')).toHaveCount(0);
    await expect(page.locator('#projects-chips button[data-chip="E-Commerce & Retail"]')).toBeVisible();
    await expect(page.locator('#projects-chips button[data-chip="Banking & Finance"]')).toBeVisible();
    await expect(page.locator('#projects-chips button[data-chip="SaaS & Subscriptions"]')).toBeVisible();

    await page.locator('#projects-chips button[data-chip="SaaS & Subscriptions"]').click();
    await expect(page.locator('a[data-project-card="saas-subscription-mrr-mart"]')).toBeVisible();
    await expect(page.locator('a[data-project-card="ecommerce-sales-star-schema"]')).toHaveCount(0);

    // 2. Seed shifted starter comments into localStorage (simulating legacy step-switch bug)
    await page.evaluate(() => {
      localStorage.setItem(
        'again_proj_ecommerce-sales-star-schema_ecommerce-sales-star-schema:step-1_postgresql',
        '-- Step 2: Define and populate stg_orders from raw_orders\n'
      );
      localStorage.setItem(
        'again_proj_ecommerce-sales-star-schema_ecommerce-sales-star-schema:step-2_postgresql',
        '-- Step 1: Define and populate stg_customers from raw_customers\n'
      );
      localStorage.setItem(
        'again_proj_ecommerce-sales-star-schema_ecommerce-sales-star-schema:step-3_postgresql',
        '-- Step 2: Define and populate stg_orders from raw_orders\n'
      );
      localStorage.setItem(
        'again_proj_ecommerce-sales-star-schema_ecommerce-sales-star-schema:step-4_postgresql',
        '-- Step 1: Define and populate stg_customers from raw_customers\n'
      );
    });

    // 3. Load workbench and verify every step displays its exact own starter comment
    await page.goto(`/#/projects/${projectId}`);
    await expect(page.locator('#editor-mount .cm-content')).toContainText('Step 1: Define and populate stg_customers');

    await page.locator('#project-stepper button[data-editor-step="2"]').click();
    await expect(page.locator('#editor-mount .cm-content')).toContainText('Step 2: Define and populate stg_orders');

    await page.locator('#project-stepper button[data-editor-step="3"]').click();
    await expect(page.locator('#editor-mount .cm-content')).toContainText('Step 3: Define and populate int_completed_orders');

    await page.locator('#project-stepper button[data-editor-step="4"]').click();
    await expect(page.locator('#editor-mount .cm-content')).toContainText('Step 4: Define and populate dim_customers');

    await page.locator('#project-stepper button[data-editor-step="5"]').click();
    await expect(page.locator('#editor-mount .cm-content')).toContainText('Step 5: Define and populate fct_orders');

    // 4. Browsing steps without editing should not persist default starter templates in localStorage
    const savedKeys = await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith('again_proj_ecommerce-sales-star-schema_'))
    );
    expect(savedKeys).toHaveLength(0);

    // 5. Verify mixed nested bullet + numbered list renders cleanly in Banking Step 4 (Risk Classification)
    await page.goto('/#/projects/retail-banking-ledger-mart');
    await page.locator('#project-stepper button[data-editor-step="4"]').click();
    await expect(page.locator('#left-card-body ul > li > ol > li')).toHaveCount(4);
  });
});
