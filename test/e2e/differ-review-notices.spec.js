'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootBpmnDiffer, wireDiagnostics, defaultBpmnParams, BASE_BPMN, ADDED_TASK_BPMN, CHANGED_TASK_NAME_BPMN, HANDLER_BADGES_BPMN
} = require('./support/boot-differ');

// FEAT-0040: the notice over the canvas when the colours alone would mislead.
const MINOR = 'rgb(180, 180, 209)';
const notice = (page) => page.locator('.review-notice');
const pair = (base, mr) => ({ xmlByRef: { 'base-sha': base, 'mr-sha': mr } });
const visual = (page, id) => page.locator(`svg .djs-element[data-element-id="${id}"] .djs-visual > rect`).first();

test.beforeEach(({ page }) => wireDiagnostics(page));

test('says no changes detected in the compared process', async ({ page }) => {
    await bootBpmnDiffer(page, { fixtures: pair(BASE_BPMN, BASE_BPMN) });
    await expect(notice(page)).toHaveText('No changes detected in the compared process');
});

test('says only the drawing differs', async ({ page }) => {
    const moved = BASE_BPMN.replace('<dc:Bounds x="240" y="60"', '<dc:Bounds x="260" y="60"');
    expect(moved).not.toBe(BASE_BPMN);
    await bootBpmnDiffer(page, { fixtures: pair(BASE_BPMN, moved) });
    await expect(notice(page)).toHaveText('Only the drawing differs');
});

test('says only minor changes, on both sides', async ({ page }) => {
    await bootBpmnDiffer(page, { fixtures: pair(BASE_BPMN, CHANGED_TASK_NAME_BPMN) });
    await expect(notice(page)).toHaveText('Only minor changes (1)');
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(notice(page)).toHaveText('Only minor changes (1)');
});

test('offers Show all for hidden changes', async ({ page }) => {
    await bootBpmnDiffer(page, {
        params: defaultBpmnParams({ reviewProfile: { 'labels.name': { level: 'hidden' } } }),
        fixtures: pair(BASE_BPMN, CHANGED_TASK_NAME_BPMN)
    });
    await expect(notice(page)).toHaveText('1 change hidden by your settings Show all');
    await expect(visual(page, 'Task_1')).not.toHaveCSS('fill', MINOR);

    await notice(page).getByRole('button', { name: 'Show all' }).click();
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', MINOR);
    await expect(notice(page)).toHaveText('Only minor changes (1)');
});

test('offers Show all for a hidden change next to a shown one', async ({ page }) => {
    const changed = HANDLER_BADGES_BPMN.replace('name="Score the Car"', 'name="Score the car"')
        .replace('camunda:topic="scoreCar"', 'camunda:topic="rescoreCar"');
    expect(changed).toContain('camunda:topic="rescoreCar"');
    await bootBpmnDiffer(page, {
        params: defaultBpmnParams({ reviewProfile: { 'integrations.implementation': { level: 'hidden' } } }),
        fixtures: pair(HANDLER_BADGES_BPMN, changed)
    });
    const row = page.locator('table.changes-table tr[data-element-id="ExternalTask"]');
    await expect(notice(page)).toHaveText('Only minor changes (1)1 change hidden by your settings Show all');
    await expect(row).toContainText('General');
    await expect(row).not.toContainText('Implementation');

    await notice(page).getByRole('button', { name: 'Show all' }).click();
    await expect(notice(page)).toBeHidden();
    await expect(row).toContainText('Implementation');
});

test('says nothing for an ordinary diff', async ({ page }) => {
    await bootBpmnDiffer(page, { fixtures: pair(BASE_BPMN, ADDED_TASK_BPMN) });
    await expect(visual(page, 'Task_2')).toBeVisible();
    await expect(notice(page)).toBeHidden();
});

test('keeps the load-failure state without a notice', async ({ page }) => {
    await page.route('**/fake-raw/**', (route) => route.abort('failed'));
    await bootBpmnDiffer(page, { fixtures: { xmlByRef: { 'mr-sha': BASE_BPMN }, httpRefs: ['base-sha'] } });
    await expect(page.locator('.differ-empty-state-message')).toHaveText('Could not load the file. Reload the tab to try again.');
    await expect(notice(page)).toHaveCount(0);
});

test('shows no notice in a single-version view', async ({ page }) => {
    await bootBpmnDiffer(page, {
        params: defaultBpmnParams({ sourceRef: undefined, sourceLabel: undefined }),
        fixtures: { xmlByRef: { 'base-sha': BASE_BPMN } }
    });
    await expect(visual(page, 'Task_1')).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
});

test('hides the notice on a side without the file', async ({ page }) => {
    // The file is only in the base: the review sees a deleted file, the head side is absent.
    await bootBpmnDiffer(page, { fixtures: { xmlByRef: { 'base-sha': BASE_BPMN } } });
    await expect(visual(page, 'Task_1')).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(page.locator('svg .djs-element')).toHaveCount(0);
    await expect(notice(page)).toHaveCount(0);
});

// Deferred with the flags inside the editor: edit mode shows no notice yet.
test('shows no notice in edit mode', async ({ page }) => {
    await bootBpmnDiffer(page, {
        params: defaultBpmnParams({ mode: 'edit', editSide: 'source' }),
        fixtures: pair(BASE_BPMN, CHANGED_TASK_NAME_BPMN)
    });
    await expect(page.locator('svg .djs-element[data-element-id="Task_1"]')).toHaveClass(/edit-diff-minor/);
    await expect(notice(page)).toHaveCount(0);
});

test('says the review is unavailable instead of claiming no changes', async ({ page }) => {
    await bootBpmnDiffer(page, {
        fixtures: pair(BASE_BPMN, BASE_BPMN),
        beforeShow: () => {
            BpmnXmlAnalyzer.prototype.run = () => {
                throw new Error('odd document');
            };
        }
    });
    await expect(notice(page)).toHaveText('Change review unavailable');
    await expect(page.getByText('No changes detected')).toHaveCount(0);
});
