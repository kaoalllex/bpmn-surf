'use strict';

const { test, expect } = require('@playwright/test');
const { bootDmnDiffer, wireDiagnostics, defaultDmnParams, BASE_DMN } = require('./support/boot-differ');

// FEAT-0040: the DMN twin of differ-review-notices.spec.js.
const MINOR = 'rgb(180, 180, 209)';
const notice = (page) => page.locator('.review-notice');
const describedOnly = BASE_DMN.replace('<description>small order</description>', '<description>a small order</description>');
const boot = (page, mr, reviewProfile = {}) =>
    bootDmnDiffer(page, {
        params: defaultDmnParams({ reviewProfile }),
        fixtures: { xmlByRef: { 'base-sha': BASE_DMN, 'mr-sha': mr } }
    });
const descriptionCell = (page) => page.locator('.rule-index[data-row-id="Rule_1"]').locator('xpath=..').locator('td.annotation');

test.beforeEach(({ page }) => wireDiagnostics(page));

test('says no changes detected in the compared decision', async ({ page }) => {
    await boot(page, BASE_DMN);
    await expect(notice(page)).toHaveText('No changes detected in the compared decision');
});

test('says only minor changes for a rule description', async ({ page }) => {
    expect(describedOnly).not.toBe(BASE_DMN);
    await boot(page, describedOnly);
    await expect(notice(page)).toHaveText('Only minor changes (1)');
});

test('offers Show all for hidden changes', async ({ page }) => {
    await boot(page, describedOnly, { 'labels.dmn-text': { level: 'hidden' } });
    await expect(notice(page)).toHaveText('1 change hidden by your settings Show all');
    await expect(descriptionCell(page)).not.toHaveCSS('background-color', MINOR);

    await notice(page).getByRole('button', { name: 'Show all' }).click();
    await expect(notice(page)).toHaveText('Only minor changes (1)');
    await expect(descriptionCell(page)).toHaveCSS('background-color', MINOR);
});

test('leaves a hidden entry unpainted next to a shown description of its rule, on both sides', async ({ page }) => {
    const head = describedOnly.replace('<text>&lt; 100</text>', '<text>&lt; 77</text>');
    expect(head).not.toBe(describedOnly);
    await boot(page, head, { 'dmn.entry': { level: 'hidden' } });
    const entryCell = page.locator('[data-element-id="UnaryTests_1"]');
    const unpainted = 'rgba(0, 0, 0, 0)';
    for (const side of ['head', 'base']) {
        if (side === 'base') {
            await page.getByRole('button', { name: 'Switch branch' }).click();
            await expect(page.locator('span', { hasText: 'Original · master' })).toBeVisible();
        }
        await expect(descriptionCell(page)).toHaveCSS('background-color', MINOR);
        await expect(entryCell).toHaveCount(1);
        await expect(entryCell).toHaveCSS('background-color', unpainted);
    }
    await notice(page).getByRole('button', { name: 'Show all' }).click();
    await expect(entryCell).not.toHaveCSS('background-color', unpainted);
});
