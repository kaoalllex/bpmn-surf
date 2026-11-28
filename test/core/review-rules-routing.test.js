'use strict';

// The `routing` rows of the v1 catalogue: a positive and a near-miss per rule, Camunda 7 and 8,
// both Switch directions.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('#scope');
const { replaceOnce, findingsOf, expectFinding } = require('../support/review-findings');

const camunda = fixture('camunda-base.bpmn');
const plainBase = fixture('base.bpmn');
const c8 = fs.readFileSync(path.join(__dirname, '../e2e/fixtures/c8-payment-base.bpmn'), 'utf8');

const REASON = {
    condition: 'May change which path instances take: the condition of this flow changed',
    gatewayType: 'May change how instances split or merge here: the gateway type changed',
    defaultFlow: 'May change the path instances take when no condition matches: the default flow changed',
    endpoint: 'May send instances somewhere else: the flow now starts or ends at another element',
    name: 'Label text: shown to people, not evaluated by the engine',
    other: 'Other change'
};
const critical = (ruleId, reason, values) => ({ ruleId, level: 'critical', reason, values });
const normal = values => ({ ruleId: 'other.change', level: 'normal', reason: REASON.other, values });

const YES = '<bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${approved == true}</bpmn:conditionExpression>';
const NO_CONDITION = '<bpmn:sequenceFlow id="Flow_no" name="No" sourceRef="Gateway_1" targetRef="MultiTask_1" />';
const withNoCondition = (xml, text) => replaceOnce(xml, NO_CONDITION,
    `<bpmn:sequenceFlow id="Flow_no" name="No" sourceRef="Gateway_1" targetRef="MultiTask_1"><bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${text}</bpmn:conditionExpression></bpmn:sequenceFlow>`);

describe('routing.condition', () => {
    it('a changed C7 condition is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, '${approved == true}', '${approved == false}'), 'Flow_yes',
            critical('routing.condition', REASON.condition, ['${approved == true}', '${approved == false}']));
    });

    it('a changed C8 condition is critical', () => {
        expectFinding(c8, replaceOnce(c8, '=riskLevel = "LOW"', '=riskLevel = "MEDIUM"'), 'Flow_p3',
            critical('routing.condition', REASON.condition, ['=riskLevel = "LOW"', '=riskLevel = "MEDIUM"']));
    });

    it('an added and a removed condition are critical', () => {
        const withoutCondition = replaceOnce(camunda, YES, '');
        expectFinding(withoutCondition, camunda, 'Flow_yes',
            critical('routing.condition', REASON.condition, [null, '${approved == true}']));
    });

    it('a condition added to the default flow is a normal change', () => {
        const head = withNoCondition(camunda, '${approved == false}');
        const found = findingsOf(camunda, head).findingsFor('Flow_no');
        assert.ok(found.length > 0);
        found.forEach(f => assert.deepEqual([f.ruleId, f.level], ['other.change', 'normal']));
        findingsOf(head, camunda).findingsFor('Flow_no')
            .forEach(f => assert.deepEqual([f.ruleId, f.level], ['other.change', 'normal']));
    });

    it('a condition after a parallel gateway is a normal change', () => {
        const parallel = xml => xml.replace(/bpmn:exclusiveGateway/g, 'bpmn:parallelGateway').replace(' default="Flow_no"', '');
        expectFinding(parallel(camunda), parallel(replaceOnce(camunda, '${approved == true}', '${approved == false}')),
            'Flow_yes', normal(['${approved == true}', '${approved == false}']));
    });
});

describe('routing.gateway-type', () => {
    it('exclusive to inclusive is critical', () => {
        const head = camunda.replace(/bpmn:exclusiveGateway/g, 'bpmn:inclusiveGateway');
        expectFinding(camunda, head, 'Gateway_1',
            critical('routing.gateway-type', REASON.gatewayType, ['bpmn:exclusiveGateway', 'bpmn:inclusiveGateway']));
    });

    it('a user task becoming a service task is a normal change', () => {
        expectFinding(plainBase, plainBase.replace(/bpmn:userTask/g, 'bpmn:serviceTask'), 'Task_1',
            normal(['bpmn:userTask', 'bpmn:serviceTask']));
    });
});

describe('routing.default-flow', () => {
    it('a default flow set on a gateway is critical', () => {
        const noDefault = replaceOnce(camunda, ' default="Flow_no"', '');
        expectFinding(noDefault, camunda, 'Gateway_1', critical('routing.default-flow', REASON.defaultFlow, [null, 'Flow_no']));
    });

    it('a default flow cleared on a C8 gateway is critical', () => {
        const withDefault = replaceOnce(c8, '<bpmn:exclusiveGateway id="RiskGateway" name="Risk level?">',
            '<bpmn:exclusiveGateway id="RiskGateway" name="Risk level?" default="Flow_p4">');
        expectFinding(withDefault, c8, 'RiskGateway', critical('routing.default-flow', REASON.defaultFlow, ['Flow_p4', null]));
    });

    it('a replaced default flow is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, 'default="Flow_no"', 'default="Flow_yes"'), 'Gateway_1',
            critical('routing.default-flow', REASON.defaultFlow, ['Flow_no', 'Flow_yes']));
    });

    it('a default flow on a task with conditional outgoing flows is critical', () => {
        const process = defaultAttribute => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="true">
    <bpmn:task id="Task_1"${defaultAttribute} />
    <bpmn:task id="Task_2" />
    <bpmn:task id="Task_3" />
    <bpmn:sequenceFlow id="Flow_a" sourceRef="Task_1" targetRef="Task_2"><bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">\${a}</bpmn:conditionExpression></bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="Flow_b" sourceRef="Task_1" targetRef="Task_3" />
  </bpmn:process>
</bpmn:definitions>`;
        expectFinding(process(''), process(' default="Flow_b"'), 'Task_1',
            critical('routing.default-flow', REASON.defaultFlow, [null, 'Flow_b']));
    });

    it('a default attribute outside a gateway or activity is not routing', () => {
        const withProperty = value => replaceOnce(plainBase, '<bpmn:userTask id="Task_1" name="Review request">',
            `<bpmn:userTask id="Task_1" name="Review request"><bpmn:extensionElements><camunda:formProperty id="p" default="${value}" /></bpmn:extensionElements>`);
        const found = findingsOf(withProperty('a'), withProperty('b')).findingsFor('Task_1');
        assert.ok(found.length > 0);
        found.forEach(f => assert.deepEqual([f.ruleId, f.level, f.reason], ['other.change', 'normal', REASON.other]));
    });
});

describe('routing.endpoint', () => {
    it('a retargeted flow is critical', () => {
        const head = replaceOnce(camunda, 'name="No" sourceRef="Gateway_1" targetRef="MultiTask_1"', 'name="No" sourceRef="Gateway_1" targetRef="CallActivity_1"');
        expectFinding(camunda, head, 'Flow_no', critical('routing.endpoint', REASON.endpoint, ['MultiTask_1', 'CallActivity_1']));
    });

    it('a flow that starts elsewhere is critical', () => {
        const head = replaceOnce(camunda, 'id="Flow_to_gateway" sourceRef="ServiceTask_1"', 'id="Flow_to_gateway" sourceRef="CallActivity_1"');
        expectFinding(camunda, head, 'Flow_to_gateway', critical('routing.endpoint', REASON.endpoint, ['ServiceTask_1', 'CallActivity_1']));
    });

    it('only a renamed flow is minor', () => {
        expectFinding(camunda, replaceOnce(camunda, 'name="No"', 'name="Nope"'), 'Flow_no',
            { ruleId: 'labels.name', level: 'minor', reason: REASON.name, values: ['No', 'Nope'] });
    });
});
