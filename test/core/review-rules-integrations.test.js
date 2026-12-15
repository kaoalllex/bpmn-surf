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
    mappings: 'May pass different data in or out: a variable mapping, the business key or a result variable changed',
    listeners: 'May run different code, or run it at another point: a listener changed',
    jobHeaders: 'May change what the job worker reads: a task header changed',
    name: 'Label text: shown to people, not evaluated by the engine',
    other: 'Other change'
};
const critical = (ruleId, reason, values) => ({ ruleId, level: 'critical', reason, values });
const normal = values => ({ ruleId: 'other.change', level: 'normal', reason: REASON.other, values });
const warning = (ruleId, reason, values) => ({ ruleId, level: 'warning', reason, values });
const mapping = values => warning('integrations.mappings', REASON.mappings, values);
const listener = values => warning('integrations.listeners', REASON.listeners, values);
const jobHeader = values => warning('integrations.job-headers', REASON.jobHeaders, values);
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

    it('a changed C8 job priority is not an implementation change', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'priority="10"', 'priority="20"'), 'ServiceTask_3', normal(['10', '20']));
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

    it('a changed C8 propagateAllChildVariables is a mapping warning, not a called-element change', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'propagateAllChildVariables="false"', 'propagateAllChildVariables="true"'), 'CallActivity_1',
            mapping(['false', 'true']));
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

    it('a changed C8 resultVariable is a mapping warning, not a called-decision change', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'resultVariable="risk"', 'resultVariable="riskLevel"'), 'BusinessRuleTask_1',
            mapping(['risk', 'riskLevel']));
    });
});

const TASK = '<bpmn:serviceTask id="ServiceTask_1" name="Service task one" camunda:asyncBefore="true" camunda:delegateExpression="${serviceOneDelegate}">';
const inTask = extension => replaceOnce(camunda, TASK, `${TASK}<bpmn:extensionElements>${extension}</bpmn:extensionElements>`);
const inputScript = value => inTask(`<camunda:inputOutput><camunda:inputParameter name="a"><camunda:script scriptFormat="groovy">${value}</camunda:script></camunda:inputParameter></camunda:inputOutput>`);
const outputText = value => inTask(`<camunda:inputOutput><camunda:outputParameter name="o">${value}</camunda:outputParameter></camunda:inputOutput>`);
const taskListener = event => inTask(`<camunda:taskListener class="com.acme.Listener" event="${event}" />`);
const scriptListener = value => inTask(`<camunda:executionListener event="start"><camunda:script scriptFormat="groovy">${value}</camunda:script></camunda:executionListener>`);
const field = name => inTask(`<camunda:field name="${name}"><camunda:string>x</camunda:string></camunda:field>`);

describe('integrations.mappings', () => {
    it('a changed C7 in-mapping source is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, 'source="varIn"', 'source="otherIn"'), 'CallActivity_1', mapping(['varIn', 'otherIn']));
    });

    it('a changed C7 business key is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, '#{execution.processBusinessKey}', '#{execution.otherKey}'), 'CallActivity_1',
            mapping(['#{execution.processBusinessKey}', '#{execution.otherKey}']));
    });

    it('a C7 in-mapping propagation of all variables is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, '<camunda:in source="varIn"', '<camunda:in variables="all" /><camunda:in source="varIn"'),
            'CallActivity_1', mapping([null, 'all']));
    });

    it('a changed C7 out-mapping target is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, 'target="varOut"', 'target="otherOut"'), 'CallActivity_1', mapping(['varOut', 'otherOut']));
    });

    it('a C7 out-mapping propagation of all variables is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, '<camunda:out source="varOut"', '<camunda:out variables="all" /><camunda:out source="varOut"'),
            'CallActivity_1', mapping([null, 'all']));
    });

    it('a changed script in an input parameter is a warning', () => {
        expectFinding(inputScript('1'), inputScript('2'), 'ServiceTask_1', mapping(['1', '2']));
    });

    it('a changed output parameter is a warning', () => {
        expectFinding(outputText('1'), outputText('2'), 'ServiceTask_1', mapping(['1', '2']));
    });

    it('a changed C7 result variable is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, TASK, TASK.replace('>', ' camunda:resultVariable="r">')), 'ServiceTask_1',
            mapping([null, 'r']));
    });

    it('a changed C7 decision result mapping is a warning', () => {
        expectFinding(businessRule, replaceOnce(businessRule, 'camunda:decisionRef="My_Decision"', 'camunda:decisionRef="My_Decision" camunda:mapDecisionResult="singleEntry"'),
            'BusinessRuleTask_1', mapping([null, 'singleEntry']));
    });

    it('a changed C8 input source is a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'source="=orderId"', 'source="=otherId"'), 'ServiceTask_1', mapping(['=orderId', '=otherId']));
    });

    it('an added C8 output is a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, '<zeebe:output source="=valid" target="valid" />',
            '<zeebe:output source="=valid" target="valid" /><zeebe:output source="=extra" target="extra" />'), 'ServiceTask_1',
        mapping([null, 'extra']));
    });

    it('a C8 input propagation switched off is a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'propagateAllChildVariables="false"', 'propagateAllChildVariables="false" propagateAllParentVariables="false"'),
            'CallActivity_1', mapping(['true', 'false']));
    });

    it('a field injection is a normal change', () => {
        expectFinding(field('a'), field('b'), 'ServiceTask_1', normal(['a', 'b']));
    });

    it('a C8 extension property is a normal change', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'value="team-a"', 'value="team-b"'), 'ServiceTask_1', normal(['team-a', 'team-b']));
    });
});

describe('integrations.listeners', () => {
    it('a changed C7 listener delegate expression is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, '${callListener}', '${otherListener}'), 'CallActivity_1',
            listener(['${callListener}', '${otherListener}']));
    });

    it('a changed script in a listener is a warning', () => {
        expectFinding(scriptListener('1'), scriptListener('2'), 'ServiceTask_1', listener(['1', '2']));
    });

    it('a changed task listener event is a warning', () => {
        expectFinding(taskListener('create'), taskListener('assignment'), 'ServiceTask_1', listener(['create', 'assignment']));
    });

    it('a second identical listener is a warning, and its removal too', () => {
        const notify = '<camunda:executionListener class="acme.Notify" event="start" />';
        expectFinding(inTask(notify), inTask(notify + notify), 'ServiceTask_1', listener());
    });

    it('a reorder of two listeners stays a warning: they run in document order', () => {
        const [a, b] = ['acme.A', 'acme.B'].map(name => `<camunda:executionListener class="${name}" event="start" />`);
        expectFinding(inTask(a + b), inTask(b + a), 'ServiceTask_1', listener(['acme.A', 'acme.B']));
    });

    it('a changed C8 execution listener type is a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'type="audit-step"', 'type="audit-step-v2"'), 'ServiceTask_1',
            listener(['audit-step', 'audit-step-v2']));
    });
});

describe('integrations.job-headers', () => {
    it('a changed C8 header value is a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'value="order-completed"', 'value="order-done"'), 'ServiceTask_1',
            jobHeader(['order-completed', 'order-done']));
    });

    it('an added C8 header is a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, '</zeebe:taskHeaders>', '<zeebe:header key="extra" value="1" /></zeebe:taskHeaders>'), 'ServiceTask_1',
            jobHeader([null, '1']));
    });
});
