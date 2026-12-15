'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootBpmnDiffer, wireDiagnostics, defaultBpmnParams, read, BASE_BPMN, ADDED_TASK_BPMN, CHANGED_TASK_NAME_BPMN,
    SUBPROCESS_BASE_BPMN, SUBPROCESS_CHANGED_CHILD_BPMN, C8_PAYMENT_BASE_BPMN, C8_PAYMENT_CHANGED_BPMN
} = require('./support/boot-differ');

// FEAT-0040: the changes table shows the level and the reasons of each row.
const MINOR = 'rgb(180, 180, 209)';
const CHANGED_STROKE = 'rgb(0, 0, 170)';
const MINOR_STROKE = 'rgb(102, 102, 136)';
const ADDED = 'rgb(136, 255, 136)';

const withProfile = (reviewProfile) => defaultBpmnParams({ reviewProfile });
const renamed = { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': CHANGED_TASK_NAME_BPMN } };
const rows = (page) => page.locator('table.changes-table tbody tr');
const hideMinor = (page) => page.getByLabel(/Hide minor changes/);
const visual = (page, id) => page.locator(`svg .djs-element[data-element-id="${id}"] .djs-visual > rect`).first();
const stroke = (page, id) => page.locator(`svg .djs-element[data-element-id="${id}"] .djs-visual path`).first();

// ChargeCustomer: the job type changes (critical) and the name too (minor); AssessRisk, earlier
// in the document, only gets an input mapping (normal).
const chargeChanged = C8_PAYMENT_CHANGED_BPMN
    .replace('type="charge-customer"', 'type="charge-card"')
    .replace('name="Charge the customer"', 'name="Charge the client"');
const charge = { xmlByRef: { 'base-sha': C8_PAYMENT_BASE_BPMN, 'mr-sha': chargeChanged } };

async function open(page, options) {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, options);
    await page.getByRole('button', { name: 'Show changes' }).click();
}

test('shows the level and the reasons of a row', async ({ page }) => {
    await open(page, { fixtures: charge });
    const row = rows(page).filter({ hasText: 'ChargeCustomer' });
    await expect(page.locator('table.changes-table th').nth(3)).toHaveText('Level');
    await expect(row.locator('.changes-table-level')).toHaveText('⚠ Critical');
    await expect(row).toContainText(
        'May run different code: the implementation or job type changed (charge-customer → charge-card)');
    await expect(row).toContainText('Label text: shown to people, not evaluated by the engine (Charge the customer → Charge the client)');
    await expect(page.getByText('Critical 1')).toBeVisible();
});

test('leaves a hidden event type change out of the row until Show all', async ({ page }) => {
    const base = read('test/e2e/fixtures/c7-delivery-base.bpmn');
    const head = base.replace('name="No courier in 2 days" cancelActivity="false"', 'name="No courier in 3 days" cancelActivity="true"');
    expect(head).not.toBe(base);
    await open(page, { params: withProfile({ 'events.interrupting': { level: 'hidden' } }),
        fixtures: { xmlByRef: { 'base-sha': base, 'mr-sha': head } } });
    const row = rows(page).filter({ hasText: 'CourierTimeout' });
    await expect(row.locator('td').nth(2)).toHaveText('General');
    await page.locator('.review-notice').getByRole('button', { name: 'Show all' }).click();
    await expect(rows(page).filter({ hasText: 'CourierTimeout' }).locator('td').nth(2)).toHaveText('Type, General');
});

test('keeps a critical element visible with Hide minor on', async ({ page }) => {
    await open(page, { fixtures: charge });
    await hideMinor(page).check();
    await expect(rows(page).filter({ hasText: 'ChargeCustomer' })).toBeVisible();
    await expect(rows(page).filter({ hasText: 'ChargeCustomer' }).locator('.changes-table-level')).toHaveText('⚠ Critical');
});

test('hides minor rows, their colouring and their highlight', async ({ page }) => {
    await open(page, { fixtures: renamed });
    await expect(rows(page)).toHaveCount(1);
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', MINOR);
    await expect(page.getByText('Hide minor changes (1)')).toBeVisible();

    await hideMinor(page).check();
    await expect(rows(page)).toHaveCount(0);
    await expect(visual(page, 'Task_1')).not.toHaveCSS('fill', MINOR);
    await page.getByTitle('Turn diff highlight on').click();
    await expect(page.locator('svg .djs-element[data-element-id="Task_1"]')).not.toHaveClass(/highlight-diff/);
    await expect(page.getByText('Hide minor changes (1)')).toBeVisible();

    await hideMinor(page).uncheck();
    await expect(rows(page)).toHaveCount(1);
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', MINOR);
});

test('hides minor rows on the other side of Switch branch too', async ({ page }) => {
    await open(page, { fixtures: renamed });
    await hideMinor(page).check();
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(page.locator('td:has-text("Removed:") + td')).toHaveText('0');
    await expect(rows(page)).toHaveCount(0);
    await expect(visual(page, 'Task_1')).not.toHaveCSS('fill', MINOR);
    await hideMinor(page).uncheck();
    await expect(rows(page)).toHaveCount(1);
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', MINOR);
});

test('remembers Hide minor across tabs', async ({ page }) => {
    await open(page, { fixtures: renamed });
    await expect(hideMinor(page)).not.toBeChecked();
    await hideMinor(page).check();

    await bootBpmnDiffer(page, { fixtures: renamed });
    await expect(hideMinor(page)).toBeChecked();
    await page.getByRole('button', { name: 'Show changes' }).click();
    await expect(rows(page)).toHaveCount(0);
});

test('never hides an added element with Hide minor', async ({ page }) => {
    await open(page, {
        params: withProfile({ 'other.change': { level: 'minor' } }),
        fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': ADDED_TASK_BPMN } }
    });
    await hideMinor(page).check();
    await expect(rows(page).filter({ hasText: 'Task_2' })).toBeVisible();
    await expect(visual(page, 'Task_2')).toHaveCSS('fill', ADDED);
});

test('hides a re-attached annotation link but keeps a compensation association', async ({ page }) => {
    const base = read('test/e2e/fixtures/review-artifacts.bpmn');
    const head = base
        .replace('id="Association_Comp" associationDirection="One" sourceRef="BoundaryEvent_Comp" targetRef="Task_Refund"',
            'id="Association_Comp" associationDirection="One" sourceRef="BoundaryEvent_Comp" targetRef="Task_Ship"')
        .replace('id="Association_Note" sourceRef="TextAnnotation_1" targetRef="Task_Pay"',
            'id="Association_Note" sourceRef="TextAnnotation_1" targetRef="Task_Ship"');
    expect(head).not.toBe(base);
    await open(page, { fixtures: { xmlByRef: { 'base-sha': base, 'mr-sha': head } } });
    await expect(stroke(page, 'Association_Comp')).toHaveCSS('stroke', CHANGED_STROKE);
    await expect(stroke(page, 'Association_Note')).toHaveCSS('stroke', MINOR_STROKE);

    await hideMinor(page).check();
    await expect(stroke(page, 'Association_Comp')).toHaveCSS('stroke', CHANGED_STROKE);
    await expect(stroke(page, 'Association_Note')).not.toHaveCSS('stroke', MINOR_STROKE);
    await expect(stroke(page, 'Association_Note')).not.toHaveCSS('stroke', CHANGED_STROKE);
});

test('lists flagged rows first', async ({ page }) => {
    await open(page, { fixtures: charge });
    const flagged = page.getByLabel('Flagged first');
    await expect(flagged).toBeChecked();
    await expect(rows(page).first()).toHaveAttribute('data-element-id', 'ChargeCustomer');

    await flagged.uncheck();
    await expect(rows(page).first()).toHaveAttribute('data-element-id', 'AssessRisk');
    await flagged.check();
    await expect(rows(page).first()).toHaveAttribute('data-element-id', 'ChargeCustomer');
});

test('keeps the document order of the removed side with Flagged first off', async ({ page }) => {
    await open(page, { fixtures: { xmlByRef: { 'base-sha': ADDED_TASK_BPMN, 'mr-sha': BASE_BPMN } } });
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await page.getByLabel('Flagged first').uncheck();
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).nth(0)).toHaveAttribute('data-element-id', 'Task_2');
    await expect(rows(page).nth(1)).toHaveAttribute('data-element-id', 'Flow_3');
});

test('lifts a changes-inside row to the level inside', async ({ page }) => {
    const fixtures = { xmlByRef: { 'base-sha': SUBPROCESS_BASE_BPMN, 'mr-sha': SUBPROCESS_CHANGED_CHILD_BPMN } };
    await open(page, { fixtures });
    const inside = rows(page).filter({ hasText: 'CollapsedSub_1' });
    await expect(inside.locator('.changes-table-level')).toHaveText('Minor');

    await open(page, { fixtures, params: withProfile({ 'labels.name': { level: 'critical' } }) });
    await expect(rows(page).filter({ hasText: 'CollapsedSub_1' }).locator('.changes-table-level')).toHaveText('⚠ Critical');
    await expect(rows(page).filter({ hasText: 'CollapsedSub_1' })).toContainText('1 change inside');
});

test('counts follow the plane on screen', async ({ page }) => {
    const fixtures = { xmlByRef: { 'base-sha': SUBPROCESS_BASE_BPMN, 'mr-sha': SUBPROCESS_CHANGED_CHILD_BPMN } };
    await open(page, { fixtures, params: withProfile({ 'labels.name': { level: 'critical' } }) });
    const before = await rows(page).count();
    await expect(page.getByText(`Critical ${before}`)).toBeVisible();

    await page.getByRole('button', { name: 'Open Sign UZ' }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByText('Critical 1')).toBeVisible();
});

test('a quick double toggle of Hide minor ends shown and keeps the view', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
    await open(page, { fixtures: renamed });
    const viewport = page.locator('.djs-container svg g.viewport').first();
    const fitted = await viewport.getAttribute('transform');
    await page.locator('.djs-container').first().hover();
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -300);
    await page.keyboard.up('Control');
    await expect(viewport).not.toHaveAttribute('transform', fitted);
    const zoomed = await viewport.getAttribute('transform');

    await page.evaluate(() => {
        const input = [...document.querySelectorAll('label')].find(each => each.textContent.includes('Hide minor changes'))
            .querySelector('input');
        input.click();
        input.click();
    });
    await expect(hideMinor(page)).not.toBeChecked();
    await expect(rows(page)).toHaveCount(1);
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', MINOR);
    await expect(viewport).toHaveAttribute('transform', zoomed);
    expect(errors).toEqual([]);
});
