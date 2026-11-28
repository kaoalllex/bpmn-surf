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
            const keys = result.claims.map(claim => JSON.stringify(plain(claim.change)));
            assert.equal(new Set(keys).size, keys.length);
        });

        it('keeps every id when the document has no diagram section', () => {
            const result = run({ baseXml: camunda, headXml: changed(camunda) });
            assert.ok(claimsOn(result, 'ErrorEventDefinition_1').length > 0);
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

describe('BpmnXmlAnalyzer coverage over the fixture pairs', () => {
    const names = fs.readdirSync(E2E).filter(f => f.endsWith('.bpmn')).sort();
    const pairs = [];
    for (const base of names.filter(f => f.endsWith('-base.bpmn'))) {
        const prefix = base.slice(0, -'-base.bpmn'.length);
        names.filter(f => f.startsWith(prefix + '-changed')).forEach(changed => pairs.push([base, changed]));
    }
    pairs.push(['base.bpmn', 'changed-task-name.bpmn'], ['c8-payment-c7.bpmn', 'c8-payment-migrated.bpmn']);

    const displayedIn = xml => {
        const doc = new window.DOMParser().parseFromString(xml, 'text/xml');
        const shown = new Set([...doc.querySelectorAll('BPMNShape, BPMNEdge')].map(n => n.getAttribute('bpmnElement')));
        const isShown = id => shown.size === 0 || shown.has(id) || doc.getElementById(id)?.tagName === 'bpmn:process';
        // the id itself when displayed, else its nearest displayed ancestor
        isShown.ownerOf = id => {
            for (let node = doc.getElementById(id); node?.nodeType === 1; node = node.parentNode) {
                if (node.getAttribute('id') && isShown(node.getAttribute('id'))) return node.getAttribute('id');
            }
            return id;
        };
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
            claims.forEach(claim => assert.ok(
                (claim.change.side === 'base' ? shownBase : shownHead)(claim.change.elementId),
                `not displayed: ${claim.change.elementId}`));

            const removed = new Set([...baseDiff.missingShapeIds, ...baseDiff.missingRowIds]);
            const expected = [
                ...headDiff.changes.map(change => ({ change, side: 'head' })),
                ...baseDiff.changes.filter(c => removed.has(c.elementId)).map(change => ({ change, side: 'base' }))
            ];
            const keyOf = (id, c, before, after, op) => JSON.stringify([id, c.ownerType, c.field, op, before, after, c.ref?.id]);
            const claimKeys = new Set(claims.map(({ change: c }) => keyOf(c.elementId, c, c.before, c.after, c.op)));
            const flip = op => ({ added: 'removed', removed: 'added' })[op] ?? op;
            for (const { change: c, side } of expected) {
                const [before, after, op] = side === 'base' ? [c.mine, c.other, flip(c.op)] : [c.other, c.mine, c.op];
                const found = [...claimKeys].some(key => {
                    const [, ownerType, field, claimOp, claimBefore, claimAfter, ref] = JSON.parse(key);
                    return ownerType === c.ownerType && field === c.field && claimOp === op
                        && claimBefore === before && claimAfter === after && ref === (c.ref?.id ?? null);
                });
                assert.ok(found, `record has no claim: ${JSON.stringify(c)}`);
            }

            const sideOf = (id, shown) => shown.ownerOf(id);
            const listed = [
                ...[...headDiff.changedShapeIds, ...headDiff.changedRowIds, ...headDiff.changedProcessIds,
                    ...headDiff.missingShapeIds, ...headDiff.missingRowIds].map(id => sideOf(id, shownHead)),
                ...[...baseDiff.missingShapeIds, ...baseDiff.missingRowIds].map(id => sideOf(id, shownBase))
            ];
            listed.forEach(id => assert.ok(owners.has(id), `id with no claim: ${id}`));
        });
    }
});
