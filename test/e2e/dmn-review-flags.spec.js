'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootDmnDiffer, wireDiagnostics, defaultDmnParams, BASE_DMN, ADDED_RULE_DMN, ADDED_INPUT_COLUMN_DMN, CHANGED_INPUT_DMN, CHANGED_OUTPUT_LABEL_DMN,
    TWO_DECISIONS_DMN, TWO_DECISIONS_CHANGED_DMN
} = require('./support/boot-differ');

// FEAT-0040: the DMN toolbar's ⚠ counter, the ⚠ markers on cells and the Minor colour of a label change.
const MINOR = 'rgb(180, 180, 209)';
const boot = (page, base, mr, reviewProfile = {}) =>
    bootDmnDiffer(page, {
        params: defaultDmnParams({ reviewProfile }),
        fixtures: { xmlByRef: { 'base-sha': base, 'mr-sha': mr } }
    });
const counter = (page) => page.getByRole('button', { name: /^⚠ \d+$/ });
const rowOf = (page, ruleId) => page.locator(`.rule-index[data-row-id="${ruleId}"]`).locator('xpath=..');

test.beforeEach(({ page }) => wireDiagnostics(page));

test('reveals the hit-policy cell for a table-wide finding', async ({ page }) => {
    await boot(page, BASE_DMN, BASE_DMN.replace('hitPolicy="FIRST"', 'hitPolicy="UNIQUE"'));
    await expect(counter(page)).toHaveText('⚠ 1');
    await expect(page.locator('.hit-policy .finding-badge-critical')).toHaveCount(1);

    await counter(page).click();
    await expect(page.locator('.hit-policy')).toHaveClass(/review-reveal/);
    await expect(page.locator('.review-navigator-status')).toContainText('Critical · May return different results');
});

test('offers Wrong flag? for the current DMN finding', async ({ page }) => {
    await boot(page, BASE_DMN, BASE_DMN.replace('hitPolicy="FIRST"', 'hitPolicy="UNIQUE"'));
    await counter(page).click();
    const link = page.locator('.review-navigator-status a.wrong-flag-link');
    await expect(link).toHaveCount(1);
    expect(decodeURIComponent(await link.getAttribute('href'))).toContain('Rule: dmn.hit-policy');
});

test('switches to the side that has a flagged rule and reveals its row', async ({ page }) => {
    await boot(page, ADDED_RULE_DMN, BASE_DMN, { 'other.change': { level: 'critical' }, 'dmn.rule-added': { enabled: false } });
    await expect(page.locator('span', { hasText: 'Changed · feature' })).toBeVisible();
    await expect(counter(page)).toHaveText('⚠ 1');

    await counter(page).click();
    await expect(page.locator('span', { hasText: 'Original · master' })).toBeVisible();
    await expect(rowOf(page, 'Rule_3')).toHaveClass(/review-reveal/);
    await expect(rowOf(page, 'Rule_3').locator('.finding-badge-critical')).toHaveCount(1);
    await expect(counter(page)).toHaveText('⚠ 1');
});

test('keeps one marker per flagged cell across Switch branch', async ({ page }) => {
    await boot(page, BASE_DMN, BASE_DMN.replace('hitPolicy="FIRST"', 'hitPolicy="UNIQUE"'));
    await expect(page.locator('.finding-badge')).toHaveCount(1);
    for (const label of ['Original · master', 'Changed · feature']) {
        await page.getByRole('button', { name: 'Switch branch' }).click();
        await expect(page.locator('span', { hasText: label })).toBeVisible();
        await expect(page.locator('.finding-badge')).toHaveCount(1);
    }
});

test('paints a decision name change in the minor fill and shows no counter', async ({ page }) => {
    await boot(page, BASE_DMN, BASE_DMN.replace('name="Discount"', 'name="Rebate"'));
    await expect(page.locator('div.decision-table-name')).toHaveCSS('background-color', MINOR);
    await expect(page.locator('.review-navigator')).toBeHidden();
    await expect(page.locator('.finding-badge')).toHaveCount(0);
});

test('marks and reveals flagged column headers', async ({ page }) => {
    const flagged = { 'other.change': { level: 'warning' }, 'labels.dmn-text': { level: 'warning' }, 'dmn.column-definition': { enabled: false } };
    await boot(page, BASE_DMN, CHANGED_INPUT_DMN, flagged);
    await expect(counter(page)).toHaveText('⚠ 1');
    await expect(page.locator('.input-cell[data-col-id="Input_1"] .finding-badge-warning').first()).toBeVisible();
    await counter(page).click();
    await expect(page.locator('.input-cell[data-col-id="Input_1"]').first()).toHaveClass(/review-reveal/);

    await boot(page, BASE_DMN, CHANGED_OUTPUT_LABEL_DMN, flagged);
    await expect(page.locator('.output-cell[data-col-id="Output_1"] .finding-badge-warning').first()).toBeVisible();
    await counter(page).click();
    await expect(page.locator('.output-cell[data-col-id="Output_1"]').first()).toHaveClass(/review-reveal/);
});

// The other decisions of the file are only logged (FEAT-0045): no counter, no marker on the shown one.
test('flags nothing for a change in a decision that is not shown', async ({ page }) => {
    await boot(page, TWO_DECISIONS_CHANGED_DMN, TWO_DECISIONS_DMN, { 'other.change': { level: 'critical' } });
    await expect(page.locator('div.decision-table-name')).toContainText('Decision A');
    await expect(page.locator('.review-navigator')).toBeHidden();
    await expect(page.locator('.finding-badge')).toHaveCount(0);
});

test('flags an added rule and an added column with the default profile', async ({ page }) => {
    await boot(page, BASE_DMN, ADDED_RULE_DMN);
    await expect(counter(page)).toHaveText('⚠ 1');
    await expect(rowOf(page, 'Rule_3').locator('.finding-badge-warning')).toHaveCount(1);

    await boot(page, BASE_DMN, ADDED_INPUT_COLUMN_DMN);
    await expect(page.locator('.input-cell[data-col-id="Input_2"] .finding-badge-critical').first()).toBeVisible();
});
