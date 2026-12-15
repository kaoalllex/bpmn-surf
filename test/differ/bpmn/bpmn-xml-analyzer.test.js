'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createScope, fixture } = require('#scope');

const { window, BpmnXmlComparator, BpmnXmlAnalyzer, matchingReviewRuleIds } = createScope();

const E2E = path.join(__dirname, '../../e2e/fixtures');
const e2e = name => fs.readFileSync(path.join(E2E, name), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const comparator = () => new BpmnXmlComparator();
const run = input => new BpmnXmlAnalyzer(comparator()).run(input);
const claimsOn = (result, id) => result.claims.filter(claim => claim.change.elementId === id);

describe('BpmnXmlAnalyzer', () => {
    it('maps changes to base -> head', () => {
        const result = run({ baseXml: e2e('base.bpmn'), headXml: e2e('changed-task-name.bpmn') });
        const rename = claimsOn(result, 'Task_1').map(claim => claim.change).find(change => change.field === 'name');
        assert.deepEqual(plain({ before: rename.before, after: rename.after, side: rename.side }),
            { before: 'Review request', after: 'Approve request', side: 'both' });
    });

    it('keeps added elements on the head side and removed ones on the base side', () => {
        const base = fixture('base.bpmn');
        const head = fixture('added-task.bpmn');
        const added = claimsOn(run({ baseXml: base, headXml: head }), 'Task_2');
        assert.ok(added.length > 0);
        assert.ok(added.every(claim => claim.change.side === 'head'));
        assert.ok(added.some(claim => claim.change.op === 'added' && claim.change.field === null));

        const removed = claimsOn(run({ baseXml: head, headXml: base }), 'Task_2');
        assert.ok(removed.every(claim => claim.change.side === 'base'));
        const whole = removed.find(claim => claim.change.field === null);
        assert.equal(whole.change.op, 'removed');
        const baseOrientation = comparator().compare(head, base).changes.filter(c => c.elementId === 'Task_2');
        assert.deepEqual(removed.map(claim => [claim.change.field, claim.change.before]).sort(),
            baseOrientation.map(c => [c.field, c.mine]).sort());
    });

    it('names the dialect of the side that carries the value', () => {
        const result = run({ baseXml: e2e('c8-payment-c7.bpmn'), headXml: e2e('c8-payment-migrated.bpmn') });
        const changes = result.claims.map(claim => claim.change);
        const removedC7 = changes.filter(c => c.field?.startsWith('camunda:') && c.before !== null && c.after === null);
        const addedJobType = changes.filter(c => c.ownerType === 'zeebe:taskDefinition' && c.field === 'type'
            && c.before === null && c.after !== null);
        assert.ok(removedC7.length > 0 && addedJobType.length > 0);
        removedC7.forEach(c => assert.deepEqual(plain(c.dialects), ['c7']));
        addedJobType.forEach(c => assert.deepEqual(plain(c.dialects), ['c8']));
        const both = changes.filter(c => c.before !== null && c.after !== null);
        assert.ok(both.length > 0);
        both.forEach(c => assert.deepEqual(plain(c.dialects), ['c7', 'c8']));
    });

    describe('shapeless ids', () => {
        const camunda = fixture('camunda-base.bpmn');
        const di = `<bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="P" bpmnElement="Process_1">
            <bpmndi:BPMNShape id="S1" bpmnElement="ErrorBoundaryEvent_1" />
            <bpmndi:BPMNShape id="S2" bpmnElement="ExternalTask_1" />
            </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>`;
        const withDi = xml => xml.replace('</bpmn:definitions>', di + '</bpmn:definitions>');
        const changed = xml => xml.replace('errorCode="PAYMENT_FAILED"', 'errorCode="PAYMENT_DECLINED"')
            .replace(/(<bpmn:errorEventDefinition id="ErrorEventDefinition_1" errorRef=")Error_1/, '$1Error_2')
            .replace('<bpmn:error id="Error_1"', '<bpmn:error id="Error_2" name="X" errorCode="X" /><bpmn:error id="Error_1"');

        it('moves changes of shapeless ids to their displayed owner', () => {
            const result = run({ baseXml: withDi(camunda), headXml: withDi(changed(camunda)) });
            const ids = new Set(result.claims.map(claim => claim.change.elementId));
            assert.ok(ids.has('ErrorBoundaryEvent_1') && ids.has('ExternalTask_1'));
            assert.ok(!ids.has('ErrorEventDefinition_1') && !ids.has('CamundaErrorEventDefinition_1') && !ids.has('Error_1'));
            // the moved records of the two definitions and the shared event collapse into one claim each
            const keys = result.claims.map(({ change: { elementType, ...rest } }) => JSON.stringify(plain(rest)));
            assert.equal(new Set(keys).size, keys.length);
            const tags = { ErrorBoundaryEvent_1: 'bpmn:boundaryEvent', ExternalTask_1: 'bpmn:serviceTask' };
            result.claims.forEach(claim => assert.equal(claim.change.elementType, tags[claim.change.elementId]));
        });

        it('names the owner of a moved id, and the base owner of an element only the head draws', () => {
            const sub = e2e('subprocess-base.bpmn');
            const noPlane = xml => xml.replace(/<bpmndi:BPMNDiagram id="BPMNDiagram_CollapsedSub_1">[\s\S]*?<\/bpmndi:BPMNDiagram>/, '');
            const rename = xml => xml.replace('name="Sign document"', 'name="Sign document v2"');
            const hidden = run({ baseXml: noPlane(sub), headXml: noPlane(rename(sub)) });
            assert.deepEqual(plain([...hidden.owners]), [['DeepTask_1', 'CollapsedSub_1']]);
            assert.deepEqual(plain([...hidden.baseIds]), []);
            const headOnly = run({ baseXml: noPlane(sub), headXml: rename(sub) });
            assert.deepEqual(plain([...headOnly.owners]), []);
            assert.deepEqual(plain([...headOnly.baseIds]), [['DeepTask_1', 'CollapsedSub_1']]);
        });

        it('moves a removed shapeless child onto its surviving owner', () => {
            const head = camunda.replace(/<bpmn:errorEventDefinition id="ErrorEventDefinition_1"[^>]*\/>/, '');
            assert.notEqual(head, camunda);
            const claims = claimsOn(run({ baseXml: withDi(camunda), headXml: withDi(head) }), 'ErrorBoundaryEvent_1');
            assert.ok(claims.length > 0);
            claims.forEach(({ change }) => assert.deepEqual(plain([change.side, change.elementType]), ['both', 'bpmn:boundaryEvent']));
            assert.ok(claims.some(({ change }) => change.op === 'removed' && change.ownerType === 'bpmn:errorEventDefinition'));
        });

        it('gives no claim to a definition nobody references', () => {
            const withUnused = code => camunda.replace('<bpmn:error id="Error_1"',
                `<bpmn:error id="Unused_1" name="U" errorCode="${code}" /><bpmn:error id="Error_1"`);
            const result = run({ baseXml: withUnused('A'), headXml: withUnused('B') });
            assert.deepEqual(plain(result.claims), []);
        });

        it('keeps every id when the document has no diagram section', () => {
            const result = run({ baseXml: camunda, headXml: changed(camunda) });
            assert.ok(claimsOn(result, 'ErrorEventDefinition_1').length > 0);
        });
    });

    describe('processes', () => {
        const NS = 'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"';
        const pooled = name => `<bpmn:definitions ${NS} id="Defs">
            <bpmn:collaboration id="Collab_1"><bpmn:participant id="Pool_1" processRef="Proc_1" /></bpmn:collaboration>
            <bpmn:process id="Proc_1"><bpmn:dataObject id="Data_1" name="${name}" /><bpmn:startEvent id="Start_1" /></bpmn:process>
            <bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="PL" bpmnElement="Collab_1">
                <bpmndi:BPMNShape id="Pool_di" bpmnElement="Pool_1" /><bpmndi:BPMNShape id="Start_di" bpmnElement="Start_1" />
            </bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`;
        const poolless = name => `<bpmn:definitions ${NS} id="Defs">
            <bpmn:process id="Proc_1"><bpmn:dataObject id="Data_1" name="${name}" /><bpmn:startEvent id="Start_1" /></bpmn:process>
            <bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="PL" bpmnElement="Proc_1">
                <bpmndi:BPMNShape id="Start_di" bpmnElement="Start_1" />
            </bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`;

        it('moves a hidden child of a pooled process onto its pool', () => {
            const { claims } = run({ baseXml: pooled('A'), headXml: pooled('B') });
            assert.equal(claims.length, 1);
            assert.deepEqual(plain([claims[0].change.elementId, claims[0].change.elementType, claims[0].change.ownerType]),
                ['Pool_1', 'bpmn:participant', 'bpmn:dataObject']);
        });

        it('keeps a pool-less process as the owner of its hidden child', () => {
            const { claims } = run({ baseXml: poolless('A'), headXml: poolless('B') });
            assert.equal(claims.length, 1);
            assert.deepEqual(plain([claims[0].change.elementId, claims[0].change.elementType]), ['Proc_1', 'bpmn:process']);
        });
    });

    it('orders ids in one merged document order', () => {
        const base = fixture('base.bpmn');
        const head = base.replace(/\s*<bpmn:userTask id="Task_1"[^]*?<\/bpmn:userTask>/, '');
        const { order } = run({ baseXml: base, headXml: head });
        assert.ok(order.get('StartEvent_1') < order.get('Task_1'));
        assert.ok(order.get('Task_1') < order.get('EndEvent_1'));
        const baseIds = [...base.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
        const restricted = [...order.keys()].filter(id => baseIds.includes(id));
        assert.deepEqual(restricted, baseIds);

        const claims = run({ baseXml: base, headXml: head }).claims.filter(c => c.change.elementId === 'Task_1');
        assert.ok(claims.length > 0 && claims.every(claim => claim.order === order.get('Task_1')));
    });

    it('claims carry every matching rule id', () => {
        const base = e2e('base.bpmn');
        const head = e2e('changed-task-name.bpmn');
        const result = run({ baseXml: base, headXml: head });
        assert.ok(result.claims.length > 0);
        result.claims.forEach(claim => assert.deepEqual(plain(claim.ruleIds), plain(matchingReviewRuleIds(claim.change, 'xml'))));
        assert.deepEqual(plain(result.claims.find(claim => claim.change.field === 'name').ruleIds), ['labels.name']);

        const rules = [{ id: 't.a', analyzer: 'xml', match: { field: ['name'] } },
            { id: 't.b', analyzer: 'xml', match: { field: ['name'], ownerType: ['bpmn:process'] } }];
        const name = result.claims.find(claim => claim.change.field === 'name').change;
        assert.deepEqual(plain(matchingReviewRuleIds(name, 'xml', rules)), ['t.a']);
    });

    it('passes layoutChanged through', () => {
        const base = e2e('base.bpmn');
        const moved = base.replace(/<dc:Bounds x="(\d+)"/, (m, x) => `<dc:Bounds x="${Number(x) + 40}"`);
        assert.equal(run({ baseXml: base, headXml: moved }).layoutChanged, true);
        assert.equal(run({ baseXml: base, headXml: base }).layoutChanged, false);
    });

    it('uses the diffs it is given', () => {
        const base = e2e('base.bpmn');
        const head = e2e('changed-task-name.bpmn');
        const real = comparator();
        let calls = 0;
        const spy = { compare: (...args) => { calls++; return real.compare(...args); } };
        const headDiff = real.compare(head, base);
        const baseDiff = real.compare(base, head);
        const given = new BpmnXmlAnalyzer(spy).run({ baseXml: base, headXml: head, headDiff, baseDiff });
        assert.equal(calls, 0);
        assert.deepEqual(plain(given.claims), plain(new BpmnXmlAnalyzer(spy).run({ baseXml: base, headXml: head }).claims));
        assert.equal(calls, 2);
    });
});

describe('BpmnXmlAnalyzer.baseWaitOf', () => {
    const parse = xml => new window.DOMParser().parseFromString(xml, 'application/xml');
    const process = (body, attrs = 'isExecutable="true"') => parse('<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" '
        + 'xmlns:camunda="http://camunda.org/schema/1.0/bpmn" xmlns:zeebe="http://camunda.org/schema/zeebe/1.0">'
        + `<bpmn:process id="P" ${attrs}>${body}</bpmn:process></bpmn:definitions>`);
    const waitOf = (body, id, dialect = 'c7', attrs) => BpmnXmlAnalyzer.baseWaitOf(process(body, attrs), id, dialect);

    it('classifies where instances wait in the base version', () => {
        assert.equal(waitOf('', 'Missing'), null);
        for (const tag of ['userTask', 'receiveTask', 'intermediateCatchEvent', 'eventBasedGateway', 'callActivity']) {
            assert.equal(waitOf(`<bpmn:${tag} id="N" />`, 'N'), 'state', tag);
        }
        assert.equal(waitOf('<bpmn:boundaryEvent id="N" attachedToRef="T" />', 'N'), 'subscription');
        assert.equal(waitOf('<bpmn:subProcess id="S" triggeredByEvent="true"><bpmn:startEvent id="N" /></bpmn:subProcess>', 'N'), 'subscription');
        assert.equal(waitOf('<bpmn:subProcess id="S"><bpmn:startEvent id="N" /></bpmn:subProcess>', 'N'), null);
        assert.equal(waitOf('<bpmn:startEvent id="N" />', 'N'), null);
        const flows = count => Array.from({ length: count }, (_, i) => `<bpmn:sequenceFlow id="F${i}" targetRef="N" />`).join('');
        assert.equal(waitOf(`<bpmn:parallelGateway id="N" />${flows(2)}`, 'N'), 'state');
        assert.equal(waitOf(`<bpmn:parallelGateway id="N" />${flows(1)}`, 'N'), null);
        assert.equal(waitOf('<bpmn:serviceTask id="N" camunda:asyncAfter="true" />', 'N'), 'state');
        assert.equal(waitOf('<bpmn:serviceTask id="N"><bpmn:multiInstanceLoopCharacteristics camunda:async="true" /></bpmn:serviceTask>', 'N'), 'state');
        assert.equal(waitOf('<bpmn:intermediateThrowEvent id="N"><bpmn:messageEventDefinition camunda:type="external" /></bpmn:intermediateThrowEvent>', 'N'), 'state');
        assert.equal(waitOf('<bpmn:serviceTask id="N" camunda:type="external" />', 'N'), 'state');
        assert.equal(waitOf('<bpmn:serviceTask id="N"><bpmn:extensionElements><zeebe:taskDefinition type="t" /></bpmn:extensionElements></bpmn:serviceTask>', 'N', 'c8'), 'state');
        assert.equal(waitOf('<bpmn:serviceTask id="N" camunda:asyncBefore="true" />', 'N', 'c8'), null);
        assert.equal(waitOf('<bpmn:serviceTask id="N" />', 'N'), null);
        assert.equal(waitOf('<bpmn:userTask id="N" />', 'N', 'c7', 'isExecutable="false"'), null);
        assert.equal(waitOf('<bpmn:userTask id="N" />', 'N', 'c7', ''), null);
    });
});

describe('BpmnXmlAnalyzer paired ids', () => {
    it('maps a renamed pool-less process to its head id', () => {
        const base = e2e('base.bpmn');
        const head = base.replace('<bpmn:process id="Process_1"', '<bpmn:process id="Process_9"')
            .replace('bpmnElement="Process_1"', 'bpmnElement="Process_9"');
        assert.deepEqual(plain([...run({ baseXml: base, headXml: head }).aliases]), [['Process_1', 'Process_9']]);
        assert.deepEqual(plain([...run({ baseXml: base, headXml: base }).aliases]), []);
    });
});

describe('BpmnXmlAnalyzer joining gateways', () => {
    it('counts the incoming flows once per comparison, not once per gateway', () => {
        const doc = body => '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">'
            + `<bpmn:process id="P" isExecutable="true"><bpmn:startEvent id="S" />${body}</bpmn:process></bpmn:definitions>`;
        const joins = Array.from({ length: 5 }, (_, i) => `<bpmn:parallelGateway id="J${i}" />`
            + `<bpmn:sequenceFlow id="A${i}" sourceRef="S" targetRef="J${i}" /><bpmn:sequenceFlow id="B${i}" sourceRef="S" targetRef="J${i}" />`).join('');
        const [baseXml, headXml] = [doc(joins), doc('')];
        const diffs = { headDiff: comparator().compare(headXml, baseXml), baseDiff: comparator().compare(baseXml, headXml) };
        const proto = window.Document.prototype;
        const original = proto.getElementsByTagName;
        let scans = 0;
        proto.getElementsByTagName = function (name) {
            scans += name === 'bpmn:sequenceFlow' ? 1 : 0;
            return original.call(this, name);
        };
        let result;
        try {
            result = run({ baseXml, headXml, ...diffs });
        } finally {
            proto.getElementsByTagName = original;
        }
        assert.equal(scans, 1);
        for (let i = 0; i < 5; i++) {
            assert.ok(claimsOn(result, `J${i}`).some(claim => claim.ruleIds.includes('migration.wait-state')), `J${i}`);
        }
    });
});

describe('BpmnXmlAnalyzer coverage over the fixture pairs', () => {
    const names = fs.readdirSync(E2E).filter(f => f.endsWith('.bpmn')).sort();
    const pairs = [];
    for (const base of names.filter(f => f.endsWith('-base.bpmn'))) {
        const prefix = base.slice(0, -'-base.bpmn'.length);
        names.filter(f => f.startsWith(prefix + '-changed')).forEach(changed => pairs.push([base, changed]));
    }
    pairs.push(['base.bpmn', 'added-task.bpmn'], ['base.bpmn', 'changed-task-name.bpmn'],
        ['base.bpmn', 'changed-flow-condition.bpmn'], ['c8-payment-c7.bpmn', 'c8-payment-migrated.bpmn']);
    pairs.push(...pairs.map(([a, b]) => [b, a]));

    // What a side displays, independent of the analyzer: a DI bpmnElement, or any id when there is no DI
    const displayedIn = xml => {
        const doc = new window.DOMParser().parseFromString(xml, 'text/xml');
        const shown = new Set([...doc.querySelectorAll('BPMNShape, BPMNEdge')].map(n => n.getAttribute('bpmnElement')));
        const isShown = id => shown.size === 0 || shown.has(id) || doc.getElementById(id)?.tagName === 'bpmn:process';
        // the id itself when displayed, else the nearest displayed ancestor; an undisplayed process is its pool
        isShown.ownerOf = id => {
            for (let node = doc.getElementById(id); node?.nodeType === 1; node = node.parentNode) {
                const nodeId = node.getAttribute('id');
                if (nodeId && (shown.size === 0 || shown.has(nodeId))) return nodeId;
                if (node.tagName === 'bpmn:process') {
                    const pool = [...doc.getElementsByTagName('bpmn:participant')].find(p => p.getAttribute('processRef') === nodeId);
                    return pool?.getAttribute('id') ?? nodeId;
                }
            }
            return id;
        };
        isShown.tagOf = id => doc.getElementById(id)?.tagName;
        return isShown;
    };

    for (const [baseName, headName] of pairs) {
        it(`every typed change reaches a displayed owner: ${baseName} -> ${headName}`, () => {
            const baseXml = e2e(baseName);
            const headXml = e2e(headName);
            const headDiff = comparator().compare(headXml, baseXml);
            const baseDiff = comparator().compare(baseXml, headXml);
            const { claims } = run({ baseXml, headXml, headDiff, baseDiff });
            const owners = new Set(claims.map(claim => claim.change.elementId));
            const shownBase = displayedIn(baseXml);
            const shownHead = displayedIn(headXml);
            const shownOn = side => (side === 'base' ? shownBase : shownHead);
            claims.forEach(claim => {
                const shown = shownOn(claim.change.side);
                assert.ok(shown.ownerOf(claim.change.elementId) === claim.change.elementId, `not displayed: ${claim.change.elementId}`);
                assert.equal(claim.change.elementType, shown.tagOf(claim.change.elementId), `type of ${claim.change.elementId}`);
            });

            const removed = new Set([...baseDiff.missingShapeIds, ...baseDiff.missingRowIds]);
            const expected = [
                ...headDiff.changes.map(change => ({ change, shown: shownHead, flipped: false })),
                ...baseDiff.changes.filter(c => removed.has(c.elementId)).map(change => ({ change, shown: shownBase, flipped: true }))
            ];
            const flip = op => ({ added: 'removed', removed: 'added' })[op] ?? op;
            for (const { change: c, shown, flipped } of expected) {
                const owner = shown.ownerOf(c.elementId);
                const [before, after, op] = flipped ? [c.mine, c.other, flip(c.op)] : [c.other, c.mine, c.op];
                const found = claims.some(({ change }) => change.elementId === owner && change.ownerType === c.ownerType
                    && change.field === c.field && change.op === op && change.before === before && change.after === after
                    && change.ref?.id === c.ref?.id);
                assert.ok(found, `record has no claim on ${owner}: ${JSON.stringify(c)}`);
            }

            const listed = [
                ...[...headDiff.changedShapeIds, ...headDiff.changedRowIds, ...headDiff.changedProcessIds,
                    ...headDiff.missingShapeIds, ...headDiff.missingRowIds].map(id => shownHead.ownerOf(id)),
                ...[...baseDiff.missingShapeIds, ...baseDiff.missingRowIds].map(id => shownBase.ownerOf(id))
            ];
            listed.forEach(id => assert.ok(owners.has(id), `id with no claim: ${id}`));
        });
    }
});
