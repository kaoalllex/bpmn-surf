'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createScope, fixture } = require('#scope');

const { window, BpmnXmlComparator } = createScope();

const camunda = fixture('camunda-base.bpmn');
const zeebe = fixture('zeebe-base.bpmn');
const base = fixture('base.bpmn');
const addedTask = fixture('added-task.bpmn');
const addedAssociation = fixture('added-association.bpmn');
const E2E = path.join(__dirname, '../../e2e/fixtures');
const diBase = fs.readFileSync(path.join(E2E, 'base.bpmn'), 'utf8');
const diRenamed = fs.readFileSync(path.join(E2E, 'changed-task-name.bpmn'), 'utf8');
const artifacts = fs.readFileSync(path.join(E2E, 'review-artifacts.bpmn'), 'utf8');

const compare = (my, other) => new BpmnXmlComparator().compare(my, other);
const changesOf = (result, id) => result.changes.filter(c => c.elementId === id);

// The record has every listed property with exactly that value
function assertHas(change, expected) {
    assert.ok(change, 'a change was expected');
    const picked = Object.fromEntries(Object.keys(expected).map(k => [k, change[k]]));
    assert.deepEqual(JSON.parse(JSON.stringify(picked)), expected);
}

function only(result, id, predicate = () => true) {
    const found = changesOf(result, id).filter(predicate);
    assert.equal(found.length, 1, JSON.stringify(changesOf(result, id)));
    return found[0];
}

function replaceOnce(xml, from, to) {
    assert.equal(xml.split(from).length, 2, `anchor must occur once: ${from}`);
    return xml.replace(from, to);
}

describe('BpmnXmlComparator typed changes', () => {
    it('records a changed attribute with both values', () => {
        const mine = replaceOnce(camunda, '${serviceOneDelegate}', '${otherDelegate}');
        const result = compare(mine, camunda);
        assert.deepEqual(JSON.parse(JSON.stringify(result.changes)), [{
            elementId: 'ServiceTask_1', elementType: 'bpmn:serviceTask', ownerType: 'bpmn:serviceTask',
            field: 'camunda:delegateExpression', key: 'bpmn:serviceTask/camunda:delegateExpression',
            group: 'Implementation', op: 'changed', mine: '${otherDelegate}', other: '${serviceOneDelegate}',
            context: { asynchronous: true }
        }]);
    });

    it('reads an omitted attribute as its default', () => {
        const mine = replaceOnce(camunda, 'name="Service task one" camunda:asyncBefore="true"',
            'name="Service task one" camunda:asyncBefore="true" camunda:asyncAfter="true"');
        assertHas(only(compare(mine, camunda), 'ServiceTask_1'),
            { field: 'camunda:asyncAfter', op: 'changed', mine: 'true', other: 'false' });

        const withTopic = replaceOnce(camunda, 'camunda:delegateExpression="${sendDelegate}"',
            'camunda:delegateExpression="${sendDelegate}" camunda:topic="t"');
        assertHas(only(compare(withTopic, camunda), 'SendTask_1'),
            { field: 'camunda:topic', op: 'added', mine: 't', other: null });
        assertHas(only(compare(camunda, withTopic), 'SendTask_1'),
            { field: 'camunda:topic', op: 'removed', mine: null, other: 't' });
    });

    it('records text changes', () => {
        const mine = replaceOnce(camunda, '${approved == true}', '${approved == false}');
        assertHas(only(compare(mine, camunda), 'Flow_yes'), {
            ownerType: 'bpmn:conditionExpression', field: 'text', op: 'changed',
            mine: '${approved == false}', other: '${approved == true}'
        });
    });

    it('records an added child node by its attributes and text', () => {
        const documented = replaceOnce(camunda,
            '<bpmn:incoming>Flow_start</bpmn:incoming>\n      <bpmn:outgoing>Flow_to_gateway</bpmn:outgoing>',
            '<bpmn:documentation>Why</bpmn:documentation><bpmn:incoming>Flow_start</bpmn:incoming>\n      <bpmn:outgoing>Flow_to_gateway</bpmn:outgoing>');
        assertHas(only(compare(documented, camunda), 'ServiceTask_1'),
            { ownerType: 'bpmn:documentation', field: 'text', op: 'added', mine: 'Why', other: null });

        const prioritised = replaceOnce(zeebe, '<zeebe:taskDefinition type="notify" />',
            '<zeebe:taskDefinition type="notify" /><zeebe:jobPriorityDefinition priority="5" />');
        assertHas(only(compare(prioritised, zeebe), 'ServiceTask_2'),
            { ownerType: 'zeebe:jobPriorityDefinition', field: 'priority', op: 'added', mine: '5' });

        const terminating = replaceOnce(camunda,
            '<bpmn:endEvent id="EndEvent_1">', '<bpmn:endEvent id="EndEvent_1"><bpmn:terminateEventDefinition />');
        const change = only(compare(terminating, camunda), 'EndEvent_1');
        assertHas(change, { ownerType: 'bpmn:terminateEventDefinition', field: null, op: 'added' });
        assert.match(change.evidence, /^<bpmn:terminateEventDefinition[^>]*\/>$/);
    });

    it('pairs a changed entry when the extension set changes', () => {
        let mine = replaceOnce(zeebe, 'type="validate-order"', 'type="validate-order-v2"');
        mine = replaceOnce(mine, '<zeebe:taskDefinition type="validate-order-v2" retries="3" />',
            '<zeebe:taskDefinition type="validate-order-v2" retries="3" /><zeebe:jobPriorityDefinition priority="5" />');
        const changes = changesOf(compare(mine, zeebe), 'ServiceTask_1');
        assertHas(changes.find(c => c.field === 'type'),
            { op: 'changed', mine: 'validate-order-v2', other: 'validate-order' });
        assert.equal(changes.filter(c => c.field === 'type').length, 1);
        assert.equal(changes.filter(c => c.field === 'retries').length, 0);
    });

    it('records a type change', () => {
        const result = compare(base.replace(/bpmn:userTask/g, 'bpmn:serviceTask'), base);
        assert.equal(changesOf(result, 'Task_1').length, 1);
        assertHas(changesOf(result, 'Task_1')[0],
            { field: 'type', op: 'typeChanged', mine: 'bpmn:serviceTask', other: 'bpmn:userTask' });
    });

    it('records retargeted references', () => {
        let mine = replaceOnce(camunda, 'id="Flow_no" name="No" sourceRef="Gateway_1" targetRef="MultiTask_1"',
            'id="Flow_no" name="No" sourceRef="Gateway_1" targetRef="SendTask_1"');
        mine = replaceOnce(mine, 'default="Flow_no"', 'default="Flow_yes"');
        const result = compare(mine, camunda);
        assertHas(only(result, 'Flow_no'),
            { field: 'targetRef', op: 'retargeted', mine: 'SendTask_1', other: 'MultiTask_1' });
        assertHas(only(result, 'Gateway_1'),
            { field: 'default', op: 'retargeted', mine: 'Flow_yes', other: 'Flow_no' });
    });

    it('records reordered outgoing flows and moves', () => {
        const yes = camunda.match(/ *<bpmn:sequenceFlow id="Flow_yes"[\s\S]*?<\/bpmn:sequenceFlow>\n/)[0];
        const no = camunda.match(/ *<bpmn:sequenceFlow id="Flow_no".*\n/)[0];
        const swapped = camunda.replace(yes + no, no + yes);
        assert.notEqual(swapped, camunda);
        assertHas(only(compare(swapped, camunda), 'Gateway_1'),
            { field: 'outgoingOrder', op: 'reordered', mine: 'Flow_no, Flow_yes', other: 'Flow_yes, Flow_no' });

        assert.equal(only(compare(swapped, camunda), 'Gateway_1').context.evaluationOrderChanged, false);

        const sendTask = camunda.match(/ *<bpmn:sendTask id="SendTask_1"[\s\S]*?<\/bpmn:sendTask>\n/)[0];
        const moved = camunda.replace(sendTask, '')
            .replace('<bpmn:sequenceFlow id="Flow_sub_start"', sendTask + '<bpmn:sequenceFlow id="Flow_sub_start"');
        assertHas(only(compare(moved, camunda), 'SendTask_1'),
            { field: 'parent', op: 'moved', mine: 'SubProcess_1', other: 'Process_camunda' });
    });

    it('marks a reorder of the conditional flows', () => {
        const no = camunda.match(/ *<bpmn:sequenceFlow id="Flow_no".*\n/)[0];
        const maybe = '    <bpmn:sequenceFlow id="Flow_maybe" sourceRef="Gateway_1" targetRef="SendTask_1"><bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${maybe}</bpmn:conditionExpression></bpmn:sequenceFlow>\n';
        const withMaybe = replaceOnce(camunda, no, no + maybe);
        const yes = camunda.match(/ *<bpmn:sequenceFlow id="Flow_yes"[\s\S]*?<\/bpmn:sequenceFlow>\n/)[0];
        const swapped = replaceOnce(replaceOnce(withMaybe, yes, '<!--yes-->'), maybe, yes).replace('<!--yes-->', maybe);
        const record = only(compare(swapped, withMaybe), 'Gateway_1');
        assertHas(record, { field: 'outgoingOrder', mine: 'Flow_maybe, Flow_no, Flow_yes', other: 'Flow_yes, Flow_no, Flow_maybe' });
        assert.equal(record.context.evaluationOrderChanged, true);
    });

    it('reads each flow\'s source once per side, not once per exclusive gateway', () => {
        const n = 50;
        const xml = '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"><bpmn:process id="P">'
            + Array.from({ length: n }, (_, i) => `<bpmn:exclusiveGateway id="G${i}" /><bpmn:sequenceFlow id="F${i}" sourceRef="G${i}" targetRef="G${(i + 1) % n}" />`).join('')
            + '</bpmn:process></bpmn:definitions>';
        const proto = window.Element.prototype;
        const original = proto.getAttribute;
        let reads = 0;
        proto.getAttribute = function (name) {
            reads += name === 'sourceRef' ? 1 : 0;
            return original.call(this, name);
        };
        try {
            new BpmnXmlComparator().compare(xml, xml);
        } finally {
            proto.getAttribute = original;
        }
        assert.equal(reads, 2 * n);
    });

    it('records a referenced definition on each referencing element', () => {
        const message = compare(replaceOnce(camunda, 'name="STATUS_CHANGED"', 'name="STATUS_UPDATED"'), camunda);
        const expected = {
            ownerType: 'bpmn:message', field: 'name', op: 'changed', key: 'bpmn:messageEventDefinition/messageRef',
            group: 'Message', ref: { type: 'bpmn:message', id: 'Message_1' }
        };
        assertHas(only(message, 'MessageStartEvent_1', c => c.field === 'name'), expected);
        assertHas(only(message, 'MessageEventDefinition_1'), expected);

        const error = compare(replaceOnce(camunda, 'errorCode="PAYMENT_FAILED"', 'errorCode="PAYMENT_DECLINED"'), camunda);
        for (const id of ['ErrorBoundaryEvent_1', 'ExternalTask_1']) {
            assertHas(only(error, id, c => c.ownerType === 'bpmn:error'), { field: 'errorCode', ref: { type: 'bpmn:error', id: 'Error_1' } });
        }
    });

    it('detects a changed signal on the elements that reference it', () => {
        const withSignal = name => replaceOnce(replaceOnce(camunda, '<bpmn:endEvent id="EndEvent_1">',
            '<bpmn:intermediateCatchEvent id="SignalCatch_1"><bpmn:signalEventDefinition id="SignalDef_1" signalRef="Signal_1" /></bpmn:intermediateCatchEvent>'
            + '<bpmn:intermediateThrowEvent id="SignalThrow_1"><bpmn:signalEventDefinition id="SignalDef_2" signalRef="Signal_1" /></bpmn:intermediateThrowEvent>'
            + '<bpmn:endEvent id="EndEvent_1">'),
        '</bpmn:definitions>', `<bpmn:signal id="Signal_1" name="${name}" /></bpmn:definitions>`);
        const result = compare(withSignal('SIGNAL_B'), withSignal('SIGNAL_A'));
        for (const id of ['SignalCatch_1', 'SignalThrow_1']) {
            assertHas(only(result, id, c => c.ownerType === 'bpmn:signal'),
                { ownerType: 'bpmn:signal', field: 'name', ref: { type: 'bpmn:signal', id: 'Signal_1' } });
        }
    });

    it('records process-level changes on their holder', () => {
        const mine = replaceOnce(camunda, '<bpmn:process id="Process_camunda" isExecutable="true">',
            '<bpmn:process id="Process_camunda" isExecutable="true" camunda:versionTag="v2">');
        assertHas(only(compare(mine, camunda), 'Process_camunda'), {
            elementType: 'bpmn:process', ownerType: 'bpmn:process', field: 'camunda:versionTag', op: 'added'
        });
    });

    it('records added and removed elements', () => {
        const added = compare(addedTask, base);
        const ids = added.missingShapeIds;
        assert.ok(ids.length > 0);
        for (const id of ids) {
            assertHas(only(added, id), { op: 'added', field: null });
        }
        assert.ok(ids.some(id => only(added, id).ownerType === 'bpmn:serviceTask'));
    });

    it('adds context facts', () => {
        const edited = replaceOnce(replaceOnce(camunda, '${approved == true}', '${approved == false}'),
            'name="No"', 'name="Nope"');
        const result = compare(edited, camunda);
        changesOf(result, 'Flow_yes').forEach(c => assert.equal(c.context.conditionEvaluated, true));
        assert.ok(changesOf(result, 'Flow_yes').length > 0);
        assert.ok(changesOf(result, 'Flow_no').length > 0);
        changesOf(result, 'Flow_no').forEach(c => assert.equal(c.context.conditionEvaluated, false));

        const parallel = edited.replace(/bpmn:exclusiveGateway/g, 'bpmn:parallelGateway');
        const afterParallel = changesOf(compare(parallel, camunda), 'Flow_yes');
        assert.ok(afterParallel.length > 0);
        afterParallel.forEach(c => assert.equal(c.context.conditionEvaluated, false));

        const association = compare(addedAssociation, base);
        assert.equal(only(association, 'Association_1').context.annotationLink, true);
    });

    it('marks the events that can be interrupting either way', () => {
        const withMessageBoundary = replaceOnce(camunda, '<bpmn:sequenceFlow id="Flow_start"',
            '<bpmn:boundaryEvent id="MessageBoundary_1" attachedToRef="ExternalTask_1"><bpmn:messageEventDefinition id="MsgDef_9" messageRef="Message_1" /></bpmn:boundaryEvent><bpmn:sequenceFlow id="Flow_start"');
        const interruptible = (id, edited) => changesOf(compare(edited, camunda), id).map(c => c.context?.interruptible === true);
        assert.equal(interruptible('MessageBoundary_1', withMessageBoundary).join(), 'true');
        assert.equal(interruptible('ErrorBoundaryEvent_1', replaceOnce(camunda, 'attachedToRef="ExternalTask_1"', 'attachedToRef="SendTask_1"')).join(), 'false');
        assert.equal(interruptible('EscalationStartEvent_1', replaceOnce(camunda, ' isInterrupting="false">\n        <bpmn:outgoing>Flow_event_sub', '>\n        <bpmn:outgoing>Flow_event_sub')).join(), 'true');
        assert.equal(interruptible('StartEvent_1', replaceOnce(camunda, '<bpmn:startEvent id="StartEvent_1"', '<bpmn:startEvent id="StartEvent_1" name="X"')).join(), 'false');
    });

    it('marks the loop and asynchronous facts', () => {
        const noLoop = replaceOnce(zeebe, /<bpmn:multiInstanceLoopCharacteristics>[\s\S]*?<\/bpmn:multiInstanceLoopCharacteristics>/.exec(zeebe)[0], '');
        const loopOn = records => records.map(c => c.context?.loopOnBothSides);
        const removed = changesOf(compare(noLoop, zeebe), 'MultiTask_1');
        assert.ok(removed.length > 0);
        assert.deepEqual([...new Set(loopOn(removed))], [false]);
        const collection = changesOf(compare(replaceOnce(zeebe, 'inputCollection="=items"', 'inputCollection="=other"'), zeebe), 'MultiTask_1');
        assert.ok(collection.length > 0);
        assert.deepEqual([...new Set(loopOn(collection))], [true]);
        const service = changesOf(compare(replaceOnce(camunda, '${serviceOneDelegate}', '${otherDelegate}'), camunda), 'ServiceTask_1');
        assert.ok(service.every(c => c.context?.loopOnBothSides === undefined));
        assert.ok(service.every(c => c.context?.asynchronous === true));
        const pay = changesOf(compare(replaceOnce(artifacts, 'com.acme.Pay', 'com.acme.Pay2'), artifacts), 'Task_Pay');
        assert.ok(pay.length > 0);
        assert.ok(pay.every(c => c.context?.asynchronous === undefined));
    });

    it('keeps both facts on an async gateway\'s reorder', () => {
        const asyncGateway = replaceOnce(camunda, '<bpmn:exclusiveGateway id="Gateway_1"', '<bpmn:exclusiveGateway id="Gateway_1" camunda:asyncBefore="true"');
        const no = asyncGateway.match(/ *<bpmn:sequenceFlow id="Flow_no".*\n/)[0];
        const maybe = '    <bpmn:sequenceFlow id="Flow_maybe" sourceRef="Gateway_1" targetRef="SendTask_1"><bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${maybe}</bpmn:conditionExpression></bpmn:sequenceFlow>\n';
        const withMaybe = replaceOnce(asyncGateway, no, no + maybe);
        const yes = withMaybe.match(/ *<bpmn:sequenceFlow id="Flow_yes"[\s\S]*?<\/bpmn:sequenceFlow>\n/)[0];
        const swapped = replaceOnce(replaceOnce(withMaybe, yes, '<!--yes-->'), maybe, yes).replace('<!--yes-->', maybe);
        const record = only(compare(swapped, withMaybe), 'Gateway_1', c => c.field === 'outgoingOrder');
        assert.equal(record.context.evaluationOrderChanged, true);
        assert.equal(record.context.asynchronous, true);
    });

    it('lists the differing ids under each subprocess', () => {
        const result = compare(replaceOnce(camunda, 'name="Inner task"', 'name="Renamed"'), camunda);
        assert.ok(result.subProcessChangedIds.get('SubProcess_1').has('SubTask_1'));
        assert.deepEqual(Array.from(result.subProcessChangedIds.keys()), Array.from(result.subProcessWithChangesIds));
    });

    it('tells whether the drawing differs', () => {
        assert.equal(compare(diBase, diBase).layoutChanged, false);
        const bounds = diBase.match(/<dc:Bounds x="(\d+)"/);
        assert.ok(bounds);
        assert.equal(compare(diBase.replace(bounds[0], '<dc:Bounds x="999"'), diBase).layoutChanged, true);
        assert.equal(compare(diRenamed, diBase).layoutChanged, false);
        assert.equal(compare(diBase.replace('id="StartEvent_1_di"', 'id="Other_di"'), diBase).layoutChanged, false);
    });

    it('lists every element the result lists, and only those', () => {
        const names = fs.readdirSync(E2E).filter(f => f.endsWith('.bpmn')).map(f => fs.readFileSync(path.join(E2E, f), 'utf8'));
        const docs = [camunda, zeebe, base, addedTask, addedAssociation, fixture('changed-condition.bpmn'),
            fixture('changed-name.bpmn'), fixture('reformatted-condition.bpmn'), ...names,
            camunda.replace(/bpmn:serviceTask/g, 'bpmn:userTask'), replaceOnce(camunda, 'name="STATUS_CHANGED"', 'name="X"')];
        for (const mine of docs) {
            for (const other of docs) {
                const result = compare(mine, other);
                const listed = new Set([...result.changedShapeIds, ...result.changedRowIds, ...result.changedProcessIds,
                    ...result.missingShapeIds, ...result.missingRowIds]);
                const withRecords = new Set(result.changes.map(c => c.elementId));
                assert.deepEqual([...listed].filter(id => !withRecords.has(id)).length, 0);
                assert.deepEqual([...withRecords].filter(id => !listed.has(id)).length, 0);
            }
        }
    });

    it('detects a changed group label', () => {
        const result = compare(replaceOnce(artifacts, 'value="Payment"', 'value="Payments"'), artifacts);
        assert.ok(result.changedShapeIds.includes('Group_1'));
        const record = only(result, 'Group_1');
        assertHas(record, { ownerType: 'bpmn:categoryValue', field: 'value', ref: { type: 'bpmn:categoryValue', id: 'CategoryValue_1' } });
    });

    it('reads a CDATA condition as text and ignores a comment', () => {
        const cdata = replaceOnce(camunda, '<bpmn:sequenceFlow id="Flow_no" name="No" sourceRef="Gateway_1" targetRef="MultiTask_1" />',
            '<bpmn:sequenceFlow id="Flow_no" name="No" sourceRef="Gateway_1" targetRef="MultiTask_1">'
            + '<bpmn:conditionExpression><![CDATA[${a < b}]]></bpmn:conditionExpression></bpmn:sequenceFlow>');
        assertHas(only(compare(cdata, camunda), 'Flow_no'),
            { ownerType: 'bpmn:conditionExpression', field: 'text', op: 'added', mine: '${a < b}' });
        assertHas(only(compare(camunda, cdata), 'Flow_no'),
            { ownerType: 'bpmn:conditionExpression', field: 'text', op: 'removed', other: '${a < b}' });

        const commented = replaceOnce(camunda, '<bpmn:endEvent id="EndEvent_1">',
            '<bpmn:endEvent id="EndEvent_1"><bpmn:documentation>x<!-- c --></bpmn:documentation>');
        assertHas(only(compare(commented, camunda), 'EndEvent_1'), { ownerType: 'bpmn:documentation', field: 'text', mine: 'x' });
    });

    it('compares CDATA and comments present on both sides', () => {
        const withCdata = text => replaceOnce(camunda, '${approved == true}', `<![CDATA[${text}]]>`);
        assertHas(only(compare(withCdata('a < b'), withCdata('a > b')), 'Flow_yes'),
            { ownerType: 'bpmn:conditionExpression', field: 'text', op: 'changed', mine: 'a < b', other: 'a > b' });
        assert.deepEqual(compare(withCdata('a < b'), withCdata('a < b')).changes.length, 0);
        const commented = replaceOnce(camunda, '${approved == true}', '${approved == true}<!-- note -->');
        assert.equal(compare(commented, camunda).changes.length, 0);
    });

    it('keeps a changed referenced definition when the reference sits in a set match', () => {
        // no id on the event definition, so the set match finds it identical on both sides
        const anonymous = replaceOnce(camunda, '<bpmn:messageEventDefinition id="MessageEventDefinition_1" messageRef="Message_1" />',
            '<bpmn:messageEventDefinition messageRef="Message_1" />');
        const documented = xml => replaceOnce(xml, '<bpmn:outgoing>Flow_message_sub</bpmn:outgoing>',
            '<bpmn:documentation>doc</bpmn:documentation><bpmn:outgoing>Flow_message_sub</bpmn:outgoing>');
        const renamed = replaceOnce(anonymous, 'name="STATUS_CHANGED"', 'name="STATUS_UPD"');
        for (const [mine, other, [after, before]] of [[documented(renamed), anonymous, ['STATUS_UPD', 'STATUS_CHANGED']],
            [anonymous, documented(renamed), ['STATUS_CHANGED', 'STATUS_UPD']]]) {
            const result = compare(mine, other);
            assertHas(only(result, 'MessageStartEvent_1', c => c.ownerType === 'bpmn:message'), {
                field: 'name', op: 'changed', mine: after, other: before, ref: { type: 'bpmn:message', id: 'Message_1' } });
            assert.equal(changesOf(result, 'MessageStartEvent_1').length, 2, JSON.stringify(changesOf(result, 'MessageStartEvent_1')));
        }
        const docOnly = compare(documented(anonymous), anonymous);
        assertHas(only(docOnly, 'MessageStartEvent_1'), { ownerType: 'bpmn:documentation', field: 'text', op: 'added' });
    });

    it('keeps the propagation group of a called element paired in a set match', () => {
        const element = '<zeebe:calledElement processId="PaymentC8" propagateAllChildVariables="false" />';
        const propagating = replaceOnce(zeebe, element, element.replace('"false"', '"true"'));
        const withProperty = xml => xml.replace(/<zeebe:calledElement [^>]*\/>/,
            match => `${match}<zeebe:properties><zeebe:property name="a" value="b" /></zeebe:properties>`);
        const documented = xml => replaceOnce(xml, '<bpmn:callActivity id="CallActivity_1" name="Payment">',
            '<bpmn:callActivity id="CallActivity_1" name="Payment"><bpmn:documentation>d</bpmn:documentation>');
        for (const head of [withProperty(propagating), documented(propagating)]) {
            for (const [mine, other] of [[head, zeebe], [zeebe, head]]) {
                assertHas(only(compare(mine, other), 'CallActivity_1', c => c.field === 'propagateAllChildVariables'),
                    { key: 'zeebe:calledElement/propagateAllChildVariables', group: 'Output propagation' });
            }
        }
        const retargeted = withProperty(replaceOnce(zeebe, element, element.replace('PaymentC8', 'Other')));
        assertHas(only(compare(retargeted, zeebe), 'CallActivity_1', c => c.field === 'processId'),
            { key: 'zeebe:calledElement', group: 'Called element' });
    });

    it('compares text split by CDATA or a comment as one value', () => {
        const split = text => replaceOnce(camunda, '${approved == true}', text);
        for (const changed of ['${approved <![CDATA[== false]]>}', '${approved <!--c-->== false}']) {
            assertHas(only(compare(split(changed), camunda), 'Flow_yes'), { ownerType: 'bpmn:conditionExpression',
                field: 'text', op: 'changed', mine: '${approved == false}', other: '${approved == true}' });
            assertHas(only(compare(camunda, split(changed)), 'Flow_yes'), { ownerType: 'bpmn:conditionExpression',
                field: 'text', op: 'changed', mine: '${approved == true}', other: '${approved == false}' });
            assert.ok(compare(split(changed), camunda).nodeIdToDiffsMap.get('Flow_yes').includes('Condition'));
        }
        for (const same of ['${approved <![CDATA[== true]]>}', '${approved <!--c-->== true}']) {
            assert.equal(compare(split(same), camunda).changes.length, 0);
            assert.equal(compare(camunda, split(same)).changes.length, 0);
        }
        assertHas(only(compare(split(''), camunda), 'Flow_yes'), { ownerType: 'bpmn:conditionExpression',
            field: 'text', op: 'changed', mine: '', other: '${approved == true}' });
        assertHas(only(compare(camunda, split('')), 'Flow_yes'), { ownerType: 'bpmn:conditionExpression',
            field: 'text', op: 'changed', mine: '${approved == true}', other: '' });
    });

    it('keys an entry of a paired container by its whole node', () => {
        const mine = replaceOnce(replaceOnce(camunda, 'name="messageTemplate"', 'name="tpl"'),
            '<bpmn:extensionElements>\n        <camunda:inputOutput>',
            '<bpmn:documentation>d</bpmn:documentation><bpmn:extensionElements>\n        <camunda:inputOutput>');
        const changes = changesOf(compare(mine, camunda), 'SendTask_1');
        assertHas(changes.find(c => c.field === 'name'),
            { ownerType: 'camunda:inputParameter', key: 'camunda:inputParameter', group: 'Inputs' });
    });
});

describe('BpmnXmlComparator multi-instance defaults', () => {
    it('an explicit isSequential="false" is no change', () => {
        const explicit = replaceOnce(zeebe, '<bpmn:multiInstanceLoopCharacteristics>',
            '<bpmn:multiInstanceLoopCharacteristics isSequential="false">');
        for (const [mine, other] of [[explicit, zeebe], [zeebe, explicit]]) {
            assert.deepEqual(JSON.parse(JSON.stringify(compare(mine, other).changes)), []);
        }
    });
});
