'use strict';

// The `execution` rows of the catalogue: a positive and a near-miss per rule, Camunda 7 and 8,
// both Switch directions.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('#scope');
const { replaceOnce, findingsOf, expectFinding } = require('../support/review-findings');

const camunda = fixture('camunda-base.bpmn');
const zeebe = fixture('zeebe-base.bpmn');
const artifacts = fs.readFileSync(path.join(__dirname, '../e2e/fixtures/review-artifacts.bpmn'), 'utf8');

const REASON = {
    loop: 'May change how many times this activity runs, in which order or when it stops: the multi-instance loop, its mode or its completion condition changed',
    loopData: 'May iterate over other items or collect other results: the multi-instance collection, cardinality or element variables changed',
    script: 'May compute something else: the script, its language or its result variable changed',
    async: 'May change where instances wait, how they retry or whether their jobs run in parallel: an asynchronous continuation, job exclusivity or retry setting changed',
    name: 'Label text: shown to people, not evaluated by the engine',
    other: 'Other change'
};
const critical = (ruleId, reason, values) => ({ ruleId, level: 'critical', reason, values });
const warning = (ruleId, reason, values) => ({ ruleId, level: 'warning', reason, values });
const loop = values => critical('execution.multi-instance', REASON.loop, values);
const loopData = values => warning('execution.multi-instance-data', REASON.loopData, values);
const script = values => warning('execution.script', REASON.script, values);
const asyncRule = values => warning('execution.async', REASON.async, values);
const normal = values => ({ ruleId: 'other.change', level: 'normal', reason: REASON.other, values });

const C7_LOOP = '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="items" camunda:elementVariable="item" />';
const C7_LOOP_ONLY = '\n      ' + C7_LOOP;
const C8_LOOP = /<bpmn:multiInstanceLoopCharacteristics>[\s\S]*?<\/bpmn:multiInstanceLoopCharacteristics>/.exec(zeebe)[0];
const loopWith = attrs => camunda.replace(C7_LOOP, `<bpmn:multiInstanceLoopCharacteristics ${attrs} />`);
const payLoop = loopXml => replaceOnce(artifacts, 'camunda:class="com.acme.Pay">',
    'camunda:class="com.acme.Pay">' + loopXml);
const scriptTask = (attrs, body) => artifacts.replace(/<bpmn:serviceTask id="Task_Pay"[\s\S]*?<\/bpmn:serviceTask>/,
    `<bpmn:scriptTask id="Task_Pay" name="Pay" ${attrs}><bpmn:incoming>Flow_1</bpmn:incoming><bpmn:outgoing>Flow_2</bpmn:outgoing>${body}</bpmn:scriptTask>`);
const ruleIdsOf = (base, head, id) => Array.from(findingsOf(base, head).findingsFor(id), finding => `${finding.ruleId}:${finding.level}`);

describe('execution.multi-instance', () => {
    it('a removed C7 loop is critical, once', () => {
        expectFinding(camunda, replaceOnce(camunda, C7_LOOP_ONLY, ''), 'MultiTask_1', loop());
    });

    it('a removed C8 loop is critical, once', () => {
        expectFinding(zeebe, replaceOnce(zeebe, C8_LOOP, ''), 'MultiTask_1', loop());
    });

    it('a sequential loop is critical', () => {
        expectFinding(camunda, loopWith('camunda:asyncBefore="true" camunda:collection="items" camunda:elementVariable="item" isSequential="true"'),
            'MultiTask_1', loop(['false', 'true']));
    });

    it('an added completion condition is critical', () => {
        const head = camunda.replace(C7_LOOP, C7_LOOP.replace(' />', '><bpmn:completionCondition xsi:type="bpmn:tFormalExpression">${done}</bpmn:completionCondition></bpmn:multiInstanceLoopCharacteristics>'));
        expectFinding(camunda, head, 'MultiTask_1', loop());
    });

    it('a whole loop with async flags and a retry cycle is one finding', () => {
        const withLoop = payLoop('<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="items">'
            + '<bpmn:extensionElements><camunda:failedJobRetryTimeCycle>R3/PT1M</camunda:failedJobRetryTimeCycle></bpmn:extensionElements>'
            + '</bpmn:multiInstanceLoopCharacteristics>');
        for (const [base, head] of [[artifacts, withLoop], [withLoop, artifacts]]) {
            assert.deepEqual(ruleIdsOf(base, head, 'Task_Pay'), ['execution.multi-instance:critical']);
        }
    });

    it('a collection change on a loop on both sides is not the loop rule', () => {
        const head = loopWith('camunda:asyncBefore="true" camunda:collection="other" camunda:elementVariable="item"');
        for (const [base, changed] of [[camunda, head], [head, camunda]]) {
            assert.deepEqual(ruleIdsOf(base, changed, 'MultiTask_1'), ['execution.multi-instance-data:warning']);
        }
    });
});

describe('execution.multi-instance-data', () => {
    it('a changed C7 collection is a warning', () => {
        expectFinding(camunda, loopWith('camunda:asyncBefore="true" camunda:collection="other" camunda:elementVariable="item"'),
            'MultiTask_1', loopData(['items', 'other']));
    });

    it('a changed C7 element variable is a warning', () => {
        expectFinding(camunda, loopWith('camunda:asyncBefore="true" camunda:collection="items" camunda:elementVariable="row"'),
            'MultiTask_1', loopData(['item', 'row']));
    });

    it('a changed loop cardinality is a warning', () => {
        const cardinality = value => loopWith('camunda:asyncBefore="true" camunda:collection="items" camunda:elementVariable="item"')
            .replace('camunda:elementVariable="item" />', `camunda:elementVariable="item"><bpmn:loopCardinality xsi:type="bpmn:tFormalExpression">${value}</bpmn:loopCardinality></bpmn:multiInstanceLoopCharacteristics>`);
        expectFinding(cardinality(3), cardinality(4), 'MultiTask_1', loopData(['3', '4']));
    });

    it('a changed C8 input element is a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'inputElement="item"', 'inputElement="row"'), 'MultiTask_1', loopData(['item', 'row']));
    });

    it('an added C8 output collection is a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'inputElement="item"', 'inputElement="item" outputCollection="=packed"'),
            'MultiTask_1', loopData([null, '=packed']));
    });
});

describe('execution.script', () => {
    const c7 = (attrs = 'scriptFormat="groovy"', body = '<bpmn:script>a</bpmn:script>') => scriptTask(attrs, body);

    it('a changed C7 script language is a warning', () => {
        expectFinding(c7(), c7('scriptFormat="javascript"'), 'Task_Pay', script(['groovy', 'javascript']));
    });

    it('a changed C7 script body is a warning', () => {
        expectFinding(c7(), c7(undefined, '<bpmn:script>b</bpmn:script>'), 'Task_Pay', script());
    });

    it('an added C7 script resource is a warning', () => {
        expectFinding(c7(), c7('scriptFormat="groovy" camunda:resource="classpath://a.groovy"'), 'Task_Pay', script([null, 'classpath://a.groovy']));
    });

    it('a changed C8 script expression is a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, '=round half up(fee, 2)', '=round down(fee, 2)'), 'ScriptTask_1',
            script(['=round half up(fee, 2)', '=round down(fee, 2)']));
    });

    it('a changed C8 result variable is a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'resultVariable="roundedFee"', 'resultVariable="fee2"'), 'ScriptTask_1', script(['roundedFee', 'fee2']));
    });

    it('a renamed script task is minor', () => {
        expectFinding(c7(), replaceOnce(c7(), 'name="Pay"', 'name="Pay now"'), 'Task_Pay',
            { ruleId: 'labels.name', level: 'minor', reason: REASON.name });
    });
});

describe('execution.async', () => {
    it('asyncBefore switched off is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, '<bpmn:serviceTask id="ServiceTask_1" name="Service task one" camunda:asyncBefore="true"',
            '<bpmn:serviceTask id="ServiceTask_1" name="Service task one" camunda:asyncBefore="false"'), 'ServiceTask_1', asyncRule(['true', 'false']));
    });

    it('an added asyncAfter is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, '<bpmn:serviceTask id="ServiceTask_1" name="Service task one"',
            '<bpmn:serviceTask id="ServiceTask_1" name="Service task one" camunda:asyncAfter="true"'), 'ServiceTask_1', asyncRule(['false', 'true']));
    });

    it('a non-exclusive job on an asynchronous task is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, '<bpmn:serviceTask id="ServiceTask_1" name="Service task one"',
            '<bpmn:serviceTask id="ServiceTask_1" name="Service task one" camunda:exclusive="false"'), 'ServiceTask_1', asyncRule());
    });

    it('a changed asyncBefore of a loop on both sides is a warning', () => {
        expectFinding(camunda, replaceOnce(camunda, C7_LOOP, C7_LOOP.replace('camunda:asyncBefore="true"', 'camunda:asyncBefore="false"')),
            'MultiTask_1', asyncRule(['true', 'false']));
    });

    it('an added retry cycle is a warning', () => {
        const retry = cycle => replaceOnce(camunda, '<bpmn:serviceTask id="ServiceTask_1" name="Service task one" camunda:asyncBefore="true" camunda:delegateExpression="${serviceOneDelegate}">',
            '<bpmn:serviceTask id="ServiceTask_1" name="Service task one" camunda:asyncBefore="true" camunda:delegateExpression="${serviceOneDelegate}">'
            + `<bpmn:extensionElements><camunda:failedJobRetryTimeCycle>${cycle}</camunda:failedJobRetryTimeCycle></bpmn:extensionElements>`);
        expectFinding(camunda, retry('R3/PT1M'), 'ServiceTask_1', asyncRule());
    });

    it('changed C8 retries are a warning', () => {
        expectFinding(zeebe, replaceOnce(zeebe, 'type="validate-order" retries="3"', 'type="validate-order" retries="5"'),
            'ServiceTask_1', asyncRule(['3', '5']));
    });

    it('exclusive="false" on a synchronous task is a normal change', () => {
        expectFinding(artifacts, replaceOnce(artifacts, '<bpmn:serviceTask id="Task_Pay"', '<bpmn:serviceTask id="Task_Pay" camunda:exclusive="false"'),
            'Task_Pay', normal());
    });

    it('omitted C8 retries against 3 is no change', () => {
        const omitted = replaceOnce(zeebe, 'type="validate-order" retries="3"', 'type="validate-order"');
        for (const [base, head] of [[zeebe, omitted], [omitted, zeebe]]) {
            assert.equal(findingsOf(base, head).summary().total, 0);
        }
    });
});
