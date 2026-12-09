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
    other: 'Other change',
    interrupting: 'May cancel work it used to leave running, or the reverse: the event switched between interrupting and non-interrupting',
    timerDuration: 'May fire at another time: the timer duration changed',
    timerDate: 'May fire at another time: the timer date changed',
    timerCycle: 'May fire at other times: the timer cycle changed',
    attachedTo: 'May catch events of another activity instead of this one: the boundary event is attached elsewhere'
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

const warning = (ruleId, reason, values) => ({ ruleId, level: 'warning', reason, values });
const timerBoundary = attributes => `<bpmn:boundaryEvent id="TimerBoundary_1" attachedToRef="UserTask_1"${attributes}>`
    + '<bpmn:timerEventDefinition id="TimerBoundaryDef_1"><bpmn:timeDuration>PT1H</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:boundaryEvent>';
const compensationBoundary = attributes => `<bpmn:boundaryEvent id="CompBoundary_1" attachedToRef="ServiceTask_1"${attributes}>`
    + '<bpmn:compensateEventDefinition id="CompDef_1" /></bpmn:boundaryEvent>';
const withBoundary = (xml, boundary) => replaceOnce(xml, '<bpmn:sequenceFlow id="Flow_start"', `${boundary}<bpmn:sequenceFlow id="Flow_start"`);
const camundaWithTimerBoundary = attributes => withBoundary(replaceOnce(camunda, '<bpmn:serviceTask id="ExternalTask_1"',
    '<bpmn:userTask id="UserTask_1" /><bpmn:serviceTask id="ExternalTask_1"'), timerBoundary(attributes));
const zeebeWithTimerBoundary = attributes => replaceOnce(zeebe, '</bpmn:process>', `${timerBoundary(attributes)}</bpmn:process>`);
const withTimer = (xml, definition) => replaceOnce(xml, /<bpmn:timerEventDefinition id="TimerEventDefinition_1">.*?<\/bpmn:timerEventDefinition>/s.exec(xml)[0],
    `<bpmn:timerEventDefinition id="TimerEventDefinition_1">${definition}</bpmn:timerEventDefinition>`);

describe('events.interrupting', () => {
    it('an event subprocess start event switching to interrupting is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, ' isInterrupting="false">\n        <bpmn:outgoing>Flow_event_sub', '>\n        <bpmn:outgoing>Flow_event_sub'),
            'EscalationStartEvent_1', critical('events.interrupting', REASON.interrupting, ['false', 'true']));
    });

    it('a timer boundary switching to non-interrupting is critical', () => {
        expectFinding(camundaWithTimerBoundary(''), camundaWithTimerBoundary(' cancelActivity="false"'),
            'TimerBoundary_1', critical('events.interrupting', REASON.interrupting, ['true', 'false']));
    });

    it('a C8 timer boundary switching to non-interrupting is critical', () => {
        expectFinding(zeebeWithTimerBoundary(''), zeebeWithTimerBoundary(' cancelActivity="false"'),
            'TimerBoundary_1', critical('events.interrupting', REASON.interrupting, ['true', 'false']));
    });

    it('an error or compensation boundary cannot be non-interrupting: a normal change', () => {
        const other = { ruleId: 'other.change', level: 'normal', reason: REASON.other };
        expectFinding(camunda, replaceOnce(camunda, '<bpmn:boundaryEvent id="ErrorBoundaryEvent_1"',
            '<bpmn:boundaryEvent id="ErrorBoundaryEvent_1" cancelActivity="false"'), 'ErrorBoundaryEvent_1', other);
        expectFinding(withBoundary(camunda, compensationBoundary('')), withBoundary(camunda, compensationBoundary(' cancelActivity="false"')),
            'CompBoundary_1', other);
    });

    it('writing out the default cancelActivity is no change', () => {
        const base = camundaWithTimerBoundary('');
        assert.equal(findingsOf(base, camundaWithTimerBoundary(' cancelActivity="true"')).findingsFor('TimerBoundary_1').length, 0);
    });
});

describe('events timers', () => {
    it('a changed duration is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, '>P5D<', '>P6D<'), 'TimerEvent_1',
            warning('events.timer-duration', REASON.timerDuration, ['P5D', 'P6D']));
    });

    it('a changed date is a warning', () => {
        const withDate = date => withTimer(camunda, `<bpmn:timeDate>${date}</bpmn:timeDate>`);
        expectFinding(withDate('2030-01-01T00:00:00Z'), withDate('2031-01-01T00:00:00Z'), 'TimerEvent_1',
            warning('events.timer-date', REASON.timerDate, ['2030-01-01T00:00:00Z', '2031-01-01T00:00:00Z']));
    });

    it('a changed C8 timer duration is a warning', () => {
        const withCatch = duration => replaceOnce(zeebe, '</bpmn:process>', '<bpmn:intermediateCatchEvent id="TimerCatch_1">'
            + `<bpmn:timerEventDefinition id="TimerCatchDef_1"><bpmn:timeDuration>${duration}</bpmn:timeDuration></bpmn:timerEventDefinition>`
            + '</bpmn:intermediateCatchEvent></bpmn:process>');
        expectFinding(withCatch('=PT5M'), withCatch('=PT10M'), 'TimerCatch_1',
            warning('events.timer-duration', REASON.timerDuration, ['=PT5M', '=PT10M']));
    });

    it('changing the timer kind gives one finding per kind', () => {
        const cycle = withTimer(camunda, '<bpmn:timeCycle>R3/PT1H</bpmn:timeCycle>');
        for (const [from, to] of [[camunda, cycle], [cycle, camunda]]) {
            const found = findingsOf(from, to).findingsFor('TimerEvent_1');
            assert.equal(JSON.stringify(found.map(finding => [finding.ruleId, finding.level]).sort()),
                JSON.stringify([['events.timer-cycle', 'warning'], ['events.timer-duration', 'warning']]));
        }
    });
});

describe('events.attached-to', () => {
    it('a boundary event attached elsewhere is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, 'attachedToRef="ExternalTask_1"', 'attachedToRef="SendTask_1"'),
            'ErrorBoundaryEvent_1', critical('events.attached-to', REASON.attachedTo, ['ExternalTask_1', 'SendTask_1']));
    });
});

describe('message, escalation and error references at their sites', () => {
    it('a send task\'s message is a correlation site', () => {
        const withSend = name => replaceOnce(replaceOnce(camunda, '<bpmn:serviceTask id="ExternalTask_1"',
            '<bpmn:sendTask id="SendMessage_1" messageRef="Message_1" /><bpmn:serviceTask id="ExternalTask_1"'),
        'name="STATUS_CHANGED"', `name="${name}"`);
        expectFinding(withSend('STATUS_CHANGED'), withSend('STATUS_UPDATED'), 'SendMessage_1', message(['STATUS_CHANGED', 'STATUS_UPDATED']));
    });

    it('a removed escalationRef (catch-all) is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, ' escalationRef="Escalation_2"', ''), 'EscalationStartEvent_1',
            escalation(['Escalation_2', null]));
    });

    it('an added errorRef is critical', () => {
        const head = camunda;
        const base = replaceOnce(camunda, 'id="ErrorEventDefinition_1" errorRef="Error_1"', 'id="ErrorEventDefinition_1"');
        expectFinding(base, head, 'ErrorBoundaryEvent_1', error([null, 'Error_1']));
    });
});
