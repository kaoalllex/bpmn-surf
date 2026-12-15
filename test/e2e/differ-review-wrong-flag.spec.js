'use strict';

const { test, expect } = require('@playwright/test');
const { bootBpmnDiffer, wireDiagnostics, defaultBpmnParams, read } = require('./support/boot-differ');

// FEAT-0040: "Wrong flag?" opens a GitHub issue with the rule id, the element type, the Camunda
// dialect and the extension version only. The pair carries private values in every rule family.
const PRIVATE_VALUES = ['Acme_Payroll_Task_4711', 'Jane Doe salary run', 'acme-payroll-secret-topic',
    'janeDoeSalary', 'ACME_SECRET_MESSAGE', 'ACME_SECRET_ERROR'];
const PRIVACY = {
    xmlByRef: {
        'base-sha': read('test/e2e/fixtures/privacy-base.bpmn'),
        'mr-sha': read('test/e2e/fixtures/privacy-changed.bpmn')
    }
};
const PROPS = '#bpmnProps_12345bf3d4e842caa0d88194431197c0';
const counter = (page) => page.getByRole('button', { name: /^⚠ \d+$/ });
const links = (page) => page.locator('a.wrong-flag-link');

function expectNothingPrivate(text) {
    for (const value of PRIVATE_VALUES) {
        expect(text, value).not.toContain(value);
    }
}

async function open(page, params = defaultBpmnParams()) {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { params, fixtures: PRIVACY });
    await expect(page.locator('svg .djs-element').first()).toBeVisible();
    await page.getByRole('button', { name: 'Show changes' }).click();
}

test('offers Wrong flag? in the table, the panel and the navigator', async ({ page }) => {
    await open(page);
    await expect(page.locator('table.changes-table a.wrong-flag-link').first()).toBeVisible();

    await page.locator('svg .djs-element[data-element-id="Acme_Payroll_Task_4711"]').click();
    await expect(page.locator(`${PROPS} .panel-findings a.wrong-flag-link`).first()).toBeVisible();

    await counter(page).click();
    await expect(page.locator('.review-navigator-status a.wrong-flag-link')).toBeVisible();

    await expect(page.locator('[role="tooltip"] a.wrong-flag-link')).toHaveCount(0);
    const all = await links(page).all();
    expect(all.length).toBeGreaterThan(2);
    for (const link of all) {
        expect(await link.getAttribute('rel')).toContain('noreferrer');
        expect(await link.getAttribute('target')).toBe('_blank');
        expectNothingPrivate(decodeURIComponent(await link.getAttribute('href')));
    }
});

test('opens GitHub with only the allowlisted fields and no referrer', async ({ page, context }) => {
    await open(page, defaultBpmnParams({ extensionVersion: '9.8.7' }));
    await context.route('https://github.com/**', (route) => route.fulfill({ body: '' }));
    const requested = context.waitForEvent('request', (request) => request.url().startsWith('https://github.com/'));
    await page.locator('table.changes-table a.wrong-flag-link').first().click();
    const request = await requested;

    const url = new URL(request.url());
    expect(url.origin + url.pathname).toBe('https://github.com/kaoalllex/bpmn-surf/issues/new');
    expect([...url.searchParams.keys()]).toEqual(['title', 'body']);
    for (const value of url.searchParams.values()) {
        expectNothingPrivate(value);
    }
    const body = url.searchParams.get('body').split('\n');
    expect(body).toContain('Camunda: c7');
    expect(body).toContain('Extension: 9.8.7');
    expect(body.some((line) => line.startsWith('Element type: ') && line !== 'Element type: unknown')).toBe(true);
    expect((await request.allHeaders()).referer).toBeUndefined();
});

test('offers no Wrong flag? for an Other change', async ({ page }) => {
    const groups = ['labels', 'routing', 'integrations', 'events', 'execution', 'migration'];
    const reviewProfile = Object.fromEntries(groups.map((group) => [group, { enabled: false }]));
    reviewProfile['other.change'] = { level: 'critical' };
    await open(page, defaultBpmnParams({ reviewProfile }));

    await counter(page).click();
    await expect(page.locator('.review-navigator-status')).toContainText('Critical');
    await page.locator('svg .djs-element[data-element-id="Acme_Payroll_Task_4711"]').click();
    await expect(page.locator('table.changes-table tbody tr').first()).toBeVisible();
    await expect(links(page)).toHaveCount(0);
});
