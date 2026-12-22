'use strict';

const { test, expect } = require('@playwright/test');
const { installChromeStub, stubState } = require('./support/popup-chrome-stub');

// The review rules settings page over the popup's stateful chrome.* stub.

const storedProfile = async (page) => (await stubState(page)).sync.settings?.reviewProfile;

// Playwright matches labels as case-insensitive substrings: "Names on" would also hit
// "Error and escalation names on".
const control = (page, label) => page.getByLabel(label, { exact: true });

async function openPage(page, seed) {
    await installChromeStub(page, seed ? { seed: { sync: { settings: { reviewProfile: seed } } } } : {});
    await page.goto('/src/options/options.html');
    await expect(control(page, 'Names level')).toBeVisible();
}

test('lists the groups and rules of the catalogue', async ({ page }) => {
    await openPage(page);
    await expect(page.getByRole('heading', { level: 2 })).toHaveText([
        'Labels & documentation', 'Routing', 'Integrations', 'Events', 'Execution', 'Migration of running instances', 'DMN', 'Handler code', 'Other'
    ]);
    await expect(page.locator('.op-rule', { hasText: 'Names' }).first()).toBeVisible();
    await expect(control(page, 'Names level').locator('option'))
        .toHaveText(['Group default (Minor)', 'Hidden', 'Minor', 'Normal', 'Warning', 'Critical']);
    await expect(control(page, 'Routing level').locator('option'))
        .toHaveText(['Rule defaults', 'Hidden', 'Minor', 'Normal', 'Warning', 'Critical']);
    await expect(page.getByText('Hidden changes stay countable: the diff says how many your settings hide. '
        + "A switched-off rule's changes show as Other change.")).toBeVisible();
});

test('re-levels a rule and stores only the override', async ({ page }) => {
    await openPage(page);
    await control(page, 'Names level').selectOption({ label: 'Hidden' });
    await expect.poll(() => storedProfile(page)).toEqual({ 'labels.name': { level: 'hidden' } });
    await expect(page.locator('#status')).toHaveText('Saved');

    await control(page, 'Names level').selectOption({ label: 'Group default (Minor)' });
    await expect.poll(() => storedProfile(page)).toEqual({});
});

test("sets a group's level as the default of its rules", async ({ page }) => {
    await openPage(page);
    await control(page, 'Routing level').selectOption({ label: 'Warning' });
    await expect.poll(() => storedProfile(page)).toEqual({ routing: { level: 'warning' } });
    await expect(control(page, 'Flow conditions level').locator('option').first()).toHaveText('Group default (Warning)');
});

test('switches a rule off and a group off', async ({ page }) => {
    await openPage(page);
    await control(page, 'Names on').uncheck();
    await expect.poll(() => storedProfile(page)).toEqual({ 'labels.name': { enabled: false } });
    await control(page, 'Routing on').uncheck();
    await expect.poll(() => storedProfile(page))
        .toEqual({ 'labels.name': { enabled: false }, routing: { enabled: false } });
    await expect(control(page, 'Flow conditions on')).not.toBeChecked();

    await expect(control(page, 'Other change level')).toBeVisible();
    await expect(control(page, 'Other change on')).toHaveCount(0);
});

test('searches by name', async ({ page }) => {
    await openPage(page);
    await page.getByRole('searchbox', { name: 'Search rules' }).fill('condition');
    await expect(page.locator('.op-rule:visible .op-rule-title')).toHaveText(['Flow conditions', 'Condition order']);
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Routing']);

    await page.getByRole('searchbox', { name: 'Search rules' }).fill('HANDLERS.');
    await expect(page.locator('.op-rule:visible .op-rule-title')).toHaveText(['Changed handlers']);
});

test('resets to defaults', async ({ page }) => {
    await openPage(page, { 'labels.name': { level: 'hidden', enabled: false }, routing: { level: 'warning' } });
    await expect(control(page, 'Names level')).toHaveValue('hidden');
    await expect(control(page, 'Names on')).not.toBeChecked();

    await page.getByRole('button', { name: 'Reset to defaults' }).click();
    await expect.poll(() => storedProfile(page)).toEqual({});
    await expect(control(page, 'Names level')).toHaveValue('');
    await expect(control(page, 'Names on')).toBeChecked();
    await expect(control(page, 'Routing level')).toHaveValue('');
    await expect(control(page, 'Flow conditions level').locator('option').first()).toHaveText('Group default (Critical)');
});

test('keeps rules it does not know when saving', async ({ page }) => {
    await openPage(page, { 'future.rule': { level: 'warning' } });
    await control(page, 'Names level').selectOption({ label: 'Critical' });
    await expect.poll(() => storedProfile(page))
        .toEqual({ 'future.rule': { level: 'warning' }, 'labels.name': { level: 'critical' } });
});

test('keeps the stored settings when they cannot be read, and saves the next change', async ({ page }) => {
    await installChromeStub(page, { seed: { sync: { settings: {
        reviewProfile: { 'future.rule': { level: 'warning' } }, colorScheme: 'blue-orange'
    } } } });
    await page.goto('/src/options/options.html');
    await expect(control(page, 'Names level')).toBeVisible();
    await page.evaluate(() => {
        const get = chrome.storage.sync.get;
        let failures = 1;
        chrome.storage.sync.get = (...args) => (failures-- > 0 ? Promise.reject(new Error('sync read failed')) : get(...args));
    });
    await control(page, 'Names level').selectOption({ label: 'Hidden' });
    await expect(page.locator('#status')).toHaveText('sync read failed');
    expect((await stubState(page)).sync.settings).toEqual({
        reviewProfile: { 'future.rule': { level: 'warning' } }, colorScheme: 'blue-orange'
    });

    await control(page, 'Names level').selectOption({ label: 'Critical' });
    await expect(page.locator('#status')).toHaveText('Saved');
    expect((await stubState(page)).sync.settings).toEqual({
        reviewProfile: { 'future.rule': { level: 'warning' }, 'labels.name': { level: 'critical' } }, colorScheme: 'blue-orange'
    });
});

test('shows a profile that changed elsewhere', async ({ page }) => {
    await openPage(page, { 'labels.name': { level: 'hidden' } });
    await expect(control(page, 'Names level')).toHaveValue('hidden');
    // what an import in the popup writes
    await page.evaluate(() => chrome.storage.sync.set({ settings: { reviewProfile: { 'labels.name': { level: 'critical' } } } }));
    await expect(control(page, 'Names level')).toHaveValue('critical');
});

const reviewSwitch = (page) => control(page, 'Flag changes by level');
const searchBox = (page) => page.getByRole('searchbox', { name: 'Search rules' });
const resetButton = (page) => page.getByRole('button', { name: 'Reset to defaults' });

test('switches the flags off and on, keeping the levels of the rules', async ({ page }) => {
    await openPage(page, { 'labels.name': { level: 'hidden' }, routing: { enabled: false } });
    await expect(reviewSwitch(page)).toBeChecked();

    await reviewSwitch(page).uncheck();
    await expect.poll(() => storedProfile(page))
        .toEqual({ all: { enabled: false }, 'labels.name': { level: 'hidden' }, routing: { enabled: false } });
    await expect(page.locator('#status')).toHaveText('Saved');
    // Reset too: it would silently turn the flags on again.
    for (const each of [searchBox(page), resetButton(page), control(page, 'Names level'), control(page, 'Routing on')]) {
        await expect(each).toBeDisabled();
    }
    await expect(control(page, 'Names level')).toHaveValue('hidden');

    await reviewSwitch(page).check();
    await expect.poll(() => storedProfile(page)).toEqual({ 'labels.name': { level: 'hidden' }, routing: { enabled: false } });
    await expect(control(page, 'Names level')).toBeEnabled();
    await expect(resetButton(page)).toBeEnabled();
    await expect(control(page, 'Names level')).toHaveValue('hidden');
});

test('opens switched off, and follows an import that switches the flags on', async ({ page }) => {
    await openPage(page, { all: { enabled: false } });
    await expect(reviewSwitch(page)).not.toBeChecked();
    await expect(control(page, 'Names level')).toBeDisabled();

    await page.evaluate(() => chrome.storage.sync.set({ settings: { reviewProfile: {} } }));
    await expect(reviewSwitch(page)).toBeChecked();
    await expect(control(page, 'Names level')).toBeEnabled();
});
