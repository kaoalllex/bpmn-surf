'use strict';

// Property-group mapping and structural detection of BpmnXmlComparator
// on Camunda-specific constructs (fixture: camunda-base.bpmn).
// One test = one change type, built as a single string replacement of the base.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope, fixture, mapToObject } = require('#scope');

const { BpmnXmlComparator } = createScope();

const base = fixture('camunda-base.bpmn');

// Builds a one-change variant of camunda-base.bpmn.
// Throws if the anchor is gone or ambiguous, so a fixture edit fails loudly here, not in asserts.
function variant(oldString, newString) {
    if (!base.includes(oldString)) {
        throw new Error(`camunda-base.bpmn does not contain the anchor: ${oldString}`);
    }
    if (base.indexOf(oldString) !== base.lastIndexOf(oldString)) {
        throw new Error(`camunda-base.bpmn contains the anchor more than once: ${oldString}`);
    }
    return base.replace(oldString, newString);
}

function compare(myXml, otherXml) {
    return new BpmnXmlComparator().compare(myXml, otherXml);
}

// Rebuilds the nested Map(id -> Map(group -> [{label, changed}])) as a host-side
// plain object so cross-realm assert.deepEqual works (see scope.js#mapToObject).
function mappingChangesToObject(map) {
    const obj = {};
    for (const [id, groupMap] of map) {
        obj[id] = {};
        for (const [group, descriptors] of groupMap) {
            obj[id][group] = Array.from(descriptors, d => ({ label: d.label, changed: d.changed }));
        }
    }
    return obj;
}

function assertNoDiffs(result) {
    assert.deepEqual(Array.from(result.missingShapeIds), []);
    assert.deepEqual(Array.from(result.missingRowIds), []);
    assert.deepEqual(Array.from(result.changedShapeIds), []);
    assert.deepEqual(Array.from(result.changedRowIds), []);
    assert.equal(result.nodeIdToDiffsMap.size, 0);
}

const twoPools = (xml, two, secondId = 'Process_two') => xml.replace('<bpmn:process ',
    '<bpmn:collaboration id="Collab_1"><bpmn:participant id="Pool_1" processRef="Process_camunda" />'
    + `<bpmn:participant id="Pool_2" processRef="${secondId}" /></bpmn:collaboration>`
    + `<bpmn:process id="${secondId}" isExecutable="false">${two}</bpmn:process><bpmn:process `);
const TWO = (name) => `<bpmn:task id="Two_1" name="${name}" />`;

describe('BpmnXmlComparator camunda fixture sanity', () => {
    it('finds no diffs for identical documents', () => {
        assertNoDiffs(compare(base, base));
    });
});

// The nested children of extensionElements are where indentation used to leak into
// the diff: the walk pairs children by position, so the whitespace an indented
// document adds inside them made every such element read as changed (FEAT-0031 —
// the edit baseline is compact, the recompute indented).
const compact = (xml) => xml.replace(/>\s+</g, '><');

describe('BpmnXmlComparator indentation of extension elements', () => {
    it('finds no diffs between a compact document and its indented twin', () => {
        assertNoDiffs(compare(compact(base), base));
    });

    it('still detects a changed extension element between the two forms', () => {
        const changed = variant('<camunda:in source="varIn" target="varIn" />',
                                '<camunda:in source="varIn" target="varRenamed" />');
        const result = compare(compact(changed), base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['CallActivity_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['In mappings'] });
    });
});

describe('BpmnXmlComparator property group: Implementation', () => {
    it('maps a changed camunda:class to Implementation', () => {
        const withClass = name => variant('camunda:delegateExpression="${serviceOneDelegate}"', `camunda:class="${name}"`);
        const result = compare(withClass('com.acme.One'), withClass('com.acme.Two'));
        assert.deepEqual(Array.from(result.changedShapeIds), ['ServiceTask_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { ServiceTask_1: ['Implementation'] });
    });
});

describe('BpmnXmlComparator property group: Asynchronous continuations', () => {
    it('detects removed camunda:asyncBefore on a service task', () => {
        const changed = variant(
            'camunda:asyncBefore="true" camunda:delegateExpression="${serviceOneDelegate}"',
            'camunda:delegateExpression="${serviceOneDelegate}"');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['ServiceTask_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { ServiceTask_1: ['Asynchronous continuations'] });
    });

    it('detects added camunda:asyncAfter on a service task', () => {
        const changed = variant(
            'camunda:asyncBefore="true" camunda:delegateExpression="${serviceOneDelegate}"',
            'camunda:asyncBefore="true" camunda:asyncAfter="true" camunda:delegateExpression="${serviceOneDelegate}"');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { ServiceTask_1: ['Asynchronous continuations'] });
    });

    it('detects added camunda:exclusive on a service task', () => {
        const changed = variant(
            'camunda:asyncBefore="true" camunda:delegateExpression="${serviceOneDelegate}"',
            'camunda:asyncBefore="true" camunda:exclusive="false" camunda:delegateExpression="${serviceOneDelegate}"');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { ServiceTask_1: ['Asynchronous continuations'] });
    });

    // Stating a schema default (camunda-bpmn-moddle AsyncCapable) changes nothing
    for (const [label, from, to] of [
        ['asyncAfter="false" on a service task',
            'camunda:asyncBefore="true" camunda:delegateExpression="${serviceOneDelegate}"',
            'camunda:asyncBefore="true" camunda:asyncAfter="false" camunda:delegateExpression="${serviceOneDelegate}"'],
        ['exclusive="true" on a service task',
            'camunda:asyncBefore="true" camunda:delegateExpression="${serviceOneDelegate}"',
            'camunda:asyncBefore="true" camunda:exclusive="true" camunda:delegateExpression="${serviceOneDelegate}"'],
        ['asyncBefore="false" on a gateway',
            '<bpmn:exclusiveGateway id="Gateway_1" name="Approved?" default="Flow_no">',
            '<bpmn:exclusiveGateway id="Gateway_1" name="Approved?" camunda:asyncBefore="false" default="Flow_no">'],
        ['exclusive="true" on the multi-instance body',
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="items"',
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:exclusive="true" camunda:collection="items"']
    ]) {
        it(`reports no change for an explicit default ${label}`, () => {
            const changed = variant(from, to);
            assertNoDiffs(compare(changed, base));
            assertNoDiffs(compare(base, changed));
        });
    }

    it('detects added camunda:asyncBefore on a gateway', () => {
        const changed = variant(
            '<bpmn:exclusiveGateway id="Gateway_1" name="Approved?" default="Flow_no">',
            '<bpmn:exclusiveGateway id="Gateway_1" name="Approved?" camunda:asyncBefore="true" default="Flow_no">');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['Gateway_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { Gateway_1: ['Asynchronous continuations'] });
    });
});

describe('BpmnXmlComparator property group: Implementation', () => {
    it('detects changed delegate expression value', () => {
        const changed = variant('${serviceOneDelegate}', '${anotherDelegate}');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['ServiceTask_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { ServiceTask_1: ['Implementation'] });
    });

    it('detects implementation type switch from delegateExpression to expression', () => {
        const changed = variant(
            'camunda:delegateExpression="${serviceOneDelegate}"',
            'camunda:expression="${serviceOneExpression}"');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['ServiceTask_1']);
        // Both the added and the removed attribute map to the same group (no dedup)
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { ServiceTask_1: ['Implementation'] });
    });
});

describe('BpmnXmlComparator property group: Documentation', () => {
    it('detects added bpmn:documentation', () => {
        const changed = variant(
            '<bpmn:incoming>Flow_start</bpmn:incoming>',
            '<bpmn:documentation>some docs</bpmn:documentation>\n      <bpmn:incoming>Flow_start</bpmn:incoming>');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['ServiceTask_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { ServiceTask_1: ['Documentation'] });
    });

    it('detects a changed text that merely contains an id attribute', () => {
        const io = (text, extra = '') => variant(
            '<camunda:in sourceExpression="${item.id}" target="itemId" />',
            `<camunda:inputOutput><camunda:inputParameter name="P"><camunda:script scriptFormat="js">see id="${text}"</camunda:script></camunda:inputParameter></camunda:inputOutput>${extra}`);
        // the extra sibling makes the children be matched by markup, not by position
        const result = compare(io('x', '<camunda:out source="a" target="b" />'), io('y'));
        assert.deepEqual([...result.nodeIdToDiffsMap.get('CallActivity_1')].sort(), ['Inputs', 'Out mappings']);
    });
});

describe('BpmnXmlComparator property group: Multi-instance', () => {
    it('detects changed camunda:elementVariable', () => {
        const changed = variant('camunda:elementVariable="item" />', 'camunda:elementVariable="item2" />');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['MultiTask_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { MultiTask_1: ['Multi-instance'] });
    });

    it('detects changed camunda:collection', () => {
        const changed = variant('camunda:collection="items"', 'camunda:collection="otherItems"');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { MultiTask_1: ['Multi-instance'] });
    });

    it('detects added loopCardinality and completionCondition', () => {
        const changed = variant(
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="items" camunda:elementVariable="item" />',
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="items" camunda:elementVariable="item">\n' +
            '        <bpmn:loopCardinality xsi:type="bpmn:tFormalExpression">3</bpmn:loopCardinality>\n' +
            '        <bpmn:completionCondition xsi:type="bpmn:tFormalExpression">${done}</bpmn:completionCondition>\n' +
            '      </bpmn:multiInstanceLoopCharacteristics>');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['MultiTask_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { MultiTask_1: ['Multi-instance'] });
    });

    // The multi-instance body's own async flags sit in the Multi-instance group,
    // not in the activity's Asynchronous continuations
    it('maps the multi-instance body\'s asyncBefore/asyncAfter/exclusive to Multi-instance', () => {
        const changed = variant(
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="items"',
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncAfter="true" camunda:exclusive="false" camunda:collection="items"');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
            MultiTask_1: ['Multi-instance']
        });
    });

    it('detects added/removed multiInstanceLoopCharacteristics', () => {
        const plain = variant(
            '\n      <bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="items" camunda:elementVariable="item" />',
            '');
        assert.deepEqual(mapToObject(compare(base, plain).nodeIdToDiffsMap), { MultiTask_1: ['Multi-instance'] });
        assert.deepEqual(mapToObject(compare(plain, base).nodeIdToDiffsMap), { MultiTask_1: ['Multi-instance'] });
    });

    it('detects added multiInstanceLoopCharacteristics on a subprocess', () => {
        const plain = variant(
            '\n      <bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="subItems" camunda:elementVariable="subItem" />',
            '');
        assert.deepEqual(mapToObject(compare(base, plain).nodeIdToDiffsMap), { SubProcess_1: ['Multi-instance'] });
    });

    it('marks an added standard loop as changed with no property group (the panel has none)', () => {
        const changed = variant(
            '<bpmn:outgoing>Flow_to_gateway</bpmn:outgoing>\n',
            '<bpmn:outgoing>Flow_to_gateway</bpmn:outgoing>\n      <bpmn:standardLoopCharacteristics />\n');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['ServiceTask_1']);
        assert.equal(result.nodeIdToDiffsMap.size, 0);
    });
});

describe('BpmnXmlComparator subprocess comparison rules', () => {
    it('detects multi-instance attribute change on the subprocess itself', () => {
        const changed = variant(
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="subItems" camunda:elementVariable="subItem" />',
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:asyncAfter="true" camunda:collection="subItems" camunda:elementVariable="subItem" />');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['SubProcess_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { SubProcess_1: ['Multi-instance'] });
    });

    it('detects added extensionElements on the subprocess itself', () => {
        const changed = variant(
            '<bpmn:subProcess id="SubProcess_1" name="Sub process one" camunda:asyncBefore="true">',
            '<bpmn:subProcess id="SubProcess_1" name="Sub process one" camunda:asyncBefore="true">\n' +
            '      <bpmn:extensionElements>\n' +
            '        <camunda:executionListener class="com.example.Listener" event="start" />\n' +
            '      </bpmn:extensionElements>');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['SubProcess_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { SubProcess_1: ['Execution listeners'] });
    });

    // BUG-0010: the leaf stays the only changed shape (its own highlight must not be
    // lost again), the enclosing subprocess is reported separately as containing changes.
    it('flags a changed inner element and marks the enclosing subprocess as containing changes', () => {
        const changed = variant('name="Inner task"', 'name="Inner task renamed"');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['SubTask_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { SubTask_1: ['General'] });
        assert.deepEqual(Array.from(result.subProcessWithChangesIds), ['SubProcess_1']);
    });

    it('detects an element added inside a subprocess and marks the subprocess as containing changes', () => {
        const changed = variant(
            '      <bpmn:sequenceFlow id="Flow_sub_end" sourceRef="SubTask_1" targetRef="SubEndEvent_1" />\n',
            '      <bpmn:sequenceFlow id="Flow_sub_end" sourceRef="SubTask_1" targetRef="SubEndEvent_1" />\n' +
            '      <bpmn:serviceTask id="SubTask_2" name="Inner task two" />\n');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.missingShapeIds), ['SubTask_2']);
        assert.deepEqual(Array.from(result.changedShapeIds), []);
        assert.deepEqual(Array.from(result.subProcessWithChangesIds), ['SubProcess_1']);
    });

    it('marks the subprocess on the side that lost a child', () => {
        const withExtraChild = variant(
            '      <bpmn:sequenceFlow id="Flow_sub_end" sourceRef="SubTask_1" targetRef="SubEndEvent_1" />\n',
            '      <bpmn:sequenceFlow id="Flow_sub_end" sourceRef="SubTask_1" targetRef="SubEndEvent_1" />\n' +
            '      <bpmn:serviceTask id="SubTask_2" name="Inner task two" />\n');
        const result = compare(base, withExtraChild);
        assert.deepEqual(Array.from(result.missingShapeIds), []);
        assert.deepEqual(Array.from(result.changedShapeIds), []);
        assert.deepEqual(Array.from(result.subProcessWithChangesIds), ['SubProcess_1']);
    });

    it('marks every enclosing subprocess of a deeply nested change', () => {
        const nested = variant(
            '      <bpmn:sequenceFlow id="Flow_sub_end" sourceRef="SubTask_1" targetRef="SubEndEvent_1" />\n',
            '      <bpmn:sequenceFlow id="Flow_sub_end" sourceRef="SubTask_1" targetRef="SubEndEvent_1" />\n' +
            '      <bpmn:subProcess id="InnerSubProcess_1">\n' +
            '        <bpmn:task id="DeepTask_1" name="Deep task" />\n' +
            '      </bpmn:subProcess>\n');
        const result = compare(nested.replace('name="Deep task"', 'name="Deep task renamed"'), nested);
        assert.deepEqual(Array.from(result.changedShapeIds), ['DeepTask_1']);
        assert.deepEqual(Array.from(result.subProcessWithChangesIds).sort(), ['InnerSubProcess_1', 'SubProcess_1']);
    });

    it('does not mark a subprocess that is itself added', () => {
        const changed = variant(
            '      <bpmn:sequenceFlow id="Flow_sub_end" sourceRef="SubTask_1" targetRef="SubEndEvent_1" />\n',
            '      <bpmn:sequenceFlow id="Flow_sub_end" sourceRef="SubTask_1" targetRef="SubEndEvent_1" />\n' +
            '      <bpmn:subProcess id="InnerSubProcess_1">\n' +
            '        <bpmn:task id="DeepTask_1" name="Deep task" />\n' +
            '      </bpmn:subProcess>\n');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.missingShapeIds).sort(), ['DeepTask_1', 'InnerSubProcess_1']);
        assert.deepEqual(Array.from(result.subProcessWithChangesIds), ['SubProcess_1']);
    });

    it('marks a subprocess that is changed itself and also contains a change', () => {
        const changed = variant('name="Sub process one"', 'name="Sub process renamed"')
            .replace('name="Inner task"', 'name="Inner task renamed"');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds).sort(), ['SubProcess_1', 'SubTask_1']);
        assert.deepEqual(Array.from(result.subProcessWithChangesIds), ['SubProcess_1']);
    });

    it('does not count the subprocess\'s own multi-instance node as a change inside it', () => {
        const withMilcId = variant(
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="subItems"',
            '<bpmn:multiInstanceLoopCharacteristics id="SubMilc_1" camunda:asyncBefore="true" camunda:collection="subItems"');
        const result = compare(withMilcId.replace('camunda:collection="subItems"', 'camunda:collection="otherItems"'), withMilcId);
        assert.ok(Array.from(result.changedShapeIds).includes('SubProcess_1'));
        assert.deepEqual(Array.from(result.subProcessWithChangesIds), []);
    });

    it('marks no subprocess when nothing inside one changed', () => {
        const changed = variant('name="Sub process one"', 'name="Sub process renamed"');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['SubProcess_1']);
        assert.deepEqual(Array.from(result.subProcessWithChangesIds), []);
    });
});

describe('BpmnXmlComparator property group: Execution listeners', () => {
    it('detects removed execution listener', () => {
        const changed = variant(
            '        <camunda:executionListener delegateExpression="${callListener}" event="start" />\n',
            '');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['CallActivity_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['Execution listeners'] });
    });

    it('detects changed execution listener delegate expression', () => {
        const changed = variant('${callListener}', '${otherListener}');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['Execution listeners'] });
    });
});

describe('BpmnXmlComparator property group: Called element', () => {
    it('detects changed calledElement', () => {
        const changed = variant('calledElement="CalledProcess"', 'calledElement="OtherProcess"');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['CallActivity_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['Called element'] });
    });

    it('detects changed business key', () => {
        const changed = variant('#{execution.processBusinessKey}', '#{execution.parentBusinessKey}');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['Called element'] });
    });
});

describe('BpmnXmlComparator property groups: In mappings / Out mappings', () => {
    it('detects removed camunda:in mapping', () => {
        const changed = variant('        <camunda:in source="varIn" target="varIn" />\n', '');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['CallActivity_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['In mappings'] });
    });

    it('detects removed camunda:out mapping', () => {
        const changed = variant('        <camunda:out source="varOut" target="varOut" />\n', '');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['Out mappings'] });
    });

    it('detects changed camunda:in sourceExpression', () => {
        const changed = variant('${item.id}', '${item.code}');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['In mappings'] });
    });

    it('detects a camunda:in replaced by camunda:out (child count unchanged)', () => {
        const changed = variant(
            '<camunda:in source="varIn" target="varIn" />',
            '<camunda:out source="varIn" target="varIn" />');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['CallActivity_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['Out mappings', 'In mappings'] });
    });

    it('detects a camunda:in replaced by an inputOutput block (child count unchanged)', () => {
        const changed = variant(
            '<camunda:in sourceExpression="${item.id}" target="itemId" />',
            '<camunda:inputOutput>\n' +
            '          <camunda:inputParameter name="Input_1" />\n' +
            '          <camunda:outputParameter name="Output_1" />\n' +
            '        </camunda:inputOutput>');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['CallActivity_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['Inputs', 'Outputs', 'In mappings'] });
    });

    it('ignores reordering of unchanged extension elements with different tags', () => {
        const changed = variant(
            '<camunda:in sourceExpression="${item.id}" target="itemId" />\n' +
            '        <camunda:out source="varOut" target="varOut" />',
            '<camunda:out source="varOut" target="varOut" />\n' +
            '        <camunda:in sourceExpression="${item.id}" target="itemId" />');
        assertNoDiffs(compare(changed, base));
    });
});

describe('BpmnXmlComparator per-entry list group changes (nodeIdToMappingChanges)', () => {
    it('marks an in mapping present only in the shown version as not-changed (added/removed)', () => {
        // Comparing base (has varIn) against a version without it: varIn is only in the shown side
        const other = variant('        <camunda:in source="varIn" target="varIn" />\n', '');
        const result = compare(base, other);
        assert.deepEqual(mappingChangesToObject(result.nodeIdToMappingChanges), {
            CallActivity_1: { 'In mappings': [{ label: 'varIn', changed: false }] }
        });
    });

    it('emits no entry descriptor for a mapping absent from the shown version (only the group highlight)', () => {
        // The shown (my) version lacks varIn; a removed entry has no list item in the panel
        const changed = variant('        <camunda:in source="varIn" target="varIn" />\n', '');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['In mappings'] });
        assert.equal(result.nodeIdToMappingChanges.size, 0);
    });

    it('marks an in mapping with the same target but changed content as changed', () => {
        const changed = variant('${item.id}', '${item.code}');
        const result = compare(changed, base);
        assert.deepEqual(mappingChangesToObject(result.nodeIdToMappingChanges), {
            CallActivity_1: { 'In mappings': [{ label: 'itemId', changed: true }] }
        });
    });

    it('marks an out mapping present only in the shown version', () => {
        const other = variant('        <camunda:out source="varOut" target="varOut" />\n', '');
        const result = compare(base, other);
        assert.deepEqual(mappingChangesToObject(result.nodeIdToMappingChanges), {
            CallActivity_1: { 'Out mappings': [{ label: 'varOut', changed: false }] }
        });
    });

    it('marks a changed input parameter by its name', () => {
        const changed = variant('TEMPLATE_ONE', 'TEMPLATE_TWO');
        const result = compare(changed, base);
        assert.deepEqual(mappingChangesToObject(result.nodeIdToMappingChanges), {
            SendTask_1: { Inputs: [{ label: 'messageTemplate', changed: true }] }
        });
    });

    it('emits no entry descriptor for a propagate-all (variables="all") in mapping, leaving only the group highlight', () => {
        const changed = variant(
            '        <camunda:in source="varIn" target="varIn" />\n',
            '        <camunda:in source="varIn" target="varIn" />\n' +
            '        <camunda:in variables="all" />\n');
        const result = compare(changed, base);
        // The panel shows propagate-all in its own group, not among the mappings, and it
        // is not a list entry there — so a whole-group highlight and no descriptor
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap),
            { CallActivity_1: ['In mapping propagation'] });
        assert.equal(result.nodeIdToMappingChanges.size, 0);
    });
});

describe('BpmnXmlComparator property groups: Inputs / Outputs / Extension properties', () => {
    it('detects changed input parameter value', () => {
        const changed = variant('TEMPLATE_ONE', 'TEMPLATE_TWO');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['SendTask_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { SendTask_1: ['Inputs'] });
    });

    it('detects added output parameter', () => {
        const changed = variant(
            '<camunda:inputParameter name="messageTemplate">TEMPLATE_ONE</camunda:inputParameter>',
            '<camunda:inputParameter name="messageTemplate">TEMPLATE_ONE</camunda:inputParameter>\n' +
            '          <camunda:outputParameter name="result" />');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { SendTask_1: ['Outputs'] });
    });

    it('detects removed inputOutput block (unwrapped to the Inputs group)', () => {
        const changed = variant(
            '      <bpmn:extensionElements>\n' +
            '        <camunda:inputOutput>\n' +
            '          <camunda:inputParameter name="messageTemplate">TEMPLATE_ONE</camunda:inputParameter>\n' +
            '        </camunda:inputOutput>\n' +
            '      </bpmn:extensionElements>\n',
            '');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['SendTask_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { SendTask_1: ['Inputs'] });
    });

    it('detects added camunda:properties', () => {
        const changed = variant(
            '        <camunda:executionListener delegateExpression="${callListener}" event="start" />\n      </bpmn:extensionElements>',
            '        <camunda:executionListener delegateExpression="${callListener}" event="start" />\n' +
            '        <camunda:properties>\n' +
            '          <camunda:property name="prop1" />\n' +
            '        </camunda:properties>\n' +
            '      </bpmn:extensionElements>');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { CallActivity_1: ['Extension properties'] });
    });
});

describe('BpmnXmlComparator property group: Timer', () => {
    it('detects changed timer duration (flags the event and its definition node)', () => {
        const changed = variant('P5D', 'P10D');
        const result = compare(changed, base);
        // The timerEventDefinition has its own id, so it is reported alongside the event
        assert.deepEqual(Array.from(result.changedShapeIds), ['TimerEvent_1', 'TimerEventDefinition_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
            TimerEvent_1: ['Timer'],
            TimerEventDefinition_1: ['Timer']
        });
    });

    for (const [type, value] of [['timeCycle', 'R3/PT10H'], ['timeDate', '2026-01-01T00:00:00Z']]) {
        it(`detects a timer switched to ${type}`, () => {
            const changed = variant(
                '<bpmn:timeDuration xsi:type="bpmn:tFormalExpression">P5D</bpmn:timeDuration>',
                `<bpmn:${type} xsi:type="bpmn:tFormalExpression">${value}</bpmn:${type}>`);
            const result = compare(changed, base);
            // One diff for the removed timeDuration, one for the added element
            assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
                TimerEvent_1: ['Timer'],
                TimerEventDefinition_1: ['Timer']
            });
        });
    }

    it('keeps Timer on the event when another child changes alongside the timer', () => {
        // A child added to the event sends it down the set-based path, which reports
        // the whole changed timerEventDefinition rather than its timeDuration
        const changed = variant(
            '<bpmn:incoming>Flow_to_timer</bpmn:incoming>\n      <bpmn:outgoing>Flow_to_conditional</bpmn:outgoing>\n' +
            '      <bpmn:timerEventDefinition id="TimerEventDefinition_1">\n' +
            '        <bpmn:timeDuration xsi:type="bpmn:tFormalExpression">P5D</bpmn:timeDuration>',
            '<bpmn:documentation>Wait</bpmn:documentation>\n' +
            '      <bpmn:incoming>Flow_to_timer</bpmn:incoming>\n      <bpmn:outgoing>Flow_to_conditional</bpmn:outgoing>\n' +
            '      <bpmn:timerEventDefinition id="TimerEventDefinition_1">\n' +
            '        <bpmn:timeDuration xsi:type="bpmn:tFormalExpression">P10D</bpmn:timeDuration>');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
            TimerEvent_1: ['Documentation', 'Timer'],
            TimerEventDefinition_1: ['Timer']
        });
    });
});

describe('BpmnXmlComparator property group: Condition (conditional event)', () => {
    it('detects changed camunda:variableName', () => {
        const changed = variant('camunda:variableName="allDone"', 'camunda:variableName="allFinished"');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['ConditionalEvent_1', 'ConditionalEventDefinition_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
            ConditionalEvent_1: ['Condition'],
            ConditionalEventDefinition_1: ['Condition']
        });
    });

    it('detects changed condition body', () => {
        const changed = variant('${allDone}', '${allDoneForReal}');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
            ConditionalEvent_1: ['Condition'],
            ConditionalEventDefinition_1: ['Condition']
        });
    });
});

describe('BpmnXmlComparator property group: Job execution', () => {
    it('detects added camunda:jobPriority', () => {
        const changed = variant(
            'camunda:asyncBefore="true" camunda:delegateExpression="${multiDelegate}"',
            'camunda:asyncBefore="true" camunda:jobPriority="1" camunda:delegateExpression="${multiDelegate}"');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['MultiTask_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { MultiTask_1: ['Job execution'] });
    });

    it('detects added camunda:failedJobRetryTimeCycle', () => {
        const changed = variant(
            '      <bpmn:incoming>Flow_no</bpmn:incoming>',
            '      <bpmn:extensionElements>\n' +
            '        <camunda:failedJobRetryTimeCycle>R3/PT1M</camunda:failedJobRetryTimeCycle>\n' +
            '      </bpmn:extensionElements>\n' +
            '      <bpmn:incoming>Flow_no</bpmn:incoming>');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { MultiTask_1: ['Job execution'] });
    });

    // The multi-instance body has a retry time cycle of its own, shown in the Multi-instance group
    describe('camunda:failedJobRetryTimeCycle of the multi-instance body', () => {
        const withMultiInstanceRetry = (cycle) => variant(
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="items" camunda:elementVariable="item" />',
            '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="items" camunda:elementVariable="item">\n' +
            '        <bpmn:extensionElements>\n' +
            `          <camunda:failedJobRetryTimeCycle>${cycle}</camunda:failedJobRetryTimeCycle>\n` +
            '        </bpmn:extensionElements>\n' +
            '      </bpmn:multiInstanceLoopCharacteristics>');

        it('maps a changed one to Multi-instance', () => {
            const result = compare(withMultiInstanceRetry('R5/PT1M'), withMultiInstanceRetry('R3/PT1M'));
            assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { MultiTask_1: ['Multi-instance'] });
        });

        it('maps an added one to Multi-instance', () => {
            const result = compare(withMultiInstanceRetry('R3/PT1M'), base);
            assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { MultiTask_1: ['Multi-instance'] });
        });

        it('maps one added on a subprocess to Multi-instance', () => {
            const changed = variant(
                '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="subItems" camunda:elementVariable="subItem" />',
                '<bpmn:multiInstanceLoopCharacteristics camunda:asyncBefore="true" camunda:collection="subItems" camunda:elementVariable="subItem">' +
                '<bpmn:extensionElements><camunda:failedJobRetryTimeCycle>R3/PT1M</camunda:failedJobRetryTimeCycle></bpmn:extensionElements>' +
                '</bpmn:multiInstanceLoopCharacteristics>');
            assert.deepEqual(mapToObject(compare(changed, base).nodeIdToDiffsMap), { SubProcess_1: ['Multi-instance'] });
            assert.deepEqual(mapToObject(compare(base, changed).nodeIdToDiffsMap), { SubProcess_1: ['Multi-instance'] });
        });

        it('keeps a changed retry cycle of the activity itself in Job execution', () => {
            const withActivityRetry = (cycle) => variant(
                '      <bpmn:incoming>Flow_no</bpmn:incoming>',
                '      <bpmn:extensionElements>\n' +
                `        <camunda:failedJobRetryTimeCycle>${cycle}</camunda:failedJobRetryTimeCycle>\n` +
                '      </bpmn:extensionElements>\n' +
                '      <bpmn:incoming>Flow_no</bpmn:incoming>');
            const result = compare(withActivityRetry('R5/PT1M'), withActivityRetry('R3/PT1M'));
            assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { MultiTask_1: ['Job execution'] });
        });
    });
});

describe('BpmnXmlComparator property group: Message', () => {
    it('detects renamed message and flags the referencing event', () => {
        const changed = variant('name="STATUS_CHANGED"', 'name="STATUS_CHANGED_V2"');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds), ['MessageStartEvent_1', 'MessageEventDefinition_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
            MessageStartEvent_1: ['Message'],
            MessageEventDefinition_1: ['Message']
        });
    });
});

describe('BpmnXmlComparator property group: Escalation', () => {
    it('detects renamed escalation and flags only the events referencing it', () => {
        const changed = variant(
            'name="START_CHECKS" escalationCode="START_CHECKS"',
            'name="START_CHECKS_V2" escalationCode="START_CHECKS_V2"');
        const result = compare(changed, base);
        // EscalationStartEvent_1 references the untouched Escalation_2 and must stay clean
        assert.deepEqual(Array.from(result.changedShapeIds), ['EscalationThrowEvent_1', 'EscalationEventDefinition_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
            EscalationThrowEvent_1: ['Escalation'],
            EscalationEventDefinition_1: ['Escalation']
        });
    });

    it('detects escalation rename in both comparison directions', () => {
        const changed = variant(
            'name="HANDLE_PROBLEM" escalationCode="HANDLE_PROBLEM"',
            'name="HANDLE_PROBLEM_V2" escalationCode="HANDLE_PROBLEM_V2"');
        const result = compare(base, changed);
        assert.deepEqual(Array.from(result.changedShapeIds), ['EscalationStartEvent_1', 'EscalationEventDefinition_2']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
            EscalationStartEvent_1: ['Escalation'],
            EscalationEventDefinition_2: ['Escalation']
        });
    });
});

describe('BpmnXmlComparator property groups: Error / Errors', () => {
    it('detects a changed error code and flags every element referencing the error', () => {
        const changed = variant('errorCode="PAYMENT_FAILED"', 'errorCode="PAYMENT_DECLINED"');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedShapeIds).sort(), [
            'CamundaErrorEventDefinition_1', 'ErrorBoundaryEvent_1', 'ErrorEventDefinition_1', 'ExternalTask_1'
        ]);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
            ExternalTask_1: ['Errors'],
            CamundaErrorEventDefinition_1: ['Errors'],
            ErrorBoundaryEvent_1: ['Error'],
            ErrorEventDefinition_1: ['Error']
        });
    });

    it('maps the code and message variables of an error event to Error', () => {
        const changed = variant(
            '<bpmn:errorEventDefinition id="ErrorEventDefinition_1" errorRef="Error_1" />',
            '<bpmn:errorEventDefinition id="ErrorEventDefinition_1" errorRef="Error_1" ' +
            'camunda:errorCodeVariable="code" camunda:errorMessageVariable="message" />');
        assert.deepEqual(mapToObject(compare(changed, base).nodeIdToDiffsMap), {
            ErrorBoundaryEvent_1: ['Error'],
            ErrorEventDefinition_1: ['Error']
        });
    });

    it('maps a changed throw expression of an external task error to Errors', () => {
        const changed = variant('expression="${failed}"', 'expression="${failedTwice}"');
        assert.deepEqual(mapToObject(compare(changed, base).nodeIdToDiffsMap), {
            ExternalTask_1: ['Errors'],
            CamundaErrorEventDefinition_1: ['Errors']
        });
    });

    it('maps an added external task error to Errors', () => {
        const changed = variant(
            '<camunda:errorEventDefinition id="CamundaErrorEventDefinition_1" errorRef="Error_1" expression="${failed}" />',
            '<camunda:errorEventDefinition id="CamundaErrorEventDefinition_1" errorRef="Error_1" expression="${failed}" />\n' +
            '        <camunda:errorEventDefinition id="CamundaErrorEventDefinition_2" errorRef="Error_1" expression="${other}" />');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.missingShapeIds), ['CamundaErrorEventDefinition_2']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { ExternalTask_1: ['Errors'] });
    });

    it('maps an added error event definition to Error', () => {
        const plain = variant(
            '\n      <bpmn:errorEventDefinition id="ErrorEventDefinition_1" errorRef="Error_1" />', '');
        assert.deepEqual(mapToObject(compare(base, plain).nodeIdToDiffsMap), { ErrorBoundaryEvent_1: ['Error'] });
    });

    it('detects a switched error reference on a boundary event', () => {
        const changed = variant(
            '<bpmn:errorEventDefinition id="ErrorEventDefinition_1" errorRef="Error_1" />',
            '<bpmn:errorEventDefinition id="ErrorEventDefinition_1" errorRef="Error_2" />');
        const result = compare(changed, base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), {
            ErrorBoundaryEvent_1: ['Error'],
            ErrorEventDefinition_1: ['Error']
        });
    });
});

// Like a boundary event's cancelActivity: no panel field, but the header text changes
// ("Escalation Start Event" <-> "Escalation Start Event (Non Interrupting)").
describe('BpmnXmlComparator start event isInterrupting', () => {
    it('highlights the header, not a property group, when isInterrupting changes', () => {
        const changed = variant(
            '<bpmn:startEvent id="EscalationStartEvent_1" isInterrupting="false">',
            '<bpmn:startEvent id="EscalationStartEvent_1">');
        for (const result of [compare(changed, base), compare(base, changed)]) {
            assert.deepEqual(Array.from(result.typeChangedIds), ['EscalationStartEvent_1']);
            assert.deepEqual(Array.from(result.changedShapeIds), ['EscalationStartEvent_1']);
            assert.equal(result.nodeIdToDiffsMap.size, 0);
        }
    });

    it('reports no change for an explicit isInterrupting="true" against the absent default', () => {
        const absent = variant(
            '<bpmn:startEvent id="EscalationStartEvent_1" isInterrupting="false">',
            '<bpmn:startEvent id="EscalationStartEvent_1">');
        const explicit = variant(
            '<bpmn:startEvent id="EscalationStartEvent_1" isInterrupting="false">',
            '<bpmn:startEvent id="EscalationStartEvent_1" isInterrupting="true">');
        assertNoDiffs(compare(explicit, absent));
        assertNoDiffs(compare(absent, explicit));
    });
});

describe('BpmnXmlComparator complex sequence flow condition', () => {
    const complexCondition =
        '${(ex.func("AAA") &amp;&amp; !AAA &amp;&amp; BBB) || (LLL.size() &gt; 0 &amp;&amp; DDD != "\\"&amp;&amp;||{}()")}';
    const complexConditionText =
        '${(ex.func("AAA") && !AAA && BBB) || (LLL.size() > 0 && DDD != "\\"&&||{}()")}';

    it('captures both condition texts with escaped quotes and operators inside string literals', () => {
        const changed = variant('${approved == true}', complexCondition);
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedRowIds), ['Flow_yes']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { Flow_yes: ['Condition'] });
        assert.deepEqual(mapToObject(result.nodeIdToConditions), {
            Flow_yes: [complexConditionText, '${approved == true}']
        });
    });
});

describe('BpmnXmlComparator flow endpoints and default flow', () => {
    const retargeted = variant('targetRef="MultiTask_1"', 'targetRef="SendTask_1"');
    const ids = (list) => Array.from(list).sort();

    it('reports a retargeted sequence flow as one changed row', () => {
        for (const [a, b] of [[retargeted, base], [base, retargeted]]) {
            const result = compare(a, b);
            assert.deepEqual(ids(result.changedRowIds), ['Flow_no']);
            assert.deepEqual(ids(result.changedShapeIds), []);
            assert.equal(result.nodeIdToDiffsMap.size, 0);
        }
    });

    it('reports a changed flow source', () => {
        const changed = variant('<bpmn:sequenceFlow id="Flow_from_multi" sourceRef="MultiTask_1"',
            '<bpmn:sequenceFlow id="Flow_from_multi" sourceRef="CallActivity_1"');
        assert.deepEqual(ids(compare(changed, base).changedRowIds), ['Flow_from_multi']);
        assert.deepEqual(ids(compare(base, changed).changedRowIds), ['Flow_from_multi']);
    });

    it('keeps one row per flow when the end element was replaced', () => {
        const replaced = variant('<bpmn:serviceTask id="MultiTask_1"', '<bpmn:serviceTask id="NewTask_1"')
            .replace('targetRef="MultiTask_1"', 'targetRef="NewTask_1"')
            .replace('sourceRef="MultiTask_1"', 'sourceRef="NewTask_1"');
        const forward = compare(replaced, base);
        assert.deepEqual(ids(forward.missingShapeIds), ['NewTask_1']);
        assert.deepEqual(ids(forward.changedRowIds), ['Flow_from_multi', 'Flow_no']);
        assert.deepEqual(ids(forward.changedShapeIds), []);
        const backward = compare(base, replaced);
        assert.deepEqual(ids(backward.missingShapeIds), ['MultiTask_1']);
        assert.deepEqual(ids(backward.changedRowIds), ['Flow_from_multi', 'Flow_no']);
        assert.deepEqual(ids(backward.changedShapeIds), []);
    });

    it('treats a waypoint-only edit as no change', () => {
        const withEdge = (xml, y) => xml.replace('</bpmn:definitions>',
            `<bpmndi:BPMNDiagram id="Diagram_1" xmlns:di="http://www.omg.org/spec/DD/20100524/DI"><bpmndi:BPMNPlane id="Plane_1" bpmnElement="Process_camunda"><bpmndi:BPMNEdge id="Flow_no_di" bpmnElement="Flow_no"><di:waypoint x="10" y="${y}" /></bpmndi:BPMNEdge></bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`);
        assert.deepEqual(ids(compare(withEdge(retargeted, 1), withEdge(base, 2)).changedRowIds), ['Flow_no']);
        assertNoDiffs(compare(withEdge(base, 1), withEdge(base, 2)));
    });

    it('ignores gateway incoming/outgoing rewiring (connectors are derived from flows)', () => {
        const changed = variant('<bpmn:outgoing>Flow_yes</bpmn:outgoing>', '<bpmn:outgoing>Flow_other</bpmn:outgoing>');
        assertNoDiffs(compare(changed, base));
    });

    it('reports a changed default flow on the gateway', () => {
        const changed = variant('default="Flow_no"', 'default="Flow_yes"');
        for (const [a, b] of [[changed, base], [base, changed]]) {
            const result = compare(a, b);
            assert.deepEqual(ids(result.changedShapeIds), ['Gateway_1']);
            assert.deepEqual(ids(result.changedRowIds), []);
            assert.equal(result.nodeIdToDiffsMap.size, 0);
            assert.deepEqual(ids(result.typeChangedIds), []);
        }
    });

    it('reports a default flow set on one side only', () => {
        const changed = variant(' default="Flow_no"', '');
        assert.deepEqual(ids(compare(changed, base).changedShapeIds), ['Gateway_1']);
        assert.deepEqual(ids(compare(base, changed).changedShapeIds), ['Gateway_1']);
    });

    it('does not flag the gateway when only its default flow changed', () => {
        const result = compare(variant('name="No"', 'name="Nope"'), base);
        assert.deepEqual(ids(result.changedRowIds), ['Flow_no']);
        assert.deepEqual(ids(result.changedShapeIds), []);
    });
});

describe('BpmnXmlComparator exclusive gateway outgoing order', () => {
    const FLOW_NO = '    <bpmn:sequenceFlow id="Flow_no" name="No" sourceRef="Gateway_1" targetRef="MultiTask_1" />\n';
    const FLOW_YES_OPEN = '    <bpmn:sequenceFlow id="Flow_yes" ';
    const noFirst = variant(FLOW_NO, '').replace(FLOW_YES_OPEN, FLOW_NO + FLOW_YES_OPEN);

    it('reports the gateway when its outgoing flows swap places', () => {
        for (const [a, b] of [[noFirst, base], [base, noFirst]]) {
            const result = compare(a, b);
            assert.deepEqual(Array.from(result.changedShapeIds), ['Gateway_1']);
            assert.deepEqual(Array.from(result.changedRowIds), []);
            assert.equal(result.nodeIdToDiffsMap.size, 0);
        }
    });

    it('ignores swapped <bpmn:outgoing> children', () => {
        assertNoDiffs(compare(variant('<bpmn:outgoing>Flow_yes</bpmn:outgoing>\n      <bpmn:outgoing>Flow_no</bpmn:outgoing>',
            '<bpmn:outgoing>Flow_no</bpmn:outgoing>\n      <bpmn:outgoing>Flow_yes</bpmn:outgoing>'), base));
    });

    it('reports a flow added between the surviving ones as added, not as a reorder', () => {
        const FLOW_MAYBE = '    <bpmn:sequenceFlow id="Flow_maybe" sourceRef="Gateway_1" targetRef="SendTask_1" />\n';
        const withMaybe = variant(FLOW_NO, FLOW_MAYBE + FLOW_NO);
        const forward = compare(withMaybe, base);
        assert.deepEqual(Array.from(forward.missingRowIds), ['Flow_maybe']);
        assert.deepEqual(Array.from(forward.changedShapeIds), []);
        const backward = compare(base, withMaybe);
        assert.deepEqual(Array.from(backward.changedShapeIds), []);
    });

    it('ignores the order under an inclusive gateway', () => {
        const inclusive = (xml) => xml.replace(/bpmn:exclusiveGateway/g, 'bpmn:inclusiveGateway');
        assert.deepEqual(Array.from(compare(noFirst, base).changedShapeIds), ['Gateway_1']);
        assertNoDiffs(compare(inclusive(noFirst), inclusive(base)));
    });

    it('ignores a reorder of unrelated flows', () => {
        const START = '    <bpmn:sequenceFlow id="Flow_start" sourceRef="StartEvent_1" targetRef="ServiceTask_1" />\n';
        assertNoDiffs(compare(variant(START, '').replace('  </bpmn:process>', START + '  </bpmn:process>'), base));
    });

    it('finds the order change between a compact document and its indented twin', () => {
        assert.deepEqual(Array.from(compare(compact(noFirst), base).changedShapeIds), ['Gateway_1']);
    });
});

// Camunda 7 groups the sandbox's c7/model-changes MR exposed (the C7 panel titles
// them so — differ-c7-prop-groups.spec.js): each change used to name no group.
describe('BpmnXmlComparator property groups: listeners, forms, field injections, task priority', () => {
    // Inserts one element before the gateway, in two flavours to compare.
    const ANCHOR = '    <bpmn:exclusiveGateway id="Gateway_1" name="Approved?" default="Flow_no">';
    const withElement = (xml) => variant(ANCHOR, `${xml}\n${ANCHOR}`);
    const groupsOf = (mine, other) => mapToObject(compare(withElement(mine), withElement(other)).nodeIdToDiffsMap);

    const userTask = (attrs, listener) => `    <bpmn:userTask id="UserTask_9" ${attrs}>
      <bpmn:extensionElements>
        ${listener}
      </bpmn:extensionElements>
    </bpmn:userTask>`;
    const delegateTask = (field) => `    <bpmn:serviceTask id="Delegate_9" camunda:class="a.Delegate">
      <bpmn:extensionElements>
        ${field}
      </bpmn:extensionElements>
    </bpmn:serviceTask>`;

    it('maps an external task priority to External task', () => {
        const changed = variant('camunda:topic="externalTopic">', 'camunda:topic="externalTopic" camunda:taskPriority="5">');
        assert.deepEqual(mapToObject(compare(changed, base).nodeIdToDiffsMap), { ExternalTask_1: ['External task'] });
    });

    it('maps a changed execution listener event and class to Execution listeners', () => {
        assert.deepEqual(mapToObject(compare(variant('event="start" />', 'event="end" />'), base).nodeIdToDiffsMap),
            { CallActivity_1: ['Execution listeners'] });
        const withClass = (name) => variant('delegateExpression="${callListener}" event="start"', `class="${name}" event="start"`);
        assert.deepEqual(mapToObject(compare(withClass('a.One'), withClass('a.Two')).nodeIdToDiffsMap),
            { CallActivity_1: ['Execution listeners'] });
        const withExpression = (expr) => variant('delegateExpression="${callListener}" event="start"', `expression="${expr}" event="start"`);
        assert.deepEqual(mapToObject(compare(withExpression('${a.b()}'), withExpression('${a.c()}')).nodeIdToDiffsMap),
            { CallActivity_1: ['Execution listeners'] });
    });

    it('maps task listener changes to Task listeners', () => {
        const listener = (attrs) => userTask('name="Review"', `<camunda:taskListener ${attrs} />`);
        assert.deepEqual(groupsOf(listener('class="a.L" event="create"'), listener('class="a.L" event="assignment"')),
            { UserTask_9: ['Task listeners'] });
        assert.deepEqual(groupsOf(listener('class="a.L" event="create"'), listener('class="a.M" event="create"')),
            { UserTask_9: ['Task listeners'] });
        assert.deepEqual(groupsOf(listener('delegateExpression="${l}" event="create"'), listener('delegateExpression="${m}" event="create"')),
            { UserTask_9: ['Task listeners'] });
        assert.deepEqual(groupsOf(listener('expression="${l.a()}" event="create"'), listener('expression="${l.b()}" event="create"')),
            { UserTask_9: ['Task listeners'] });
        assert.deepEqual(groupsOf(listener('class="a.L" event="create"'), userTask('name="Review"', '')),
            { UserTask_9: ['Task listeners'] });
    });

    it('maps a form key or a form reference to Forms', () => {
        const task = (attrs) => userTask(attrs, '');
        assert.deepEqual(groupsOf(task('camunda:formKey="embedded:a.html"'), task('camunda:formKey="embedded:b.html"')),
            { UserTask_9: ['Forms'] });
        assert.deepEqual(groupsOf(task('camunda:formRef="a" camunda:formRefBinding="latest"'), task('camunda:formRef="b" camunda:formRefBinding="deployment"')),
            { UserTask_9: ['Forms'] });
        assert.deepEqual(groupsOf(task('camunda:formRef="a" camunda:formRefBinding="version" camunda:formRefVersion="1"'),
            task('camunda:formRef="a" camunda:formRefBinding="version" camunda:formRefVersion="2"')),
        { UserTask_9: ['Forms'] });
    });

    it('maps field injections to Field injections, a field expression included', () => {
        const field = (inner) => delegateTask(`<camunda:field name="currency">${inner}</camunda:field>`);
        assert.deepEqual(groupsOf(field('<camunda:string>EUR</camunda:string>'), field('<camunda:string>USD</camunda:string>')),
            { Delegate_9: ['Field injections'] });
        assert.deepEqual(groupsOf(field('<camunda:expression>${a}</camunda:expression>'), field('<camunda:expression>${b}</camunda:expression>')),
            { Delegate_9: ['Field injections'] });
        const attrField = (attrs) => delegateTask(`<camunda:field ${attrs} />`);
        assert.deepEqual(groupsOf(attrField('name="a" stringValue="x"'), attrField('name="b" stringValue="y"')),
            { Delegate_9: ['Field injections'] });
        assert.deepEqual(groupsOf(attrField('name="a" expression="${x}"'), attrField('name="a" expression="${y}"')),
            { Delegate_9: ['Field injections'] });
        assert.deepEqual(groupsOf(attrField('name="a" stringValue="x"'), delegateTask('')),
            { Delegate_9: ['Field injections'] });
    });

    // The panel lists a listener's fields inside its listener entry, not under Field injections.
    it('maps a field of a listener to that listener\'s group', () => {
        const executionField = (inner) => delegateTask(
            `<camunda:executionListener class="a.L" event="start"><camunda:field name="level">${inner}</camunda:field></camunda:executionListener>`);
        assert.deepEqual(groupsOf(executionField('<camunda:string>1</camunda:string>'), executionField('<camunda:string>2</camunda:string>')),
            { Delegate_9: ['Execution listeners'] });
        const namedField = (name) => delegateTask(
            `<camunda:executionListener class="a.L" event="start"><camunda:field name="${name}" stringValue="1" /></camunda:executionListener>`);
        assert.deepEqual(groupsOf(namedField('level'), namedField('depth')),
            { Delegate_9: ['Execution listeners'] });
        assert.deepEqual(groupsOf(namedField('level'), delegateTask('<camunda:executionListener class="a.L" event="start"></camunda:executionListener>')),
            { Delegate_9: ['Execution listeners'] });
        const taskField = (expr) => userTask('name="Review"',
            `<camunda:taskListener class="a.L" event="create"><camunda:field name="who"><camunda:expression>${expr}</camunda:expression></camunda:field></camunda:taskListener>`);
        assert.deepEqual(groupsOf(taskField('${a}'), taskField('${b}')), { UserTask_9: ['Task listeners'] });
    });
});

// BUG-0050: the process element itself is not among its [id] descendants, and pools
// live in the collaboration. A pool shows its process's groups in the panel, so the
// process's own changes belong to the pool; a pool-less process has no shape at all.
describe('BpmnXmlComparator process-level changes', () => {
    const PROCESS_OPEN = '<bpmn:process id="Process_camunda" isExecutable="true">';
    const processAttrs = (attrs) => variant(PROCESS_OPEN, `<bpmn:process id="Process_camunda" isExecutable="true" ${attrs}>`);
    const processListener = (event) => variant(PROCESS_OPEN, PROCESS_OPEN
        + `<bpmn:extensionElements><camunda:executionListener class="a.Audit" event="${event}" /></bpmn:extensionElements>`);
    const withPool = (xml, name = 'Pool') => xml.replace('<bpmn:process ',
        `<bpmn:collaboration id="Collab_1"><bpmn:participant id="Pool_1" name="${name}" processRef="Process_camunda" /></bpmn:collaboration><bpmn:process `);

    it('reports a pool-less process by its id, not as a shape', () => {
        const result = compare(processListener('end'), processListener('start'));
        assert.deepEqual(Array.from(result.changedProcessIds), ['Process_camunda']);
        assert.deepEqual(Array.from(result.changedShapeIds), []);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { Process_camunda: ['Execution listeners'] });
    });

    it('maps the process attributes to their panel groups', () => {
        const groupsOf = (attrs) => mapToObject(compare(processAttrs(attrs), base).nodeIdToDiffsMap).Process_camunda;
        assert.deepEqual(groupsOf('camunda:historyTimeToLive="180"'), ['History cleanup']);
        assert.deepEqual(groupsOf('camunda:candidateStarterGroups="sales"'), ['Candidate starter']);
        assert.deepEqual(groupsOf('camunda:candidateStarterUsers="bob"'), ['Candidate starter']);
        assert.deepEqual(groupsOf('camunda:isStartableInTasklist="false"'), ['Tasklist']);
        assert.deepEqual(groupsOf('camunda:versionTag="1.1"'), ['General']);
        assert.deepEqual(groupsOf('camunda:taskPriority="5"'), ['External task']);
        assert.deepEqual(groupsOf('camunda:jobPriority="5"'), ['Job execution']);
        assert.deepEqual(groupsOf('name="Renamed"'), ['General']);
    });

    it('stating the default of isStartableInTasklist is no change', () => {
        assertNoDiffs(compare(processAttrs('camunda:isStartableInTasklist="true"'), base));
    });

    it('reports a changed process id', () => {
        const changed = variant(PROCESS_OPEN, '<bpmn:process id="Process_renamed" isExecutable="true">');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.changedProcessIds), ['Process_renamed']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { Process_renamed: ['General'] });
        assert.deepEqual(Array.from(result.changedShapeIds), []);
    });

    it('puts the process changes on the pool that holds it', () => {
        const result = compare(withPool(processListener('end')), withPool(processListener('start')));
        assert.deepEqual(Array.from(result.changedProcessIds), []);
        assert.deepEqual(Array.from(result.changedShapeIds), ['Pool_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { Pool_1: ['Execution listeners'] });
    });

    it('reports a pool whose own attributes changed', () => {
        const result = compare(withPool(base, 'Renamed'), withPool(base));
        assert.deepEqual(Array.from(result.changedShapeIds), ['Pool_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { Pool_1: ['General'] });
    });

    it('pairs the process by id when isExecutable moved to another process', () => {
        const withSecond = (xml, executable) => xml
            .replace(PROCESS_OPEN, `<bpmn:process id="Process_camunda" isExecutable="${!executable}">`)
            .replace('<bpmn:process ', `<bpmn:process id="Process_other" name="Other" isExecutable="${executable}" /><bpmn:process `);
        const result = compare(withSecond(base, false), withSecond(base, true));
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { Process_camunda: ['General'], Process_other: ['General'] });
    });

    it('finds no diffs for an identical pool', () => {
        assertNoDiffs(compare(withPool(base), withPool(base)));
    });
});

describe('BpmnXmlComparator every process of a collaboration', () => {
    const ids = (list) => Array.from(list);

    it('reports a changed element in the second process', () => {
        for (const [a, b] of [['Two renamed', 'Two'], ['Two', 'Two renamed']]) {
            const result = compare(twoPools(base, TWO(a)), twoPools(base, TWO(b)));
            assert.deepEqual(ids(result.changedShapeIds), ['Two_1']);
            assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { Two_1: ['General'] });
        }
    });

    it('reports an element added to the second process', () => {
        const withExtra = twoPools(base, TWO('Two') + '<bpmn:task id="Two_2" />');
        const without = twoPools(base, TWO('Two'));
        assert.deepEqual(ids(compare(withExtra, without).missingShapeIds), ['Two_2']);
        const reverse = compare(without, withExtra);
        assert.deepEqual(ids(reverse.missingShapeIds), []);
        assert.deepEqual(ids(reverse.changedShapeIds), []);
    });

    it('marks a subprocess of the second process that lost a child', () => {
        const result = compare(twoPools(base, '<bpmn:subProcess id="TwoSub_1" />'),
            twoPools(base, '<bpmn:subProcess id="TwoSub_1"><bpmn:task id="TwoSubTask_1" /></bpmn:subProcess>'));
        assert.deepEqual(ids(result.subProcessWithChangesIds), ['TwoSub_1']);
    });

    it('puts the second process\'s own changes on its pool', () => {
        const changed = twoPools(base, TWO('Two')).replace('<bpmn:process id="Process_two" isExecutable="false">',
            '<bpmn:process id="Process_two" isExecutable="false" camunda:historyTimeToLive="180">');
        const result = compare(changed, twoPools(base, TWO('Two')));
        assert.deepEqual(ids(result.changedShapeIds), ['Pool_2']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { Pool_2: ['History cleanup'] });
    });

    it('pairs a renamed second process through its pool', () => {
        const renamed = twoPools(base, TWO('Two'), 'Process_two_renamed');
        const original = twoPools(base, TWO('Two'));
        for (const [a, b] of [[renamed, original], [original, renamed]]) {
            const result = compare(a, b);
            assert.deepEqual(ids(result.changedShapeIds), ['Pool_2']);
            assert.deepEqual([...result.nodeIdToDiffsMap.get('Pool_2')], ['General']);
        }
    });

    it('does not let the main-process fallback claim a process already paired by id', () => {
        const defs = (content) => '<?xml version="1.0" encoding="UTF-8"?>'
            + '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs_1">'
            + `${content}</bpmn:definitions>`;
        const task = '<bpmn:task id="Task_1" />';
        const mine = defs('<bpmn:collaboration id="Collab_1"><bpmn:participant id="Pool_A" processRef="Process_A" />'
            + '<bpmn:participant id="Pool_B" processRef="Process_B" /></bpmn:collaboration>'
            + `<bpmn:process id="Process_A" isExecutable="true">${task}</bpmn:process>`
            + '<bpmn:process id="Process_B" isExecutable="false" />');
        const other = defs(`<bpmn:process id="Process_B" isExecutable="true">${task}</bpmn:process>`);
        assert.ok(ids(compare(mine, other).changedShapeIds).includes('Task_1'));
        assert.ok(ids(compare(other, mine).changedShapeIds).includes('Task_1'));
    });

    it('finds no diffs for identical collaborations', () => {
        assertNoDiffs(compare(twoPools(base, TWO('Two')), twoPools(base, TWO('Two'))));
    });
});

// BUG-0052: what lives in the collaboration — pools, message flows, artifacts drawn
// outside any pool — is compared like the process content.
describe('BpmnXmlComparator collaboration changes', () => {
    const collab = (xml, content) => xml.replace('<bpmn:process ',
        `<bpmn:collaboration id="Collab_1"><bpmn:participant id="Pool_1" name="Pool" processRef="Process_camunda" />${content}</bpmn:collaboration><bpmn:process `);
    const CRM = '<bpmn:participant id="Pool_CRM" name="CRM" />';
    const flow = (attrs = '') => `<bpmn:messageFlow id="MFlow_1" ${attrs} sourceRef="Pool_CRM" targetRef="StartEvent_1" />`;

    it('reports a renamed message flow as a changed row', () => {
        const result = compare(collab(base, CRM + flow('name="Order"')), collab(base, CRM + flow()));
        assert.deepEqual(Array.from(result.changedRowIds), ['MFlow_1']);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { MFlow_1: ['General'] });
    });

    it('reports a retargeted message flow', () => {
        const retargeted = collab(base, CRM + '<bpmn:messageFlow id="MFlow_1" sourceRef="Pool_CRM" targetRef="ServiceTask_1" />');
        const original = collab(base, CRM + flow());
        assert.deepEqual(Array.from(compare(retargeted, original).changedRowIds), ['MFlow_1']);
        assert.deepEqual(Array.from(compare(original, retargeted).changedRowIds), ['MFlow_1']);
    });

    it('reports a retargeted association', () => {
        const withAssoc = (source) => base.replace('  </bpmn:process>',
            `<bpmn:textAnnotation id="Note_1"><bpmn:text>n</bpmn:text></bpmn:textAnnotation><bpmn:association id="Assoc_1" sourceRef="${source}" targetRef="Note_1" />\n  </bpmn:process>`);
        assert.deepEqual(Array.from(compare(withAssoc('Gateway_1'), withAssoc('ServiceTask_1')).changedRowIds), ['Assoc_1']);
        assert.deepEqual(Array.from(compare(withAssoc('ServiceTask_1'), withAssoc('Gateway_1')).changedRowIds), ['Assoc_1']);
    });

    it('reports an added message flow and an added black-box pool', () => {
        const result = compare(collab(base, CRM + flow()), collab(base, ''));
        assert.deepEqual(Array.from(result.missingShapeIds), ['Pool_CRM']);
        assert.deepEqual(Array.from(result.missingRowIds), ['MFlow_1']);
    });

    it('reports a changed text annotation outside any pool', () => {
        const note = (text) => `<bpmn:textAnnotation id="Note_1"><bpmn:text>${text}</bpmn:text></bpmn:textAnnotation>`;
        const result = compare(collab(base, note('new')), collab(base, note('old')));
        assert.deepEqual(Array.from(result.changedShapeIds), ['Note_1']);
    });

    it('reports a pool wrapped around an existing process as added, not changed', () => {
        const changed = collab(variant('<bpmn:process id="Process_camunda" isExecutable="true">',
            '<bpmn:process id="Process_camunda" isExecutable="true" camunda:historyTimeToLive="180">'), '');
        const result = compare(changed, base);
        assert.deepEqual(Array.from(result.missingShapeIds), ['Pool_1']);
        assert.deepEqual(Array.from(result.changedShapeIds), []);
        assert.deepEqual(Array.from(result.changedProcessIds), []);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { Pool_1: ['History cleanup'] });
    });
});

describe('BpmnXmlComparator element moved to another parent', () => {
    const LOOSE = '<bpmn:task id="Loose_1" name="Loose" />';
    const SUB_END = '      <bpmn:sequenceFlow id="Flow_sub_end" sourceRef="SubTask_1" targetRef="SubEndEvent_1" />\n';
    const atTop = variant('    <bpmn:sendTask id="SendTask_1"', `    ${LOOSE}\n    <bpmn:sendTask id="SendTask_1"`);
    const inSub = variant(SUB_END, `${SUB_END}      ${LOOSE}\n`);

    it('reports an element moved into a subprocess', () => {
        const result = compare(inSub, atTop);
        assert.deepEqual(Array.from(result.changedShapeIds), ['Loose_1']);
        assert.equal(result.nodeIdToDiffsMap.has('Loose_1'), false);
        assert.deepEqual(Array.from(result.subProcessWithChangesIds), ['SubProcess_1']);
        assert.deepEqual(Array.from(compare(atTop, inSub).changedShapeIds), ['Loose_1']);
    });

    it('reports an element moved to the other pool\'s process', () => {
        assert.deepEqual(Array.from(compare(twoPools(base, LOOSE), twoPools(atTop, '')).changedShapeIds), ['Loose_1']);
        assert.deepEqual(Array.from(compare(twoPools(atTop, ''), twoPools(base, LOOSE)).changedShapeIds), ['Loose_1']);
    });

    it('does not move the children of a renamed subprocess', () => {
        const renamed = base.replace(/SubProcess_1(?!\w)/g, 'SubProcess_X');
        for (const [a, b] of [[renamed, base], [base, renamed]]) {
            const result = compare(a, b);
            const differing = [...result.changedShapeIds, ...result.changedRowIds];
            for (const child of ['SubTask_1', 'SubEndEvent_1', 'Flow_sub_end']) {
                assert.ok(!differing.includes(child), child);
            }
        }
        assert.ok(Array.from(compare(renamed, base).missingShapeIds).includes('SubProcess_X'));
    });

    it('does not report an element that only changed lanes', () => {
        const PROCESS_OPEN = '<bpmn:process id="Process_camunda" isExecutable="true">';
        const REF = '<bpmn:flowNodeRef>ServiceTask_1</bpmn:flowNodeRef>';
        const withLanes = (refA, refB) => variant(PROCESS_OPEN, PROCESS_OPEN
            + `<bpmn:laneSet id="LaneSet_1"><bpmn:lane id="Lane_A">${refA}</bpmn:lane><bpmn:lane id="Lane_B">${refB}</bpmn:lane></bpmn:laneSet>`);
        const result = compare(withLanes('', REF), withLanes(REF, ''));
        assert.ok(!Array.from(result.changedShapeIds).includes('ServiceTask_1'));
    });
});

describe('BpmnXmlComparator property groups: a renamed parameter', () => {
    it('maps a renamed input parameter to Inputs', () => {
        const result = compare(variant('name="messageTemplate"', 'name="tpl"'), base);
        assert.deepEqual(mapToObject(result.nodeIdToDiffsMap), { SendTask_1: ['Inputs'] });
    });
});

describe('BpmnXmlComparator property groups: values nested in a parameter or a listener', () => {
    const task = '<bpmn:serviceTask id="ServiceTask_1" name="Service task one" camunda:asyncBefore="true" camunda:delegateExpression="${serviceOneDelegate}">';
    const withExtension = extension => variant(task, `${task}<bpmn:extensionElements>${extension}</bpmn:extensionElements>`);
    const param = body => withExtension(`<camunda:inputOutput><camunda:inputParameter name="a">${body}</camunda:inputParameter></camunda:inputOutput>`);
    const records = (a, b) => compare(a, b).changes.filter(c => c.elementId === 'ServiceTask_1');

    it('a value nested in an input parameter paints its entry\'s group', () => {
        const script = value => param(`<camunda:script scriptFormat="groovy">${value}</camunda:script>`);
        const result = compare(script('1'), script('2'));
        assert.ok(result.nodeIdToDiffsMap.get('ServiceTask_1').includes('Inputs'));
        const [text] = records(script('1'), script('2')).filter(c => c.field === 'text');
        assert.equal(text.key, 'camunda:inputParameter');
        assert.equal(text.group, 'Inputs');
    });

    it('a list value in an input parameter paints Inputs', () => {
        const list = value => param(`<camunda:list><camunda:value>${value}</camunda:value></camunda:list>`);
        const [text] = records(list('1'), list('2')).filter(c => c.field === 'text');
        assert.equal(text.group, 'Inputs');
    });

    it('a changed nested attribute carries the entry\'s group', () => {
        const script = format => param(`<camunda:script scriptFormat="${format}">1</camunda:script>`);
        const [attribute] = records(script('groovy'), script('javascript')).filter(c => c.field === 'scriptFormat');
        assert.equal(attribute.key, 'camunda:inputParameter');
        assert.equal(attribute.group, 'Inputs');
    });

    it('a script in an execution listener paints Execution listeners', () => {
        const listener = value => withExtension(`<camunda:executionListener event="start"><camunda:script scriptFormat="groovy">${value}</camunda:script></camunda:executionListener>`);
        const result = compare(listener('1'), listener('2'));
        assert.ok(result.nodeIdToDiffsMap.get('ServiceTask_1').includes('Execution listeners'));
        const [text] = records(listener('1'), listener('2')).filter(c => c.field === 'text');
        assert.equal(text.group, 'Execution listeners');
    });
});
