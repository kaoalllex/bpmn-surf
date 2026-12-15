'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootBpmnDiffer, wireDiagnostics, defaultBpmnParams, BASE_BPMN, CHANGED_TASK_NAME_BPMN,
    C7_ORDER_MAIN_BASE_BPMN
} = require('./support/boot-differ');
const { EXPECTED_DEFAULT } = require('./support/diff-colors');

// FEAT-0040 in edit mode: the opened side's review markers follow the levels.
const fixtures = { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': CHANGED_TASK_NAME_BPMN } };
const editParams = (overrides = {}) => defaultBpmnParams({ mode: 'edit', editSide: 'source', ...overrides });
const element = (page, id) => page.locator(`svg .djs-element[data-element-id="${id}"]`);
const DOWNLOAD_TITLE = 'Download the edited .bpmn';

async function downloadedXml(page) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTitle(DOWNLOAD_TITLE).click()]);
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
}

const diOf = (xml, id) => xml.match(new RegExp(`<bpmndi:BPMNShape[^>]*bpmnElement="${id}"[^>]*>`))[0];

test('marks a renamed task minor, and a live edit of another element wins', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { params: editParams(), fixtures });
    await expect(element(page, 'Task_1')).toHaveClass(/edit-diff-minor/);
    expect(await page.evaluate(() => window.__bpmnDifferModeler.get('commandStack').canUndo())).toBe(false);

    await page.evaluate(() => {
        const modeler = window.__bpmnDifferModeler;
        modeler.get('modeling').updateProperties(modeler.get('elementRegistry').get('EndEvent_1'), { name: 'Done' });
    });
    await expect(element(page, 'EndEvent_1')).toHaveClass(/edit-diff-changed/, { timeout: 5000 });
    await expect(element(page, 'Task_1')).toHaveClass(/edit-diff-minor/);
});

const fillOf = (page, id) => element(page, id).locator('.djs-visual > :first-child');

test('the opened side paints the computed minor fill, on both edit sides', async ({ page }) => {
    wireDiagnostics(page);
    for (const editSide of ['source', 'target']) {
        await bootBpmnDiffer(page, { params: editParams({ editSide }), fixtures });
        await expect(element(page, 'Task_1')).toHaveClass(/edit-diff-minor/);
        await expect(fillOf(page, 'Task_1')).toHaveCSS('fill', EXPECTED_DEFAULT.minorFill);
    }
});

test('a live edit of the renamed task replaces its minor marker', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { params: editParams(), fixtures });
    await expect(element(page, 'Task_1')).toHaveClass(/edit-diff-minor/);
    await page.evaluate(() => {
        const modeler = window.__bpmnDifferModeler;
        modeler.get('modeling').updateProperties(modeler.get('elementRegistry').get('Task_1'), { name: 'ZZZ' });
    });
    await expect(element(page, 'Task_1')).toHaveClass(/edit-diff-changed/, { timeout: 5000 });
    await expect(element(page, 'Task_1')).not.toHaveClass(/edit-diff-minor/);
});

test('a renamed pool takes the minor stroke', async ({ page }) => {
    wireDiagnostics(page);
    const renamedPool = C7_ORDER_MAIN_BASE_BPMN.replace(
        'name="Order origination" processRef="OrderMainProcess"', 'name="Order intake" processRef="OrderMainProcess"');
    expect(renamedPool).not.toBe(C7_ORDER_MAIN_BASE_BPMN);
    await bootBpmnDiffer(page, {
        params: editParams(),
        fixtures: { xmlByRef: { 'base-sha': C7_ORDER_MAIN_BASE_BPMN, 'mr-sha': renamedPool } }
    });
    const pool = element(page, 'OrderMainProcess_pool');
    await expect(pool).toHaveClass(/edit-diff-minor-stroke/, { timeout: 5000 });
    await expect(pool.locator('.djs-visual > :first-child')).toHaveCSS('stroke', EXPECTED_DEFAULT.minorStroke);
});

test('the coloured download carries the minor fill of a renamed shape', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { params: editParams(), fixtures });
    await expect(element(page, 'Task_1')).toHaveClass(/edit-diff-minor/);
    expect(diOf(await downloadedXml(page), 'Task_1')).toContain('color:background-color="#b4b4d1"');
});

test('a hidden change is not coloured in the download', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { params: editParams({ reviewProfile: { 'labels.name': { level: 'hidden' } } }), fixtures });
    await expect(element(page, 'Task_1')).toBeVisible();
    await expect(element(page, 'Task_1')).not.toHaveClass(/edit-diff-/);
    expect(diOf(await downloadedXml(page), 'Task_1')).not.toMatch(/color:|bioc:/);
});

test('the clean download has no diff colour even with minor changes', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { params: editParams(), fixtures });
    await expect(element(page, 'Task_1')).toHaveClass(/edit-diff-minor/);
    await page.getByTitle('Colour the edits — on').click();
    expect(await downloadedXml(page)).not.toMatch(/color:|bioc:/);
});
