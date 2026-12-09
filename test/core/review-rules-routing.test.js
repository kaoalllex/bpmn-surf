'use strict';

// The `routing` rows of the catalogue: a positive and a near-miss per rule, Camunda 7 and 8,
// both Switch directions.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('#scope');
const { replaceOnce, findingsOf, expectFinding } = require('../support/review-findings');

const camunda = fixture('camunda-base.bpmn');
const plainBase = fixture('base.bpmn');
const artifacts = fs.readFileSync(path.join(__dirname, '../e2e/fixtures/review-artifacts.bpmn'), 'utf8');
const c8 = fs.readFileSync(path.join(__dirname, '../e2e/fixtures/c8-payment-base.bpmn'), 'utf8');

const REASON = {
    condition: 'May change which path instances take: the condition of this flow changed',
    gatewayType: 'May change how instances split or merge here: the gateway type changed',
    defaultFlow: 'May change the path instances take when no condition matches: the default flow changed',
    endpoint: 'May send instances somewhere else: the flow now starts or ends at another element',
    flowAdded: 'May change the paths instances can take: a sequence flow was added or removed',
    evaluationOrder: 'May pick another path when more than one condition holds: the conditions are evaluated in document order, and that order changed',
    name: 'Label text: shown to people, not evaluated by the engine',
    other: 'Other change'
};
const critical = (ruleId, reason, values) => ({ ruleId, level: 'critical', reason, values });
const warning = (ruleId, reason, values) => ({ ruleId, level: 'warning', reason, values });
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

    it('a non-gateway type change is not routing', () => {
        expectFinding(artifacts, artifacts.replace(/<(\/?)bpmn:serviceTask/g, '<$1bpmn:scriptTask'), 'Task_Pay',
            normal(['bpmn:serviceTask', 'bpmn:scriptTask']));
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

const FLOW_NO = camunda.match(/ *<bpmn:sequenceFlow id="Flow_no".*\n/)[0];
const FLOW_YES = camunda.match(/ *<bpmn:sequenceFlow id="Flow_yes"[\s\S]*?<\/bpmn:sequenceFlow>\n/)[0];
const FLOW_NEW = '    <bpmn:sequenceFlow id="Flow_new" sourceRef="Gateway_1" targetRef="SendTask_1"><bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${maybe}</bpmn:conditionExpression></bpmn:sequenceFlow>\n';
const withNewFlow = replaceOnce(camunda, FLOW_NO, FLOW_NO + FLOW_NEW);
const swap = (xml, a, b) => replaceOnce(replaceOnce(replaceOnce(xml, a, '<!--swap-->'), b, a), '<!--swap-->', b);

describe('routing.flow-added', () => {
    it('an added flow is one warning', () => {
        expectFinding(camunda, withNewFlow, 'Flow_new', warning('routing.flow-added', REASON.flowAdded));
    });

    it('a removed flow is a warning on the base side', () => {
        const found = findingsOf(withNewFlow, camunda).findingsFor('Flow_new');
        assert.deepEqual([...found].map(f => [f.ruleId, f.level, f.reason, f.side]),
            [['routing.flow-added', 'warning', REASON.flowAdded, 'base']]);
    });

    it('a flow added in C8 is a warning', () => {
        const head = replaceOnce(replaceOnce(c8, '<bpmn:sequenceFlow id="Flow_p5"',
            '<bpmn:sequenceFlow id="Flow_new" sourceRef="RiskGateway" targetRef="PaymentRejected" />\n    <bpmn:sequenceFlow id="Flow_p5"'),
            '</bpmndi:BPMNPlane>', '<bpmndi:BPMNEdge id="Flow_new_di" bpmnElement="Flow_new"><di:waypoint x="600" y="480" /><di:waypoint x="1202" y="480" /></bpmndi:BPMNEdge></bpmndi:BPMNPlane>');
        expectFinding(c8, head, 'Flow_new', warning('routing.flow-added', REASON.flowAdded));
    });

    it('a renamed flow is still minor', () => {
        expectFinding(withNewFlow, replaceOnce(withNewFlow, 'name="Yes"', 'name="Approved"'), 'Flow_yes',
            { ruleId: 'labels.name', level: 'minor', reason: REASON.name, values: ['Yes', 'Approved'] });
    });
});

describe('routing.evaluation-order', () => {
    it('a reorder of conditional flows is a warning', () => {
        expectFinding(withNewFlow, swap(withNewFlow, FLOW_YES, FLOW_NEW), 'Gateway_1',
            warning('routing.evaluation-order', REASON.evaluationOrder, ['Flow_yes, Flow_no, Flow_new', 'Flow_new, Flow_no, Flow_yes']));

        const p3 = c8.match(/ *<bpmn:sequenceFlow id="Flow_p3"[\s\S]*?<\/bpmn:sequenceFlow>\n/)[0];
        const p4 = c8.match(/ *<bpmn:sequenceFlow id="Flow_p4"[\s\S]*?<\/bpmn:sequenceFlow>\n/)[0];
        expectFinding(c8, replaceOnce(c8, p3 + p4, p4 + p3), 'RiskGateway',
            warning('routing.evaluation-order', REASON.evaluationOrder, ['Flow_p3, Flow_p4', 'Flow_p4, Flow_p3']));
    });

    it('a reorder that only moves the default flow is a normal change', () => {
        expectFinding(camunda, replaceOnce(camunda, FLOW_YES + FLOW_NO, FLOW_NO + FLOW_YES), 'Gateway_1',
            normal(['Flow_yes, Flow_no', 'Flow_no, Flow_yes']));
    });

    it('a reorder after an inclusive gateway is not condition order', () => {
        const inclusive = withNewFlow.replace(/bpmn:exclusiveGateway/g, 'bpmn:inclusiveGateway');
        for (const findings of [findingsOf(inclusive, swap(inclusive, FLOW_YES, FLOW_NEW)), findingsOf(swap(inclusive, FLOW_YES, FLOW_NEW), inclusive)]) {
            assert.deepEqual([...findings.flagged()].map(f => f.ruleId), []);
            assert.deepEqual([...findings.findingsFor('Gateway_1')].map(f => f.ruleId), []);
        }
    });
});
