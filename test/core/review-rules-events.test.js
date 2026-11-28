'use strict';

// The `events` rows of the v1 catalogue: a positive and a near-miss per rule, Camunda 7 and 8,
// both Switch directions.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('#scope');
const { replaceOnce, findingsOf, expectFinding } = require('../support/review-findings');

const camunda = fixture('camunda-base.bpmn');
const zeebe = fixture('zeebe-base.bpmn');

const REASON = {
    message: 'Message correlation: may stop matching the messages it used to, because the message name or correlation key changed',
    signal: 'Signal broadcast: throws and catches may stop meeting, because the signal changed',
    error: 'Error matching: may throw or catch a different error, because the error code or the referenced error changed',
    escalation: 'Escalation matching: may throw or catch a different escalation, because the escalation code or the referenced escalation changed',
    definitionName: 'Display name only: the engine matches the code, not the name',
    other: 'Other change'
};
const critical = (ruleId, reason, values) => ({ ruleId, level: 'critical', reason, values });
const message = values => critical('events.message', REASON.message, values);
const signal = values => critical('events.signal', REASON.signal, values);
const error = values => critical('events.error', REASON.error, values);
const escalation = values => critical('events.escalation', REASON.escalation, values);
const ruleIdsOf = (xml, other, id) => findingsOf(other, xml).findingsFor(id).map(finding => finding.ruleId);

const withSignal = name => replaceOnce(replaceOnce(camunda, '<bpmn:endEvent id="EndEvent_1">',
    '<bpmn:intermediateCatchEvent id="SignalCatch_1"><bpmn:signalEventDefinition id="SignalDef_1" signalRef="Signal_1" /></bpmn:intermediateCatchEvent>'
    + '<bpmn:intermediateThrowEvent id="SignalThrow_1"><bpmn:signalEventDefinition id="SignalDef_2" signalRef="Signal_1" /></bpmn:intermediateThrowEvent>'
    + '<bpmn:endEvent id="EndEvent_1">'),
'</bpmn:definitions>', `<bpmn:signal id="Signal_1" name="${name}" /></bpmn:definitions>`);

const withMessageFlow = (xml, messageRef) => replaceOnce(replaceOnce(xml, '<bpmn:process id="Process_camunda"',
    '<bpmn:collaboration id="Collab_1"><bpmn:participant id="Pool_1" processRef="Process_camunda" />'
    + '<bpmn:participant id="Pool_2" /><bpmn:messageFlow id="MessageFlow_1" sourceRef="Pool_2" targetRef="MessageStartEvent_1" '
    + `messageRef="${messageRef}" /></bpmn:collaboration><bpmn:process id="Process_camunda"`),
'<bpmn:message id="Message_1" name="STATUS_CHANGED" />',
'<bpmn:message id="Message_1" name="STATUS_CHANGED" /><bpmn:message id="Message_2" name="OTHER" />');

describe('events.message', () => {
    it('a renamed message is critical on the event, once', () => {
        const head = replaceOnce(camunda, 'name="STATUS_CHANGED"', 'name="STATUS_UPDATED"');
        expectFinding(camunda, head, 'MessageStartEvent_1', message(['STATUS_CHANGED', 'STATUS_UPDATED']));
        assert.equal(ruleIdsOf(head, camunda, 'MessageStartEvent_1').filter(id => id === 'events.message').length, 1);
    });

    it('a retargeted messageRef is critical', () => {
        const base = withMessageFlow(camunda, 'Message_1');
        const head = replaceOnce(base, 'id="MessageEventDefinition_1" messageRef="Message_1"',
            'id="MessageEventDefinition_1" messageRef="Message_2"');
        expectFinding(base, head, 'MessageStartEvent_1', message(['Message_1', 'Message_2']));
    });

    it('an unreferenced definition gets no flag', () => {
        const base = replaceOnce(camunda, '<bpmn:message id="Message_1" name="STATUS_CHANGED" />',
            '<bpmn:message id="Message_1" name="STATUS_CHANGED" /><bpmn:message id="Message_Unused" name="UNUSED" />');
        const head = replaceOnce(base, 'name="UNUSED"', 'name="STILL_UNUSED"');
        const findings = findingsOf(base, head);
        assert.equal(findings.findingsFor('Message_Unused').length, 0);
        assert.equal(findings.summary().total, 0);
    });

    it('a message flow is not a correlation site', () => {
        const base = withMessageFlow(camunda, 'Message_1');
        const renamed = replaceOnce(base, 'name="STATUS_CHANGED"', 'name="STATUS_UPDATED"');
        const retargeted = replaceOnce(base, 'sourceRef="Pool_2" targetRef="MessageStartEvent_1" messageRef="Message_1"',
            'sourceRef="Pool_2" targetRef="MessageStartEvent_1" messageRef="Message_2"');
        for (const head of [renamed, retargeted]) {
            for (const [from, to] of [[base, head], [head, base]]) {
                const flow = findingsOf(from, to).findingsFor('MessageFlow_1');
                assert.equal(flow.filter(finding => finding.ruleId === 'events.message').length, 0);
                if (head === retargeted) {
                    assert.ok(flow.length > 0, 'the retargeted flow is still a change');
                }
            }
        }
        expectFinding(base, renamed, 'MessageStartEvent_1', message(['STATUS_CHANGED', 'STATUS_UPDATED']));
    });

    it('a changed C8 correlation key is critical', () => {
        const withKey = key => replaceOnce(replaceOnce(zeebe, '<bpmn:serviceTask id="ServiceTask_2"',
            '<bpmn:receiveTask id="Receive_1" messageRef="Message_Z" /><bpmn:serviceTask id="ServiceTask_2"'),
        '</bpmn:process>', `</bpmn:process><bpmn:message id="Message_Z" name="order"><bpmn:extensionElements><zeebe:subscription correlationKey="${key}" /></bpmn:extensionElements></bpmn:message>`);
        expectFinding(withKey('=orderId'), withKey('=order.id'), 'Receive_1', message(['=orderId', '=order.id']));
    });
});

describe('events.error', () => {
    const base = camunda;
    it('a changed error code is critical on the boundary event and the external task', () => {
        const head = replaceOnce(base, 'errorCode="PAYMENT_FAILED"', 'errorCode="PAYMENT_DECLINED"');
        for (const id of ['ErrorBoundaryEvent_1', 'ExternalTask_1']) {
            expectFinding(base, head, id, error(['PAYMENT_FAILED', 'PAYMENT_DECLINED']));
        }
    });

    it('a removed errorRef (catch-all) is critical', () => {
        const head = replaceOnce(base, 'id="ErrorEventDefinition_1" errorRef="Error_1"', 'id="ErrorEventDefinition_1"');
        expectFinding(base, head, 'ErrorBoundaryEvent_1', error(['Error_1', null]));
    });

    it('a renamed error is a minor label, not critical', () => {
        expectFinding(base, replaceOnce(base, 'name="PAYMENT_FAILED" errorCode', 'name="PAYMENT_ERR" errorCode'), 'ErrorBoundaryEvent_1',
            { ruleId: 'labels.definition-name', level: 'minor', reason: REASON.definitionName });
    });
});

describe('events.escalation', () => {
    it('a changed escalation code is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, 'escalationCode="START_CHECKS"', 'escalationCode="BEGIN_CHECKS"'),
            'EscalationThrowEvent_1', escalation(['START_CHECKS', 'BEGIN_CHECKS']));
    });

    it('a renamed escalation is a minor label, not critical', () => {
        expectFinding(camunda, replaceOnce(camunda, 'name="START_CHECKS" escalationCode', 'name="BEGIN" escalationCode'),
            'EscalationThrowEvent_1', { ruleId: 'labels.definition-name', level: 'minor', reason: REASON.definitionName });
    });
});

describe('events.signal', () => {
    it('a renamed signal is critical on both events', () => {
        for (const id of ['SignalCatch_1', 'SignalThrow_1']) {
            expectFinding(withSignal('SIGNAL_A'), withSignal('SIGNAL_B'), id, signal(['SIGNAL_A', 'SIGNAL_B']));
        }
    });
});

describe('a same-named attribute elsewhere is not an event contract', () => {
    const meta = value => camunda.replace(/(<bpmn:serviceTask id="ServiceTask_1"[^>]*>)/,
        `$1<bpmn:extensionElements><acme:meta xmlns:acme="http://acme.test" errorRef="${value}" signalRef="${value}" escalationRef="${value}" messageRef="${value}" /></bpmn:extensionElements>`);

    it('is a normal change', () => {
        const findings = findingsOf(meta('A'), meta('B')).findingsFor('ServiceTask_1');
        assert.ok(findings.length > 0);
        for (const finding of findings) {
            assert.equal(finding.ruleId, 'other.change');
            assert.equal(finding.level, 'normal');
        }
    });
});
