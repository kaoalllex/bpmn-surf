'use strict';

// The `integrations` rows of the v1 catalogue: a positive and a near-miss per rule, Camunda 7 and 8,
// the C7 -> C8 migration pair, both Switch directions.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('#scope');
const { replaceOnce, findingsOf, expectFinding } = require('../support/review-findings');

const e2e = name => fs.readFileSync(path.join(__dirname, '../e2e/fixtures', name), 'utf8');
const camunda = fixture('camunda-base.bpmn');
const zeebe = fixture('zeebe-base.bpmn');
const businessRule = e2e('business-rule-task.bpmn');

const REASON = {
    implementation: 'May run different code: the implementation or job type changed',
    calledElement: 'May start a different process or version: the called element or its version selection changed',
    calledDecision: 'May evaluate a different decision or version: the called decision or its version selection changed',
    name: 'Label text: shown to people, not evaluated by the engine',
    other: 'Other change'
};
const critical = (ruleId, reason, values) => ({ ruleId, level: 'critical', reason, values });
const normal = values => ({ ruleId: 'other.change', level: 'normal', reason: REASON.other, values });
const implementation = values => critical('integrations.implementation', REASON.implementation, values);
const calledElement = values => critical('integrations.called-element', REASON.calledElement, values);
const calledDecision = values => critical('integrations.called-decision', REASON.calledDecision, values);

describe('integrations.implementation', () => {
    it('a changed C7 delegate expression is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, '${serviceOneDelegate}', '${otherDelegate}'), 'ServiceTask_1',
            implementation(['${serviceOneDelegate}', '${otherDelegate}']));
    });

    it('a changed C7 class is critical', () => {
        const artifacts = e2e('review-artifacts.bpmn');
        expectFinding(artifacts, replaceOnce(artifacts, 'com.acme.Pay"', 'com.acme.PayV2"'), 'Task_Pay',
            implementation(['com.acme.Pay', 'com.acme.PayV2']));
    });

    it('a delegate expression replaced by an expression is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, 'camunda:delegateExpression="${serviceOneDelegate}"', 'camunda:expression="${service.run()}"'),
            'ServiceTask_1', implementation(['${serviceOneDelegate}', null]));
    });

    it('a changed external task topic is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, 'camunda:topic="externalTopic"', 'camunda:topic="otherTopic"'), 'ExternalTask_1',
            implementation(['externalTopic', 'otherTopic']));
    });

    it('a changed external task type is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, 'camunda:type="external"', 'camunda:type="other"'), 'ExternalTask_1',
            implementation(['external', 'other']));
    });

    it('a topic added to a message event definition is critical', () => {
        const head = replaceOnce(camunda, 'id="MessageEventDefinition_1" messageRef="Message_1"',
            'id="MessageEventDefinition_1" messageRef="Message_1" camunda:topic="notify"');
        expectFinding(camunda, head, 'MessageStartEvent_1', implementation([null, 'notify']));
    });

    it('a changed C8 job type is critical', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'type="validate-order"', 'type="validate-order-v2"'), 'ServiceTask_1',
            implementation(['validate-order', 'validate-order-v2']));
    });

    it('changed C8 retries are a normal change', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'type="validate-order" retries="3"', 'type="validate-order" retries="5"'), 'ServiceTask_1',
            normal(['3', '5']));
    });

    it('the implementation of a task migrated from C7 to C8 is critical', () => {
        expectFinding(e2e('c8-payment-c7.bpmn'), e2e('c8-payment-migrated.bpmn'), 'ChargeCustomer',
            implementation(['chargeCustomerWithRetry', null]));
    });

    it('a renamed task with a new job type is one critical element with two findings', () => {
        const head = replaceOnce(replaceOnce(zeebe, 'name="Validate"', 'name="Validate order"'),
            'type="validate-order"', 'type="validate-order-v2"');
        for (const [base, changed] of [[zeebe, head], [head, zeebe]]) {
            const findings = findingsOf(base, changed);
            assert.deepEqual(JSON.parse(JSON.stringify(findings.findingsFor('ServiceTask_1').map(f => [f.ruleId, f.level]))),
                [['integrations.implementation', 'critical'], ['labels.name', 'minor']]);
            assert.equal(findings.levelOf('ServiceTask_1'), 'critical');
        }
    });
});

describe('integrations.called-element', () => {
    it('a changed C7 calledElement is critical', () => {
        expectFinding(camunda, replaceOnce(camunda, 'calledElement="CalledProcess"', 'calledElement="OtherProcess"'), 'CallActivity_1',
            calledElement(['CalledProcess', 'OtherProcess']));
    });

    it('a changed C7 calledElementBinding is critical', () => {
        const binding = value => replaceOnce(camunda, 'calledElement="CalledProcess"', `calledElement="CalledProcess" camunda:calledElementBinding="${value}"`);
        expectFinding(binding('latest'), binding('deployment'), 'CallActivity_1', calledElement(['latest', 'deployment']));
    });

    it('a changed C8 processId is critical', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'processId="PaymentC8"', 'processId="PaymentC9"'), 'CallActivity_1',
            calledElement(['PaymentC8', 'PaymentC9']));
    });

    it('a changed C8 propagateAllChildVariables is a normal change', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'propagateAllChildVariables="false"', 'propagateAllChildVariables="true"'), 'CallActivity_1',
            normal(['false', 'true']));
    });
});

describe('integrations.called-decision', () => {
    it('a changed C7 decisionRef is critical', () => {
        expectFinding(businessRule, replaceOnce(businessRule, 'camunda:decisionRef="My_Decision"', 'camunda:decisionRef="Other_Decision"'),
            'BusinessRuleTask_1', calledDecision(['My_Decision', 'Other_Decision']));
    });

    it('a changed C7 decisionRefBinding is critical', () => {
        const binding = value => replaceOnce(businessRule, 'camunda:decisionRef="My_Decision"', `camunda:decisionRef="My_Decision" camunda:decisionRefBinding="${value}"`);
        expectFinding(binding('latest'), binding('deployment'), 'BusinessRuleTask_1', calledDecision(['latest', 'deployment']));
    });

    it('a changed C8 decisionId is critical', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'decisionId="RiskC8"', 'decisionId="RiskC9"'), 'BusinessRuleTask_1',
            calledDecision(['RiskC8', 'RiskC9']));
    });

    it('a changed C8 resultVariable is a normal change', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'resultVariable="risk"', 'resultVariable="riskLevel"'), 'BusinessRuleTask_1',
            normal(['risk', 'riskLevel']));
    });
});
