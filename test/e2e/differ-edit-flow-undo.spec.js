'use strict';

const { test, expect } = require('@playwright/test');
const { bootBpmnDiffer, wireDiagnostics, defaultBpmnParams, C7_ORDER_MAIN_BASE_BPMN } = require('./support/boot-differ');

const flowOrder = (xml) => [...xml.matchAll(/<bpmn:sequenceFlow id="(Flow_om\d)"/g)].map((m) => m[1]);

// Known effect: bpmn-js puts an undone flow back at the end of the process's flowElements, so the
// exported XML order, which is the engine's evaluation order, really changes and the gateway is reported.
test('restoring a deleted gateway flow moves it last, and the gateway is reported', async ({ page }) => {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, {
        params: defaultBpmnParams({ mode: 'edit', editSide: 'source', sourceRef: 'base-sha', targetRef: 'base-sha' }),
        fixtures: { xmlByRef: { 'base-sha': C7_ORDER_MAIN_BASE_BPMN } }
    });
    const gateway = page.locator('svg .djs-element[data-element-id="PaidGateway"]');
    const saveXml = () => page.evaluate(async () => (await window.__bpmnDifferModeler.saveXML({ format: true })).xml);
    const before = flowOrder(await saveXml());

    await page.evaluate(() => {
        const modeler = window.__bpmnDifferModeler;
        modeler.get('modeling').removeElements([modeler.get('elementRegistry').get('Flow_om7')]);
    });
    expect(flowOrder(await saveXml())).not.toContain('Flow_om7');
    await page.waitForTimeout(1500); // the debounced recompute runs on the deleted state too
    await page.getByTitle('Undo (Ctrl+Z)').click();

    const after = flowOrder(await saveXml());
    expect(before.indexOf('Flow_om7')).toBeLessThan(before.indexOf('Flow_om8'));
    expect(after.indexOf('Flow_om7')).toBeGreaterThan(after.indexOf('Flow_om8'));
    await expect(gateway).toHaveClass(/edit-diff-changed/, { timeout: 5000 });
});
