'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootBpmnDiffer, wireDiagnostics, defaultBpmnParams, BASE_BPMN, CHANGED_TASK_NAME_BPMN, ADDED_TASK_BPMN,
    SUBPROCESS_BASE_BPMN, SUBPROCESS_CHANGED_CHILD_BPMN, C8_PAYMENT_BASE_BPMN, C8_PAYMENT_CHANGED_BPMN
} = require('./support/boot-differ');

// FEAT-0040: ⚠ badges on flagged elements, and the toolbar counter that steps through them.
const withProfile = (reviewProfile) => defaultBpmnParams({ reviewProfile });
const badges = (page) => page.locator('.finding-badge');
const next = (page) => page.getByRole('button', { name: /^⚠ \d+$/ });
const selected = (page) => page.locator('svg .djs-element.selected');
const selectedId = async (page) => {
    await expect(selected(page)).toHaveCount(1);
    return selected(page).getAttribute('data-element-id');
};
const replaceOnce = (xml, oldString, newString) => {
    if (xml.split(oldString).length !== 2) {
        throw new Error(`the fixture must contain the anchor exactly once: ${oldString}`);
    }
    return xml.replace(oldString, newString);
};

// ChargeCustomer: the job type changes (critical) and the name too (minor).
const chargeChanged = C8_PAYMENT_CHANGED_BPMN
    .replace('type="charge-customer"', 'type="charge-card"')
    .replace('name="Charge the customer"', 'name="Charge the client"');
const charge = { xmlByRef: { 'base-sha': C8_PAYMENT_BASE_BPMN, 'mr-sha': chargeChanged } };
const renamed = (xml, id, name) => xml.replace(new RegExp(`(id="${id}" name=")[^"]*`), `$1${name}`);

test.beforeEach(({ page }) => wireDiagnostics(page));

test('shows a critical badge with its reasons on hover and on focus', async ({ page }) => {
    await bootBpmnDiffer(page, { params: withProfile({ execution: { enabled: false } }), fixtures: charge });
    const badge = page.locator('.djs-overlay .finding-badge-critical');
    await expect(badge).toHaveCount(1);
    await expect(page.locator('svg .djs-element[data-element-id="ChargeCustomer"]')).toBeVisible();
    await expect(badge).toHaveAttribute('aria-label',
        'Critical: May run different code: the implementation or job type changed');
    const tooltip = badge.locator('.finding-tooltip');
    await expect(tooltip).toBeHidden();

    await badge.hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('May run different code: the implementation or job type changed (charge-customer → charge-card)');

    await page.mouse.move(0, 0);
    await expect(tooltip).toBeHidden();
    await badge.focus();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveAttribute('role', 'tooltip');

    await page.keyboard.press('Escape');
    await expect(tooltip).toBeHidden();
});

test('renders diagram text in the badge tooltip and the table literally', async ({ page }) => {
    const hostile = '<img src=x onerror=window.__x=1>';
    const head = replaceOnce(BASE_BPMN, 'name="Review request"', 'name="&lt;img src=x onerror=window.__x=1&gt;"');
    await bootBpmnDiffer(page, {
        params: withProfile({ 'labels.name': { level: 'critical' } }),
        fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': head } }
    });
    const badge = page.locator('.finding-badge-critical');
    await expect(badge).toHaveCount(1);
    await badge.focus();
    await expect(badge.locator('.finding-tooltip')).toContainText(hostile);
    await expect(badge.locator('.finding-tooltip img')).toHaveCount(0);

    await page.getByRole('button', { name: 'Show changes' }).click();
    await expect(page.locator('table.changes-table tbody tr').first()).toContainText(hostile);
    await expect(page.locator('table.changes-table img')).toHaveCount(0);
    expect(await page.evaluate(() => window.__x)).toBeUndefined();
});

test('goes to the next flagged change and wraps', async ({ page }) => {
    let head = renamed(BASE_BPMN, 'Task_1', 'Check request');
    head = renamed(head, 'EndEvent_1', 'Done');
    await bootBpmnDiffer(page, {
        params: withProfile({ 'labels.name': { level: 'critical' } }),
        fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': head } }
    });
    await expect(next(page)).toHaveText('⚠ 2');
    const visited = [];
    for (let i = 0; i < 3; i++) {
        await next(page).click();
        visited.push(await selectedId(page));
    }
    expect(visited).toEqual(['Task_1', 'EndEvent_1', 'Task_1']);
    await expect(page.locator('.review-navigator-status')).toHaveText(/^1\/2 · Critical · Label text/);
});

test('visits findings in the table\'s flagged order and wraps', async ({ page }) => {
    let head = replaceOnce(SUBPROCESS_CHANGED_CHILD_BPMN, 'name="Start"', 'name="Start v2"');
    head = replaceOnce(head, 'name="Issue UZ"', 'name="Issue UZ v2"');
    head = replaceOnce(head, '<bpmn:endEvent id="EndEvent_1" name="End">',
        '<bpmn:endEvent id="EndEvent_1" name="End"><bpmn:terminateEventDefinition id="Terminate_1" />');
    await bootBpmnDiffer(page, {
        params: withProfile({ 'other.change': { level: 'critical' }, 'labels.name': { level: 'warning' } }),
        fixtures: { xmlByRef: { 'base-sha': SUBPROCESS_BASE_BPMN, 'mr-sha': head } }
    });
    await page.getByRole('button', { name: 'Show changes' }).click();

    // The root plane's rows, flagged first: the critical end event, then the warnings.
    const rows = page.locator('table.changes-table tbody tr');
    await expect(page.getByLabel('Flagged first')).toBeChecked();
    const rowIds = await rows.evaluateAll(list => list.map(row => row.dataset.elementId));
    const flaggedRows = await rows.evaluateAll(list => list
        .filter(row => row.querySelector('.changes-table-level')?.textContent.startsWith('⚠'))
        .map(row => row.dataset.elementId));
    expect(flaggedRows).toEqual(['EndEvent_1', 'StartEvent_1', 'InnerTask_1', 'CollapsedSub_1']);
    expect(rowIds.slice(0, flaggedRows.length)).toEqual(flaggedRows);

    // DeepTask_1 lies inside the collapsed subprocess: its row on the root plane is that subprocess's.
    const rowOf = (id) => (rowIds.includes(id) ? id : 'CollapsedSub_1');
    await expect(next(page)).toHaveText('⚠ 4');
    const visited = [];
    for (let i = 0; i < 5; i++) {
        await next(page).click();
        visited.push(await selectedId(page));
    }
    expect(visited.slice(0, 4).map(rowOf)).toEqual(flaggedRows);
    expect(visited[4]).toBe(visited[0]);
});

test('switches to the side where a removed element exists', async ({ page }) => {
    await bootBpmnDiffer(page, {
        params: withProfile({ 'other.change': { level: 'critical' } }),
        fixtures: { xmlByRef: { 'base-sha': ADDED_TASK_BPMN, 'mr-sha': BASE_BPMN } }
    });
    await expect(page.locator('span', { hasText: 'Changed · feature' })).toBeVisible();
    const visited = [];
    // The flagged list holds the removed task and its flow, in document order.
    for (let i = 0; i < 3; i++) {
        await next(page).click();
        visited.push(await selectedId(page));
        if (visited.at(-1) === 'Task_2') {
            break;
        }
    }
    expect(visited.at(-1)).toBe('Task_2');
    await expect(page.locator('span', { hasText: 'Original · master' })).toBeVisible();
});

test('opens the collapsed subprocess of a flagged change', async ({ page }) => {
    await bootBpmnDiffer(page, {
        params: withProfile({ 'labels.name': { level: 'warning' } }),
        fixtures: { xmlByRef: { 'base-sha': SUBPROCESS_BASE_BPMN, 'mr-sha': SUBPROCESS_CHANGED_CHILD_BPMN } }
    });
    await expect(next(page)).toHaveText('⚠ 1');
    await next(page).click();
    expect(await selectedId(page)).toBe('DeepTask_1');
    await expect(page.locator('svg .djs-element[data-element-id="CollapsedSub_1"]')).toHaveCount(0);
    await expect(page.locator('svg .djs-element[data-element-id="DeepTask_1"]')).toBeVisible();
});

test('reveals a finding on the base side where only a collapsed subprocess draws it', async ({ page }) => {
    const noPlane = xml => xml.replace(/<bpmndi:BPMNDiagram id="BPMNDiagram_CollapsedSub_1">[\s\S]*?<\/bpmndi:BPMNDiagram>/, '');
    await bootBpmnDiffer(page, {
        params: withProfile({ labels: { level: 'critical' } }),
        fixtures: { xmlByRef: { 'base-sha': noPlane(SUBPROCESS_BASE_BPMN), 'mr-sha': SUBPROCESS_CHANGED_CHILD_BPMN } }
    });
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(page.locator('span', { hasText: 'Original · master' })).toBeVisible();
    await expect(page.locator('.djs-overlays[data-container-id="CollapsedSub_1"] .finding-badge-critical')).toHaveCount(1);
    await next(page).click();
    expect(await selectedId(page)).toBe('CollapsedSub_1');
    await expect(page.locator('.review-navigator-status')).toHaveText(/^1\/1 · Critical/);
});

test('keeps one badge per element across re-renders', async ({ page }) => {
    await bootBpmnDiffer(page, { params: withProfile({ 'integrations.mappings': { enabled: false }, execution: { enabled: false } }), fixtures: charge });
    await page.getByRole('button', { name: 'Show changes' }).click();
    await expect(badges(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(page.locator('span', { hasText: 'Original · master' })).toBeVisible();
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(page.locator('span', { hasText: 'Changed · feature' })).toBeVisible();
    await page.getByLabel(/Hide minor changes/).check();
    await page.getByLabel(/Hide minor changes/).uncheck();
    await expect(badges(page)).toHaveCount(1);
    await expect(next(page)).toHaveText('⚠ 1');
});

test('shows no counter without a flagged change, and none in the editor', async ({ page }) => {
    await bootBpmnDiffer(page, {
        params: withProfile({}),
        fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': CHANGED_TASK_NAME_BPMN } }
    });
    await expect(page.locator('svg .djs-element[data-element-id="Task_1"]')).toBeVisible();
    await expect(page.locator('.review-navigator')).toBeHidden();
    await expect(badges(page)).toHaveCount(0);

    await bootBpmnDiffer(page, { params: defaultBpmnParams({ mode: 'edit', editSide: 'source' }), fixtures: charge });
    await expect(page.getByTitle('Colour the edits — on')).toBeVisible();
    await expect(page.locator('.review-navigator')).toHaveCount(0);
    await expect(badges(page)).toHaveCount(0);
});
