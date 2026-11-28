'use strict';

const { test, expect } = require('@playwright/test');
const { bootBpmnDiffer, wireDiagnostics, read } = require('./support/boot-differ');

// FEAT-0040: computing findings reads the two documents it was given and nothing else.
test('computes findings without any network request', async ({ page }) => {
    wireDiagnostics(page);
    const base = read('test/e2e/fixtures/review-artifacts.bpmn');
    // Touches every v1 family: a label, an implementation, a routing endpoint, a documentation text.
    const head = base
        .replace('name="Pay"', 'name="Pay now"')
        .replace('com.acme.Pay', 'com.acme.PayV2')
        .replace('sourceRef="Task_Pay" targetRef="Task_Ship"', 'sourceRef="Task_Pay" targetRef="EndEvent_1"')
        .replace('<bpmn:text>Pays the order</bpmn:text>', '<bpmn:text>Pays it</bpmn:text>');
    expect(head).not.toBe(base);

    const urls = [];
    page.on('request', (request) => urls.push(request.url()));
    await bootBpmnDiffer(page, { fixtures: { xmlByRef: { 'base-sha': base, 'mr-sha': head } } });
    await expect(page.locator('svg .djs-element').first()).toBeVisible();

    const origin = 'http://localhost:4173';
    for (const url of urls) {
        const allowed = url.startsWith('data:')
            || ['/src/', '/libs/', '/test/e2e/'].some((prefix) => url.startsWith(origin + prefix));
        expect(allowed, url).toBe(true);
    }
});
