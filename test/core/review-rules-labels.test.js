'use strict';

// The `labels` rows of the v1 catalogue: a positive and a near-miss per rule, Camunda 7 and 8,
// both Switch directions. Findings come from the real comparator and analyzer.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createScope, fixture } = require('#scope');

const { BpmnXmlComparator, BpmnXmlAnalyzer, DmnXmlComparator, DmnXmlAnalyzer, ReviewFindings } = createScope();

const E2E = path.join(__dirname, '../e2e/fixtures');
const e2e = name => fs.readFileSync(path.join(E2E, name), 'utf8');
const camunda = fixture('camunda-base.bpmn');
const zeebe = fixture('zeebe-base.bpmn');
const plainBase = fixture('base.bpmn');
const artifacts = e2e('review-artifacts.bpmn');
const dmnBase = fixture('base.dmn');

const REASON = {
    name: 'Label text: shown to people, not evaluated by the engine',
    documentation: 'Documentation: shown to people, not evaluated by the engine',
    artifact: 'Text annotation or group: drawn for people, not executed',
    annotationLink: 'Links a text annotation: drawn for people, not executed',
    definitionName: 'Display name only: the engine matches the code, not the name',
    dmnText: 'Label or description: shown to people, not evaluated by the engine',
    other: 'Other change'
};

function replaceOnce(xml, from, to) {
    assert.equal(xml.split(from).length, 2, `anchor must occur once: ${from}`);
    return xml.replace(from, to);
}

function findingsOf(baseXml, headXml) {
    const isDmn = baseXml.includes('/DMN/');
    const result = isDmn
        ? new DmnXmlAnalyzer(new DmnXmlComparator()).run({ baseXml, headXml, decisionId: 'Decision_1' })
        : new BpmnXmlAnalyzer(new BpmnXmlComparator()).run({ baseXml, headXml });
    const findings = new ReviewFindings();
    findings.add('xml', result.claims, result);
    return findings;
}

// Asserts the one finding of `id` (rule, level, reason, before -> after) in both Switch directions
function expectFinding(baseXml, headXml, id, expected) {
    const forward = findingsOf(baseXml, headXml);
    const backward = findingsOf(headXml, baseXml);
    for (const [findings, swap] of [[forward, false], [backward, true]]) {
        const found = findings.findingsFor(id);
        assert.equal(found.length, 1, `${id}: ${JSON.stringify(found.map(f => [f.ruleId, f.level]))}`);
        const [finding] = found;
        assert.equal(finding.ruleId, expected.ruleId);
        assert.equal(finding.level, expected.level);
        assert.equal(finding.reason, expected.reason);
        if (expected.values) {
            const [before, after] = swap ? [expected.values[1], expected.values[0]] : expected.values;
            assert.equal(finding.changes.length, 1);
            assert.equal(ReviewFindings.formatValues(finding.changes[0]), ReviewFindings.formatValues({ before, after }));
        }
    }
}

const drawn = (xml, di) => replaceOnce(xml, '</bpmndi:BPMNPlane>', `${di}</bpmndi:BPMNPlane>`);
const minor = (ruleId, reason, values) => ({ ruleId, level: 'minor', reason, values });
const normal = values => ({ ruleId: 'other.change', level: 'normal', reason: REASON.other, values });
const POOL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:collaboration id="Collaboration_1">
    <bpmn:participant id="Participant_1" name="Shop" processRef="Process_1" />
  </bpmn:collaboration>
  <bpmn:process id="Process_1" isExecutable="true">
    <bpmn:laneSet id="LaneSet_1">
      <bpmn:lane id="Lane_1" name="Sales"><bpmn:flowNodeRef>Task_1</bpmn:flowNodeRef></bpmn:lane>
    </bpmn:laneSet>
    <bpmn:task id="Task_1" name="Work" />
  </bpmn:process>
</bpmn:definitions>`;

describe('labels.name', () => {
    const renames = [
        ['C7 service task', camunda, 'ServiceTask_1', 'name="Service task one"', 'Service task one', 'Pay it'],
        ['C7 subprocess', camunda, 'SubProcess_1', 'name="Sub process one"', 'Sub process one', 'Sub two'],
        ['C7 call activity', camunda, 'CallActivity_1', 'name="Call other process"', 'Call other process', 'Call it'],
        ['C7 event', camunda, 'TimerEvent_1', 'name="Wait 5 days"', 'Wait 5 days', 'Wait 6 days'],
        ['C7 gateway', camunda, 'Gateway_1', 'name="Approved?"', 'Approved?', 'Accepted?'],
        ['C7 sequence flow', camunda, 'Flow_yes', 'name="Yes"', 'Yes', 'Sure'],
        ['C7 pool', POOL_XML, 'Participant_1', 'name="Shop"', 'Shop', 'Store'],
        ['C7 lane', POOL_XML, 'Lane_1', 'name="Sales"', 'Sales', 'Selling'],
        ['C8 service task', zeebe, 'ServiceTask_1', 'name="Validate"', 'Validate', 'Check'],
        ['C8 call activity', zeebe, 'CallActivity_1', 'name="Payment"', 'Payment', 'Pay'],
        ['C8 gateway', e2e('c8-payment-base.bpmn'), 'RiskGateway', 'name="Risk level?"', 'Risk level?', 'Risk?'],
        ['C8 event', e2e('c8-payment-base.bpmn'), 'StartPayment', 'name="Payment started"', 'Payment started', 'Started'],
        ['C8 sequence flow', e2e('c8-payment-base.bpmn'), 'Flow_p3', 'name="low"', 'low', 'small']
    ];
    for (const [label, xml, id, anchor, before, after] of renames) {
        it(`a renamed ${label} is minor`, () => {
            expectFinding(xml, replaceOnce(xml, anchor, `name="${after}"`), id,
                minor('labels.name', REASON.name, [before, after]));
        });
    }

    it('a name that becomes an expression is a normal change', () => {
        expectFinding(camunda, replaceOnce(camunda, 'name="Service task one"', 'name="${label}"'), 'ServiceTask_1',
            normal(['Service task one', '${label}']));
    });

    it('a camunda:field name is a normal change', () => {
        const withField = name => replaceOnce(camunda, 'camunda:delegateExpression="${serviceOneDelegate}">',
            `camunda:delegateExpression="\${serviceOneDelegate}"><bpmn:extensionElements><camunda:field name="${name}"><camunda:string>x</camunda:string></camunda:field></bpmn:extensionElements>`);
        const findings = findingsOf(withField('first'), withField('second'));
        const found = findings.findingsFor('ServiceTask_1');
        assert.ok(found.length > 0);
        assert.ok(found.every(f => f.ruleId === 'other.change' && f.level === 'normal'));
    });

    it('a message name is a normal change here', () => {
        expectFinding(camunda, replaceOnce(camunda, 'name="STATUS_CHANGED"', 'name="STATUS_UPDATED"'), 'MessageStartEvent_1',
            normal(['STATUS_CHANGED', 'STATUS_UPDATED']));
    });
});

describe('labels.documentation', () => {
    const withDoc = (xml, anchor, text) => replaceOnce(xml, anchor, `${anchor}<bpmn:documentation>${text}</bpmn:documentation>`);
    const docs = (xml, anchor) => [withDoc(xml, anchor, 'Old text'), withDoc(xml, anchor, 'New text')];

    it('on a service task is minor', () => {
        const [base, head] = docs(camunda, '<bpmn:serviceTask id="ServiceTask_1" name="Service task one" camunda:asyncBefore="true" camunda:delegateExpression="${serviceOneDelegate}">');
        expectFinding(base, head, 'ServiceTask_1', minor('labels.documentation', REASON.documentation, ['Old text', 'New text']));
    });

    it('on a C7 user task is a normal change (a task description)', () => {
        const [base, head] = docs(plainBase, '<bpmn:userTask id="Task_1" name="Review request">');
        expectFinding(base, head, 'Task_1', normal(['Old text', 'New text']));
    });

    it('on a C8 user task is minor', () => {
        const [base, head] = docs(zeebe, '<bpmn:userTask id="UserTask_1" name="Pick a courier">');
        expectFinding(base, head, 'UserTask_1', minor('labels.documentation', REASON.documentation, ['Old text', 'New text']));
    });

    it('on a user task of a C7 base is normal even when the head is detected as C8', () => {
        const [base, head] = docs(plainBase, '<bpmn:userTask id="Task_1" name="Review request">');
        const asC8 = replaceOnce(head, 'id="Definitions_1"', 'xmlns:zeebe="http://camunda.org/schema/zeebe/1.0" id="Definitions_1"');
        expectFinding(base, asC8, 'Task_1', normal(['Old text', 'New text']));
    });
});

describe('labels.annotation-link and labels.artifact', () => {
    it('re-attaching a text annotation is minor', () => {
        const head = replaceOnce(artifacts, 'sourceRef="TextAnnotation_1" targetRef="Task_Pay"', 'sourceRef="TextAnnotation_1" targetRef="Task_Ship"');
        expectFinding(artifacts, head, 'Association_Note',
            minor('labels.annotation-link', REASON.annotationLink, ['Task_Pay', 'Task_Ship']));
    });

    it('an added and a removed note association are minor', () => {
        const head = drawn(replaceOnce(artifacts, '<bpmn:group', '<bpmn:association id="Association_Extra" sourceRef="TextAnnotation_1" targetRef="Task_Ship" /><bpmn:group'),
            '<bpmndi:BPMNEdge id="Association_Extra_di" bpmnElement="Association_Extra"><di:waypoint x="300" y="10" /><di:waypoint x="450" y="80" /></bpmndi:BPMNEdge>');
        for (const [findings, side] of [[findingsOf(artifacts, head), 'head'], [findingsOf(head, artifacts), 'base']]) {
            const found = findings.findingsFor('Association_Extra');
            assert.ok(found.length > 0);
            found.forEach(f => assert.deepEqual([f.ruleId, f.level, f.reason, f.side],
                ['labels.annotation-link', 'minor', REASON.annotationLink, side]));
        }
    });

    it('re-attaching a compensation association is normal', () => {
        const head = replaceOnce(artifacts, 'sourceRef="BoundaryEvent_Comp" targetRef="Task_Refund"', 'sourceRef="BoundaryEvent_Comp" targetRef="Task_Ship"');
        expectFinding(artifacts, head, 'Association_Comp', normal(['Task_Refund', 'Task_Ship']));
    });

    it('a changed annotation text is minor', () => {
        expectFinding(artifacts, replaceOnce(artifacts, 'Pays the order', 'Pays orders'), 'TextAnnotation_1',
            minor('labels.artifact', REASON.artifact, ['Pays the order', 'Pays orders']));
    });

    it('a changed group label is minor', () => {
        expectFinding(artifacts, replaceOnce(artifacts, 'value="Payment"', 'value="Payments"'), 'Group_1',
            minor('labels.artifact', REASON.artifact, ['Payment', 'Payments']));
    });

    it('an added text annotation is minor on every finding', () => {
        const head = drawn(replaceOnce(artifacts, '<bpmn:group', '<bpmn:textAnnotation id="TextAnnotation_2"><bpmn:text>New note</bpmn:text></bpmn:textAnnotation><bpmn:group'),
            '<bpmndi:BPMNShape id="TextAnnotation_2_di" bpmnElement="TextAnnotation_2"><dc:Bounds x="400" y="-20" width="100" height="30" /></bpmndi:BPMNShape>');
        for (const [findings, side] of [[findingsOf(artifacts, head), 'head'], [findingsOf(head, artifacts), 'base']]) {
            const found = findings.findingsFor('TextAnnotation_2');
            assert.ok(found.length > 0);
            found.forEach(f => assert.deepEqual([f.ruleId, f.level, f.reason, f.side],
                ['labels.artifact', 'minor', REASON.artifact, side]));
        }
    });

    it('a changed task next to the notes is not an artifact change', () => {
        const head = replaceOnce(artifacts, 'camunda:class="com.acme.Pay"', 'camunda:class="com.acme.Pay2"');
        assert.equal(findingsOf(artifacts, head).findingsFor('TextAnnotation_1').length, 0);
    });
});

describe('labels.definition-name', () => {
    it('an error name is minor on the referencing element', () => {
        expectFinding(camunda, replaceOnce(camunda, 'Error_1" name="PAYMENT_FAILED"', 'Error_1" name="PAYMENT_DECLINED"'),
            'ErrorBoundaryEvent_1', minor('labels.definition-name', REASON.definitionName, ['PAYMENT_FAILED', 'PAYMENT_DECLINED']));
    });

    it('an escalation name is minor on the referencing element', () => {
        expectFinding(camunda, replaceOnce(camunda, 'Escalation_1" name="START_CHECKS"', 'Escalation_1" name="BEGIN_CHECKS"'),
            'EscalationThrowEvent_1', minor('labels.definition-name', REASON.definitionName, ['START_CHECKS', 'BEGIN_CHECKS']));
    });

    it('an error code is a normal change here', () => {
        expectFinding(camunda, replaceOnce(camunda, 'errorCode="PAYMENT_FAILED"', 'errorCode="PAYMENT_DECLINED"'),
            'ErrorBoundaryEvent_1', normal(['PAYMENT_FAILED', 'PAYMENT_DECLINED']));
    });

    it('an escalation code is a normal change here', () => {
        expectFinding(camunda, replaceOnce(camunda, 'escalationCode="START_CHECKS"', 'escalationCode="BEGIN_CHECKS"'),
            'EscalationThrowEvent_1', normal(['START_CHECKS', 'BEGIN_CHECKS']));
    });
});

describe('labels.dmn-text', () => {
    const dmn = (from, to) => [dmnBase, replaceOnce(dmnBase, from, to)];
    const text = (id, values) => minor('labels.dmn-text', REASON.dmnText, values);

    it('a decision name is minor', () => {
        expectFinding(...dmn('name="Discount">', 'name="Rebate">'), 'Decision_1', text(null, ['Discount', 'Rebate']));
    });

    it('an input label is minor', () => {
        expectFinding(...dmn('label="Amount"', 'label="Total"'), 'Input_1', text(null, ['Amount', 'Total']));
    });

    it('an output label is minor', () => {
        expectFinding(...dmn('label="Discount" name', 'label="Rebate" name'), 'Output_1', text(null, ['Discount', 'Rebate']));
    });

    it('a rule description is minor', () => {
        expectFinding(...dmn('small order', 'tiny order'), 'Rule_1', text(null, ['small order', 'tiny order']));
    });

    it('an annotation entry is minor', () => {
        const withNote = note => replaceOnce(dmnBase, '</rule>\n      <rule id="Rule_2">', `<annotationEntry><text>${note}</text></annotationEntry></rule>\n      <rule id="Rule_2">`);
        expectFinding(withNote('old note'), withNote('new note'), 'Rule_1', text(null, ['old note', 'new note']));
    });

    it('an output name is a normal change', () => {
        expectFinding(...dmn('name="discount" typeRef', 'name="rebate" typeRef'), 'Output_1', normal(['discount', 'rebate']));
    });
});
