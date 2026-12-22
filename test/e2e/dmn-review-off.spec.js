'use strict';

const { test, expect } = require('@playwright/test');
const { bootDmnDiffer, wireDiagnostics, defaultDmnParams, BASE_DMN } = require('./support/boot-differ');
const { EXPECTED_DEFAULT } = require('./support/diff-colors');

// FEAT-0047: the DMN twin of differ-review-off.spec.js.
const boot = (page, mr) => bootDmnDiffer(page, {
    params: defaultDmnParams({ reviewProfile: { all: { enabled: false }, 'labels.dmn-text': { level: 'hidden' } } }),
    fixtures: { xmlByRef: { 'base-sha': BASE_DMN, 'mr-sha': mr } }
});
const descriptionCell = (page) => page.locator('.rule-index[data-row-id="Rule_1"]').locator('xpath=..').locator('td.annotation');

async function expectNoReview(page) {
    await expect(page.locator('.finding-badge')).toHaveCount(0);
    await expect(page.locator('.review-navigator')).toBeHidden();
    await expect(page.locator('.review-notice:visible')).toHaveCount(0);
}

test.beforeEach(({ page }) => wireDiagnostics(page));

test('paints every change as Changed, without flags or notices, on both sides', async ({ page }) => {
    const head = BASE_DMN.replace('<description>small order</description>', '<description>a small order</description>')
        .replace('hitPolicy="FIRST"', 'hitPolicy="UNIQUE"');
    await boot(page, head);
    for (const side of ['head', 'base']) {
        if (side === 'base') {
            await page.getByRole('button', { name: 'Switch branch' }).click();
            await expect(page.locator('span', { hasText: 'Original · master' })).toBeVisible();
        }
        await expect(descriptionCell(page)).toHaveCSS('background-color', EXPECTED_DEFAULT.changedFill);
        await expect(page.locator('span.hit-policy-value')).toHaveCSS('background-color', EXPECTED_DEFAULT.changedFill);
        await expectNoReview(page);
    }
});

test('says nothing over a decision without changes', async ({ page }) => {
    await boot(page, BASE_DMN);
    await expect(descriptionCell(page)).toBeVisible();
    await expectNoReview(page);
});
