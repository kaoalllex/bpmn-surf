'use strict';

const { test, expect } = require('@playwright/test');
const { bootBpmnDiffer, wireDiagnostics, read } = require('./support/boot-differ');

// FEAT-0040: computing findings reads the two documents it was given and nothing else.
test('computes findings without any network request', async ({ page }) => {
    wireDiagnostics(page);
    const base = read('test/e2e/fixtures/review-artifacts.bpmn');
    // Touches the families that apply to this document: labels (a name, an annotation), an
    // integration (the class), routing (a flow endpoint), events (a new error definition, a timer),
    // execution (an async continuation) and migration (a removed wait state).
    const head = base
        .replace('name="Pay"', 'name="Pay now" camunda:asyncBefore="true"')
        .replace('com.acme.Pay', 'com.acme.PayV2')
        .replace('sourceRef="Task_Pay" targetRef="Task_Ship"', 'sourceRef="Task_Pay" targetRef="EndEvent_1"')
        .replace('<bpmn:text>Pays the order</bpmn:text>', '<bpmn:text>Pays it</bpmn:text>')
        .replace('<bpmn:endEvent id="EndEvent_1">', '<bpmn:endEvent id="EndEvent_1">\n      <bpmn:errorEventDefinition id="ErrorEventDefinition_1" />')
        .replace('<bpmn:outgoing>Flow_1</bpmn:outgoing>\n    </bpmn:startEvent>', '<bpmn:outgoing>Flow_1</bpmn:outgoing>\n'
            + '      <bpmn:timerEventDefinition id="TimerEventDefinition_1"><bpmn:timeDuration>PT5M</bpmn:timeDuration></bpmn:timerEventDefinition>\n'
            + '    </bpmn:startEvent>')
        // Task_Ship removed: Flow_2 already ends at EndEvent_1.
        .replace(/\n    <bpmn:userTask id="Task_Ship"[\s\S]*?<\/bpmn:userTask>/, '')
        .replace(/\n    <bpmn:sequenceFlow id="Flow_3"[^\n]*/, '')
        .replace('<bpmn:incoming>Flow_3</bpmn:incoming>', '<bpmn:incoming>Flow_2</bpmn:incoming>')
        .replace(/\n      <bpmndi:BPMNShape id="Task_Ship_di"[\s\S]*?<\/bpmndi:BPMNShape>/, '')
        .replace(/\n      <bpmndi:BPMNEdge id="Flow_3_di"[\s\S]*?<\/bpmndi:BPMNEdge>/, '');
    expect(head).not.toBe(base);
    expect(head).not.toMatch(/Task_Ship|Flow_3/);

    const urls = [];
    const warnings = [];
    page.on('console', (msg) => msg.type() === 'warning' && warnings.push(msg.text()));
    page.on('request', (request) => urls.push(request.url()));
    await bootBpmnDiffer(page, { fixtures: { xmlByRef: { 'base-sha': base, 'mr-sha': head } } });
    await expect(page.locator('svg .djs-element').first()).toBeVisible();

    // A review that threw would make no request either.
    expect(warnings.filter((text) => text.includes('cannot review the changes'))).toEqual([]);
    const origin = new URL(page.url()).origin;
    for (const url of urls) {
        const allowed = url.startsWith('data:')
            || ['/src/', '/libs/', '/test/e2e/'].some((prefix) => url.startsWith(origin + prefix));
        expect(allowed, url).toBe(true);
    }
});
