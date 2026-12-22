'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootBpmnDiffer, wireDiagnostics, defaultBpmnParams, delayScan, BASE_BPMN, CHANGED_TASK_NAME_BPMN, HANDLER_BADGES_BPMN,
    SUBPROCESS_BASE_BPMN, SUBPROCESS_CHANGED_CHILD_BPMN, C8_PAYMENT_BASE_BPMN, C8_PAYMENT_CHANGED_BPMN
} = require('./support/boot-differ');
const { EXPECTED_DEFAULT } = require('./support/diff-colors');

// FEAT-0047: with "Flag changes by level" off the diff shows no trace of the review,
// whatever the rules under the switch say.
const OFF = { all: { enabled: false }, 'integrations.implementation': { level: 'critical' }, 'labels.name': { level: 'hidden' } };
const params = (overrides = {}) => defaultBpmnParams({ reviewProfile: OFF, ...overrides });
const pair = (base, mr) => ({ xmlByRef: { 'base-sha': base, 'mr-sha': mr } });
// ChargeCustomer: a critical job type and a name; AssessRisk, earlier in the document: an input mapping.
const charge = pair(C8_PAYMENT_BASE_BPMN, C8_PAYMENT_CHANGED_BPMN
    .replace('type="charge-customer"', 'type="charge-card"')
    .replace('name="Charge the customer"', 'name="Charge the client"'));

const element = (page, id) => page.locator(`svg .djs-element[data-element-id="${id}"]`);
const visual = (page, id) => element(page, id).locator('.djs-visual > rect').first();
const rows = (page) => page.locator('table.changes-table tbody tr');
const showChanges = (page) => page.getByRole('button', { name: 'Show changes' }).click();
const switchBranch = (page) => page.getByRole('button', { name: 'Switch branch' }).click();

async function expectNoReview(page) {
    await expect(page.locator('.finding-badge')).toHaveCount(0);
    await expect(page.locator('.review-navigator')).toBeHidden();
    await expect(page.locator('.review-notice:visible')).toHaveCount(0);
    await expect(page.locator('.panel-finding, .wrong-flag-link, .changes-table-level, .changes-table-reason')).toHaveCount(0);
}

test.beforeEach(({ page }) => wireDiagnostics(page));

test('paints every change as Changed, without flags or reasons, on both sides', async ({ page }) => {
    await bootBpmnDiffer(page, { params: params(), fixtures: charge });
    for (const side of ['head', 'base']) {
        if (side === 'base') {
            await switchBranch(page);
            await expect(page.locator('span', { hasText: 'Original · master' })).toBeVisible();
        }
        await expect(visual(page, 'ChargeCustomer')).toHaveCSS('fill', EXPECTED_DEFAULT.changedFill);
        await element(page, 'ChargeCustomer').click();
        await expect(page.locator('.bio-properties-panel-group-header').first()).toBeVisible();
        await expectNoReview(page);
    }
});

test('lists the changes in document order without levels and their toggles', async ({ page }) => {
    await bootBpmnDiffer(page, { params: params(), fixtures: charge });
    await showChanges(page);
    await expect(page.locator('table.changes-table th')).toHaveText(['', 'Element', 'What changed']);
    await expect(rows(page).first()).toHaveAttribute('data-element-id', 'AssessRisk');
    await expect(rows(page).filter({ hasText: 'ChargeCustomer' }).locator('td')).toHaveCount(3);
    await expect(page.getByLabel(/Hide minor changes|Flagged first/)).toHaveCount(0);
    await expect(page.getByText(/(Critical|Warning|Normal|Minor) \d/)).toHaveCount(0);

    await rows(page).filter({ hasText: 'ChargeCustomer' }).click();
    await expect(element(page, 'ChargeCustomer')).toHaveClass(/selected/);
    await switchBranch(page);
    await expect(rows(page).first()).toHaveAttribute('data-element-id', 'AssessRisk');
});

test('shows a rename although Hide minor was left on', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bpmnDiffer.hideMinor', '1'));
    await bootBpmnDiffer(page, { params: params(), fixtures: pair(BASE_BPMN, CHANGED_TASK_NAME_BPMN) });
    await showChanges(page);
    await expect(rows(page)).toHaveCount(1);
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', EXPECTED_DEFAULT.changedFill);
});

test('outlines a subprocess with a change inside', async ({ page }) => {
    await bootBpmnDiffer(page, { params: params(), fixtures: pair(SUBPROCESS_BASE_BPMN, SUBPROCESS_CHANGED_CHILD_BPMN) });
    await expect(visual(page, 'CollapsedSub_1')).toHaveCSS('stroke', EXPECTED_DEFAULT.changedStroke);
    await showChanges(page);
    await expect(rows(page).filter({ hasText: 'CollapsedSub_1' })).toContainText('1 change inside');
});

test('says nothing over a diff without changes, or with only the drawing or labels changed', async ({ page }) => {
    const moved = BASE_BPMN.replace('<dc:Bounds x="240" y="60"', '<dc:Bounds x="260" y="60"');
    expect(moved).not.toBe(BASE_BPMN);
    for (const mr of [BASE_BPMN, moved, CHANGED_TASK_NAME_BPMN]) {
        await bootBpmnDiffer(page, { params: params(), fixtures: pair(BASE_BPMN, mr) });
        await expect(visual(page, 'Task_1')).toBeVisible();
        await expectNoReview(page);
    }
});

test('keeps the badge of a changed handler and flags nothing, also when the scan fails', async ({ page }) => {
    const fixtures = {
        ...pair(HANDLER_BADGES_BPMN, HANDLER_BADGES_BPMN),
        changedFiles: [{ path: 'src/PrepareDelegate.kt', status: 'changed' }],
        contentByRefPath: { 'mr-sha:src/PrepareDelegate.kt': 'class PrepareDelegate' }
    };
    await bootBpmnDiffer(page, { params: params({ changeRequestId: 42 }), fixtures });
    await expect(page.locator('.handler-link-changed')).toBeVisible();
    await expectNoReview(page);

    await bootBpmnDiffer(page, { params: params({ changeRequestId: 42 }), fixtures, beforeShow: delayScan });
    await expect(element(page, 'ClassTask')).toBeVisible();
    const failed = page.waitForEvent('console', (msg) => msg.text().includes('cannot determine changed handlers'));
    await page.evaluate(() => window.__failScan());
    await failed;
    await expectNoReview(page);
});

test('edit mode marks a rename as changed', async ({ page }) => {
    await bootBpmnDiffer(page, {
        params: params({ mode: 'edit', editSide: 'source' }), fixtures: pair(BASE_BPMN, CHANGED_TASK_NAME_BPMN)
    });
    await expect(element(page, 'Task_1')).toHaveClass(/edit-diff-changed/);
    await expect(element(page, 'Task_1')).not.toHaveClass(/edit-diff-minor/);
});
