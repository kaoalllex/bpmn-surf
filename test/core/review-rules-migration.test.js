'use strict';

// The `migration` rows of the catalogue: they flag only what the BASE version had, so a removal
// flags and its reverse (an addition) does not.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('#scope');
const { replaceOnce, findingsOf, format } = require('../support/review-findings');

const camunda = fixture('camunda-base.bpmn');
const zeebe = fixture('zeebe-base.bpmn');
const simple = fixture('base.bpmn');
const artifacts = fs.readFileSync(path.join(__dirname, '../e2e/fixtures/review-artifacts.bpmn'), 'utf8');

const REASON = {
    waitState: 'If you migrate running instances, those waiting here need an explicit mapping or cannot be migrated: an element where instances can wait was removed or changed type',
    subscription: 'If you migrate running instances, the event subscriptions they hold here may be lost unless you map them: a boundary or event-subprocess start event was removed'
};

function drop(xml, ...ids) {
    return ids.reduce((rest, id) => {
        const pattern = new RegExp(`\\s*<bpmn:(\\w+) id="${id}"(?:[^>]*/>|[^>]*>[\\s\\S]*?</bpmn:\\1>)`);
        assert.ok(pattern.test(rest), `element ${id} exists`);
        return rest.replace(pattern, '');
    }, xml);
}

const migrationOf = (base, head, id) => findingsOf(base, head).findingsFor(id).filter(f => f.ruleId.startsWith('migration.'));
const plain = value => JSON.parse(JSON.stringify(value));

// A removal flags once; the reverse direction (the same element added) never flags.
function expectMigration(base, head, id, ruleId, reason, values) {
    const found = migrationOf(base, head, id);
    assert.deepEqual(plain(found.map(f => [f.ruleId, f.level, f.reason])), [[ruleId, 'warning', reason]]);
    if (values) {
        assert.ok(found[0].changes.some(change => format(change) === format({ before: values[0], after: values[1] })));
    }
    assert.equal(migrationOf(head, base, id).length, 0);
}

function expectNormal(base, head, id) {
    assert.equal(migrationOf(base, head, id).length, 0);
    assert.deepEqual(plain(findingsOf(base, head).findingsFor(id).map(f => [f.ruleId, f.level])), [['other.change', 'normal']]);
}

const wait = (base, head, id, values) => expectMigration(base, head, id, 'migration.wait-state', REASON.waitState, values);
const subscription = (base, head, id) => expectMigration(base, head, id, 'migration.subscription', REASON.subscription);

describe('migration.wait-state', () => {
    it('a removed C7 timer event is flagged', () => wait(camunda, drop(camunda, 'TimerEvent_1'), 'TimerEvent_1'));

    it('a removed async C7 service task is flagged', () => wait(camunda, drop(camunda, 'ServiceTask_1'), 'ServiceTask_1'));

    it('a removed external task is flagged together with its boundary', () => {
        const head = drop(camunda, 'ExternalTask_1', 'ErrorBoundaryEvent_1');
        wait(camunda, head, 'ExternalTask_1');
        subscription(camunda, head, 'ErrorBoundaryEvent_1');
    });

    it('a user task becoming a manual task is flagged with the tags', () => {
        wait(simple, simple.replace(/bpmn:userTask/g, 'bpmn:manualTask'), 'Task_1', ['bpmn:userTask', 'bpmn:manualTask']);
    });

    it('a removed C8 user task is flagged', () => wait(zeebe, drop(zeebe, 'UserTask_2'), 'UserTask_2'));

    it('a removed C8 job worker task is flagged', () => wait(zeebe, drop(zeebe, 'ServiceTask_2'), 'ServiceTask_2'));

    it('a removed joining parallel gateway is flagged', () => {
        const withJoin = replaceOnce(simple, '<bpmn:endEvent id="EndEvent_1" name="End">',
            '<bpmn:parallelGateway id="Join_1" />\n    <bpmn:sequenceFlow id="Flow_a" sourceRef="StartEvent_1" targetRef="Join_1" />\n'
            + '    <bpmn:sequenceFlow id="Flow_b" sourceRef="Task_1" targetRef="Join_1" />\n    <bpmn:endEvent id="EndEvent_1" name="End">');
        wait(withJoin, simple, 'Join_1');
    });

    it('a sync task, a C8 script task and a splitting gateway are normal when removed', () => {
        expectNormal(artifacts, drop(artifacts, 'Task_Pay'), 'Task_Pay');
        expectNormal(zeebe, drop(zeebe, 'ScriptTask_1'), 'ScriptTask_1');
        const withSplit = replaceOnce(simple, '<bpmn:endEvent id="EndEvent_1" name="End">',
            '<bpmn:parallelGateway id="Split_1" />\n    <bpmn:sequenceFlow id="Flow_a" sourceRef="Split_1" targetRef="Task_1" />\n'
            + '    <bpmn:sequenceFlow id="Flow_b" sourceRef="Split_1" targetRef="EndEvent_1" />\n    <bpmn:endEvent id="EndEvent_1" name="End">');
        expectNormal(withSplit, simple, 'Split_1');
    });

    it('a top-level start event is normal when removed', () => {
        expectNormal(simple, drop(simple, 'StartEvent_1'), 'StartEvent_1');
    });

    it('a service task becoming a user task is normal: the base did not wait', () => {
        const head = artifacts.replace(/<bpmn:serviceTask id="Task_Pay"([^>]*?) camunda:class="com.acme.Pay">([\s\S]*?)<\/bpmn:serviceTask>/,
            '<bpmn:userTask id="Task_Pay"$1>$2</bpmn:userTask>');
        assert.notEqual(head, artifacts);
        assert.equal(migrationOf(artifacts, head, 'Task_Pay').length, 0);
    });

    it('flags only the executable pool', () => {
        const pool = (suffix, executable) => `<bpmn:process id="Process_${suffix}" isExecutable="${executable}">`
            + `<bpmn:userTask id="Task_${suffix}" name="Review" /></bpmn:process>`;
        const doc = tasks => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
<bpmn:collaboration id="Collaboration_1">
<bpmn:participant id="Pool_run" processRef="Process_run" /><bpmn:participant id="Pool_doc" processRef="Process_doc" />
</bpmn:collaboration>${tasks ? pool('run', true) + pool('doc', false)
            : '<bpmn:process id="Process_run" isExecutable="true" /><bpmn:process id="Process_doc" isExecutable="false" />'}
</bpmn:definitions>`;
        assert.equal(migrationOf(doc(true), doc(false), 'Task_run').length, 1);
        assert.equal(migrationOf(doc(true), doc(false), 'Task_doc').length, 0);
    });
});

describe('migration of a child inside a collapsed subprocess', () => {
    // Only the subprocess S is drawn, so its children's changes are moved onto S.
    const collapsed = (attrs, children) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:camunda="http://camunda.org/schema/1.0/bpmn" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
<bpmn:process id="Process_1" isExecutable="true"><bpmn:subProcess id="S" ${attrs}>${children}</bpmn:subProcess></bpmn:process>
<bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="P" bpmnElement="Process_1"><bpmndi:BPMNShape id="S_di" bpmnElement="S"><dc:Bounds x="0" y="0" width="100" height="80" /></bpmndi:BPMNShape></bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;

    it('a sync child of an async collapsed subprocess is not flagged', () => {
        const base = collapsed('camunda:asyncBefore="true"', '<bpmn:scriptTask id="T" />');
        assert.equal(migrationOf(base, collapsed('camunda:asyncBefore="true"', ''), 'S').length, 0);
    });

    it('a user task inside a collapsed subprocess is flagged on the subprocess', () => {
        const base = collapsed('', '<bpmn:userTask id="U" />');
        wait(base, collapsed('', ''), 'S');
    });

    it('a wait state among removed shapeless children is flagged in either document order', () => {
        const sync = '<bpmn:serviceTask id="A" camunda:class="x.A" />';
        const async = '<bpmn:serviceTask id="B" camunda:class="x.B" camunda:asyncBefore="true" />';
        for (const children of [sync + async, async + sync]) {
            wait(collapsed('', children), collapsed('', ''), 'S');
        }
    });
});

describe('migration.subscription', () => {
    it('a removed error boundary event is flagged', () => {
        subscription(camunda, drop(camunda, 'ErrorBoundaryEvent_1'), 'ErrorBoundaryEvent_1');
    });

    it('a removed message start event of an event subprocess is flagged', () => {
        subscription(camunda, drop(camunda, 'MessageStartEvent_1'), 'MessageStartEvent_1');
    });
});
