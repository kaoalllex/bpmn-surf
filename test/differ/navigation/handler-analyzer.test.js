'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope } = require('#scope');

const { HandlerAnalyzer, CAMUNDA_DIALECT } = createScope();

const plain = value => JSON.parse(JSON.stringify(value));

// A fake moddle object: plain properties plus get(), as real moddle objects expose both.
const bo = (fields) => ({ ...fields, get: name => fields[name] });
const extensions = (...values) => ({ values });
const bpmnProcess = (id, flowElements, fields = {}) => bo({ $type: 'bpmn:Process', id, flowElements, ...fields });
const definitions = (...rootElements) => ({ rootElements });
const externalTask = (id, topic) => bo({ $type: 'bpmn:ServiceTask', id, type: 'external', topic });
const changed = (...keys) => new Map(keys.map(key => [key, { filePath: 'src/Handler.java', diffType: 'modified' }]));
const C7 = { base: 'c7', head: 'c7' };

function claimsFor(baseDefs, headDefs, changedHandlers, dialect = CAMUNDA_DIALECT.C7, dialects = C7) {
    const elements = {
        base: HandlerAnalyzer.elementsOf(baseDefs, dialect),
        head: HandlerAnalyzer.elementsOf(headDefs, dialect)
    };
    return plain(HandlerAnalyzer.claims(changedHandlers, elements, dialects, new Map()));
}

describe('HandlerAnalyzer', () => {
    it('claims a task whose topic handler changed', () => {
        const defs = () => definitions(bpmnProcess('Process_1', [externalTask('Task_1', 'charge')]));
        const claims = claimsFor(defs(), defs(), changed('topic:charge'));
        assert.equal(claims.length, 1);
        const [{ change, ruleIds }] = claims;
        assert.deepEqual(ruleIds, ['handlers.changed']);
        assert.deepEqual({ elementId: change.elementId, elementType: change.elementType, side: change.side,
            op: change.op, field: change.field, dialects: change.dialects },
        { elementId: 'Task_1', elementType: 'bpmn:serviceTask', side: 'both', op: 'changed', field: 'handler',
            dialects: ['c7'] });
    });

    it('claims a C8 job type and a listener', () => {
        const zeebeTask = bo({ $type: 'bpmn:ServiceTask', id: 'Task_1', extensionElements: extensions(
            { $type: 'zeebe:TaskDefinition', type: 'charge' }) });
        const c8 = () => definitions(bpmnProcess('Process_1', [zeebeTask]));
        const c8Claims = claimsFor(c8(), c8(), changed('topic:charge'), CAMUNDA_DIALECT.C8, { base: 'c8', head: 'c8' });
        assert.deepEqual(c8Claims.map(claim => [claim.change.elementId, claim.change.dialects]), [['Task_1', ['c8']]]);

        const listened = bo({ $type: 'bpmn:UserTask', id: 'Task_2', extensionElements: extensions(
            { $type: 'camunda:ExecutionListener', class: 'a.b.Audit', event: 'start' },
            { $type: 'camunda:TaskListener', class: 'a.b.Audit', event: 'create' }) });
        const c7 = () => definitions(bpmnProcess('Process_1', [listened]));
        const c7Claims = claimsFor(c7(), c7(), changed('class:Audit'));
        assert.deepEqual(c7Claims.map(claim => claim.change.elementId), ['Task_2']);
    });

    it('keeps a handler of a removed task on the base side', async () => {
        const base = definitions(bpmnProcess('Process_1', [externalTask('Task_1', 'charge')]));
        const head = definitions(bpmnProcess('Process_1', []));
        const xml = tasks => `<definitions><process id="Process_1">${tasks}</process></definitions>`;
        const baseXml = xml('<serviceTask id="Task_0"/><serviceTask id="Task_1"/>');
        const headXml = xml('<serviceTask id="Task_0"/><serviceTask id="Task_2"/>');
        const byXml = new Map([[baseXml, base], [headXml, head]]);
        const moddle = { fromXML: async source => ({ rootElement: byXml.get(source) }) };
        const { claims } = await HandlerAnalyzer.run({ moddle, baseXml, headXml,
            changedHandlers: changed('topic:charge'), dialect: CAMUNDA_DIALECT.C7 });
        // merged order: Process_1, Task_0, then the base-only Task_1 right after its anchor
        assert.deepEqual(plain(claims.map(claim => [claim.change.elementId, claim.change.side, claim.order])),
            [['Task_1', 'base', 2]]);

        const added = await HandlerAnalyzer.run({ moddle, baseXml: null, headXml: baseXml,
            changedHandlers: changed('topic:charge'), dialect: CAMUNDA_DIALECT.C7 });
        assert.deepEqual(plain(added.claims.map(claim => claim.change.side)), ['head']);
        assert.equal(added.incomplete, false);
    });

    it('passes on an incomplete scan, keeping its claims', async () => {
        const defs = definitions(bpmnProcess('Process_1', [externalTask('Task_1', 'charge')]));
        const xml = '<definitions><process id="Process_1"><serviceTask id="Task_1"/></process></definitions>';
        const moddle = { fromXML: async () => ({ rootElement: defs }) };
        const result = await HandlerAnalyzer.run({ moddle, baseXml: xml, headXml: xml,
            changedHandlers: Object.assign(changed('topic:charge'), { incomplete: true }), dialect: CAMUNDA_DIALECT.C7 });
        assert.equal(result.incomplete, true);
        assert.equal(result.claims.length, 1);
    });

    it('claims nothing for an unchanged handler', () => {
        const defs = () => definitions(bpmnProcess('Process_1', [externalTask('Task_1', 'charge')]));
        assert.deepEqual(claimsFor(defs(), defs(), changed('topic:other')), []);
    });

    it('puts a process listener on its pool', () => {
        const listener = extensions({ $type: 'camunda:ExecutionListener', class: 'a.b.Audit', event: 'start' });
        const pooled = () => {
            const proc = bpmnProcess('Process_1', [], { extensionElements: listener });
            const pool = bo({ $type: 'bpmn:Participant', id: 'Pool_1', processRef: proc });
            return definitions(bo({ $type: 'bpmn:Collaboration', id: 'Collab_1', participants: [pool] }), proc);
        };
        assert.deepEqual(claimsFor(pooled(), pooled(), changed('class:Audit'))
            .map(claim => [claim.change.elementId, claim.change.elementType]), [['Pool_1', 'bpmn:participant']]);

        const bare = () => definitions(bpmnProcess('Process_1', [], { extensionElements: listener }));
        assert.deepEqual(claimsFor(bare(), bare(), changed('class:Audit'))
            .map(claim => [claim.change.elementId, claim.change.elementType]), [['Process_1', 'bpmn:process']]);
    });

    it('walks into sub-processes', () => {
        const sub = () => definitions(bpmnProcess('Process_1', [
            bo({ $type: 'bpmn:SubProcess', id: 'Sub_1', flowElements: [externalTask('Task_9', 'charge')] })]));
        assert.deepEqual(claimsFor(sub(), sub(), changed('topic:charge')).map(claim => claim.change.elementId), ['Task_9']);
    });

    it('puts a handler without a shape on the shape that shows it', async () => {
        const deep = () => definitions(bpmnProcess('Process_1', [
            bo({ $type: 'bpmn:SubProcess', id: 'Sub_1', flowElements: [externalTask('Task_9', 'charge')] })]));
        const di = shapes => `<bpmndi:BPMNDiagram xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"><bpmndi:BPMNPlane>${
            shapes.map(id => `<bpmndi:BPMNShape bpmnElement="${id}"/>`).join('')}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>`;
        const xml = shapes => '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"><process id="Process_1">'
            + `<subProcess id="Sub_1"><serviceTask id="Task_9"/></subProcess></process>${di(shapes)}</definitions>`;
        const moddle = { fromXML: async () => ({ rootElement: deep() }) };
        const run = (baseXml, headXml) => HandlerAnalyzer.run({ moddle, baseXml, headXml,
            changedHandlers: changed('topic:charge'), dialect: CAMUNDA_DIALECT.C7 });

        const collapsed = await run(xml(['Sub_1']), xml(['Sub_1']));
        assert.deepEqual(plain(collapsed.claims.map(claim => [claim.change.elementId, claim.change.elementType, claim.change.side])),
            [['Sub_1', 'bpmn:subProcess', 'both']]);
        const added = await run(null, xml(['Sub_1']));
        assert.deepEqual(plain(added.claims.map(claim => [claim.change.elementId, claim.change.side])), [['Sub_1', 'head']]);
        const ownPlane = await run(xml(['Sub_1', 'Task_9']), xml(['Sub_1', 'Task_9']));
        assert.deepEqual(plain(ownPlane.claims.map(claim => claim.change.elementId)), ['Task_9']);
    });

    // The rejection is logged, and the log ships with a feedback report.
    it('rejects an unparsable version without quoting the document', async () => {
        const parseError = new Error('unparsable content Pay supplier PRIVATE-MARKER-42 detected\n'
            + '\tline: 3\n\tcolumn: 17\n\tnested error: unexpected end of file');
        const xml = '<definitions><process id="Process_1"/></definitions>';
        for (const side of ['baseXml', 'headXml']) {
            const moddle = { fromXML: async source => {
                if (source === 'broken') {
                    throw parseError;
                }
                return { rootElement: definitions(bpmnProcess('Process_1', [])) };
            } };
            await assert.rejects(HandlerAnalyzer.run({ moddle, baseXml: xml, headXml: xml, [side]: 'broken',
                changedHandlers: changed('topic:charge'), dialect: CAMUNDA_DIALECT.C7 }), error => {
                assert.ok(!String(error.message).includes('PRIVATE-MARKER-42'), error.message);
                assert.ok(!String(error.stack).includes('PRIVATE-MARKER-42'), error.stack);
                assert.equal(error.message, 'Error: line 3, column 17 — unexpected end of file');
                return true;
            });
        }
    });
});
