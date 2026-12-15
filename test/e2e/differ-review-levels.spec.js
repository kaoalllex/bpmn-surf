'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootBpmnDiffer, wireDiagnostics, defaultBpmnParams, BASE_BPMN, ADDED_TASK_BPMN, CHANGED_TASK_NAME_BPMN,
    SUBPROCESS_BASE_BPMN, SUBPROCESS_CHANGED_CHILD_BPMN, C8_PAYMENT_BASE_BPMN, C8_PAYMENT_CHANGED_BPMN
} = require('./support/boot-differ');

// FEAT-0040: the level of a change decides how the canvas and the properties panel paint it.
const MINOR = 'rgb(180, 180, 209)';
const CHANGED = 'rgb(136, 136, 255)';
const CHANGED_STROKE = 'rgb(0, 0, 170)';
const ADDED = 'rgb(136, 255, 136)';

const renamed = { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': CHANGED_TASK_NAME_BPMN } };
const element = (page, id) => page.locator(`svg .djs-element[data-element-id="${id}"]`);
const visual = (page, id) => element(page, id).locator('.djs-visual > rect').first();
const withProfile = (reviewProfile) => defaultBpmnParams({ reviewProfile });

test('fills a renamed task in the minor colour on both sides', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { fixtures: renamed });
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', MINOR);

    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', MINOR);
});

test('a profile override reaches the painted level', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { fixtures: renamed, params: withProfile({ 'labels.name': { level: 'critical' } }) });
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', CHANGED);
});

test('a hidden change is neither painted nor highlighted', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { fixtures: renamed, params: withProfile({ 'labels.name': { level: 'hidden' } }) });
    await expect(element(page, 'Task_1')).toBeVisible();
    await expect(visual(page, 'Task_1')).not.toHaveCSS('fill', CHANGED);
    await expect(visual(page, 'Task_1')).not.toHaveCSS('fill', MINOR);

    await page.getByTitle('Turn diff highlight on').click();
    await expect(element(page, 'Task_1')).not.toHaveClass(/highlight-diff/);
});

test('keeps the direction colour of an added element whatever its level', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, {
        params: withProfile({ 'other.change': { level: 'hidden' } }),
        fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': ADDED_TASK_BPMN } }
    });
    await expect(visual(page, 'Task_2')).toHaveCSS('fill', ADDED);
});

test('does not paint a panel group whose changes are all hidden', async ({ page }) => {
    wireDiagnostics(page);
    // Task_1 is renamed (minor) and made asynchronous (execution.async, a warning).
    const asyncTask = CHANGED_TASK_NAME_BPMN.replace('<bpmn:userTask id="Task_1"', '<bpmn:userTask id="Task_1" camunda:asyncBefore="true"');
    expect(asyncTask).not.toBe(CHANGED_TASK_NAME_BPMN);
    const header = (name) => page.locator('.bio-properties-panel-group-header').filter({
        has: page.locator('.bio-properties-panel-group-header-title', { hasText: new RegExp(`^${name}$`) })
    });
    const fixtures = { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': asyncTask } };

    // shown: the group is painted, so the hidden run below has something to miss
    await bootBpmnDiffer(page, { fixtures });
    await element(page, 'Task_1').click();
    await expect(header('Asynchronous continuations')).toHaveCSS('background-color', CHANGED);

    await bootBpmnDiffer(page, { params: withProfile({ 'execution.async': { level: 'hidden' } }), fixtures });
    await expect(page.locator('.finding-badge')).toHaveCount(0);
    await expect(page.locator('table.changes-table tr[data-element-id="Task_1"] .changes-table-level')).toHaveText('Minor');
    await element(page, 'Task_1').click();
    await expect(header('General')).toHaveCSS('background-color', MINOR);
    await expect(header('Asynchronous continuations')).toBeVisible();
    await expect(header('Asynchronous continuations')).not.toHaveCSS('background-color', MINOR);
    await expect(header('Asynchronous continuations')).not.toHaveCSS('background-color', CHANGED);
});

test('paints the panel groups by level', async ({ page }) => {
    wireDiagnostics(page);
    // ChargeCustomer is renamed (minor) and gets other retries (normal).
    const renamedCharge = C8_PAYMENT_CHANGED_BPMN.replace('name="Charge the customer"', 'name="Charge the client"');
    expect(renamedCharge).not.toBe(C8_PAYMENT_CHANGED_BPMN);
    await bootBpmnDiffer(page, { fixtures: { xmlByRef: { 'base-sha': C8_PAYMENT_BASE_BPMN, 'mr-sha': renamedCharge } } });
    await element(page, 'ChargeCustomer').click();

    const header = (name) => page.locator('.bio-properties-panel-group-header').filter({
        has: page.locator('.bio-properties-panel-group-header-title', { hasText: new RegExp(`^${name}$`) })
    });
    await expect(header('General')).toHaveCSS('background-color', MINOR);
    await expect(header('Task definition')).toHaveCSS('background-color', CHANGED);
});

test('keeps the subprocess stroke only for shown changes', async ({ page }) => {
    wireDiagnostics(page);
    const fixtures = { xmlByRef: { 'base-sha': SUBPROCESS_BASE_BPMN, 'mr-sha': SUBPROCESS_CHANGED_CHILD_BPMN } };
    await bootBpmnDiffer(page, { fixtures });
    await expect(visual(page, 'SubProcess_1')).toHaveCSS('stroke', CHANGED_STROKE);

    // The only change is a rename, so hiding the labels group hides the whole subprocess mark.
    await bootBpmnDiffer(page, { fixtures, params: withProfile({ labels: { level: 'hidden' } }) });
    await expect(visual(page, 'SubProcess_1')).not.toHaveCSS('stroke', CHANGED_STROKE);
});

test('strokes a collapsed subprocess without its own plane only for a shown change inside', async ({ page }) => {
    wireDiagnostics(page);
    const noPlane = xml => xml.replace(/<bpmndi:BPMNDiagram id="BPMNDiagram_CollapsedSub_1">[\s\S]*?<\/bpmndi:BPMNDiagram>/, '');
    const fixtures = { xmlByRef: { 'base-sha': noPlane(SUBPROCESS_BASE_BPMN), 'mr-sha': noPlane(SUBPROCESS_CHANGED_CHILD_BPMN) } };
    await bootBpmnDiffer(page, { fixtures });
    await expect(visual(page, 'CollapsedSub_1')).toHaveCSS('stroke', CHANGED_STROKE);

    await bootBpmnDiffer(page, { fixtures, params: withProfile({ labels: { level: 'hidden' } }) });
    await expect(visual(page, 'CollapsedSub_1')).toHaveCount(1);
    await expect(visual(page, 'CollapsedSub_1')).not.toHaveCSS('stroke', CHANGED_STROKE);
});

test('renders the diff at normal when the review fails', async ({ page }) => {
    const warnings = [];
    const pageErrors = [];
    page.on('console', (msg) => msg.type() === 'warning' && warnings.push(msg.text()));
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await bootBpmnDiffer(page, {
        fixtures: renamed,
        beforeShow: () => {
            BpmnXmlAnalyzer.prototype.run = () => {
                throw new Error('odd document');
            };
        }
    });
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', CHANGED);
    // The panel takes the failed-review path too: every group paints as Changed.
    await element(page, 'Task_1').click();
    await expect(page.locator('.bio-properties-panel-group-header').filter({
        has: page.locator('.bio-properties-panel-group-header-title', { hasText: /^General$/ })
    })).toHaveCSS('background-color', CHANGED);
    expect(warnings.some((text) => text.includes('cannot review the changes'))).toBe(true);
    expect(pageErrors).toEqual([]);
});
