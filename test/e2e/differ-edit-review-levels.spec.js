'use strict';

const { test, expect } = require('@playwright/test');
const { bootBpmnDiffer, wireDiagnostics, defaultBpmnParams, BASE_BPMN, CHANGED_TASK_NAME_BPMN } = require('./support/boot-differ');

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

test('the coloured download carries the minor fill of a renamed shape', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { params: editParams(), fixtures });
    await expect(element(page, 'Task_1')).toHaveClass(/edit-diff-minor/);
    expect(diOf(await downloadedXml(page), 'Task_1')).toContain('color:background-color="#ccccee"');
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
