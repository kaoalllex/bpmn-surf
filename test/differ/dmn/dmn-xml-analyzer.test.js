'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope, fixture } = require('#scope');

const { window, DmnXmlComparator, DmnXmlAnalyzer } = createScope();

const run = input => new DmnXmlAnalyzer(new DmnXmlComparator()).run(input);
const base = fixture('base.dmn');

describe('DmnXmlAnalyzer', () => {
    it('keeps a removed rule on the base side', () => {
        const { claims, layoutChanged } = run({ baseXml: fixture('added-rule.dmn'), headXml: base });
        const removed = claims.filter(claim => claim.change.elementType === 'rule');
        assert.ok(removed.length > 0);
        removed.forEach(claim => assert.equal(claim.change.side, 'base'));
        assert.ok(removed.some(claim => claim.change.op === 'removed' && claim.change.field === null));
        assert.equal(layoutChanged, false);

        const added = run({ baseXml: base, headXml: fixture('added-rule.dmn') }).claims
            .filter(claim => claim.change.elementType === 'rule');
        added.forEach(claim => assert.equal(claim.change.side, 'head'));
    });

    it('puts table changes on the table id', () => {
        const { claims } = run({ baseXml: base, headXml: fixture('changed-header.dmn') });
        const table = claims.filter(claim => claim.change.ownerType === 'decisionTable');
        assert.ok(table.length > 0);
        const tableId = new window.DOMParser().parseFromString(base, 'text/xml').getElementsByTagName('decisionTable')[0].getAttribute('id');
        table.forEach(claim => assert.equal(claim.change.elementId, tableId));
    });

    it('orders a table without an id like its decision', () => {
        const noId = xml => xml.replace('<decisionTable id="DecisionTable_1"', '<decisionTable');
        const { claims, order } = run({ baseXml: noId(base), headXml: noId(fixture('changed-header.dmn')) });
        const table = claims.filter(claim => claim.change.elementId === 'Decision_1/decisionTable');
        assert.ok(table.length > 0);
        table.forEach(claim => assert.equal(claim.order, order.get('Decision_1')));
    });

    it('uses the diffs it is given', () => {
        const comparator = new DmnXmlComparator();
        const headXml = fixture('changed-rule.dmn');
        const spy = { compare: () => assert.fail('must not compare') };
        const result = new DmnXmlAnalyzer(spy).run({ baseXml: base, headXml,
            headDiff: comparator.compare(headXml, base), baseDiff: comparator.compare(base, headXml) });
        assert.ok(result.claims.length > 0);
    });

    // Other decisions of the file are not on screen: their changes are only logged (FEAT-0045).
    it('claims nothing for a decision that is not shown', () => {
        const two = fixture('two-decisions.dmn');
        const { claims } = run({ baseXml: two, headXml: fixture('two-decisions-changed.dmn'), decisionId: 'Decision_A' });
        assert.deepEqual(Array.from(claims, claim => claim.change.elementId), []);
        const withC = two.replace('</definitions>', '<decision id="Decision_C" name="C"></decision></definitions>');
        assert.equal(run({ baseXml: withC, headXml: two, decisionId: 'Decision_A' }).claims.length, 0);
    });

    it('maps a renamed decision and table to their head ids', () => {
        const head = base.replace('id="Decision_1"', 'id="Decision_9"').replace('id="DecisionTable_1"', 'id="DecisionTable_9"');
        const { aliases, claims } = run({ baseXml: base, headXml: head.replace('hitPolicy="FIRST"', 'hitPolicy="UNIQUE"') });
        assert.deepEqual(JSON.parse(JSON.stringify([...aliases])), [['Decision_1', 'Decision_9'], ['DecisionTable_1', 'DecisionTable_9']]);
        assert.ok(claims.some(claim => claim.change.elementId === 'DecisionTable_9'));
    });

    it('never reviews another decision for one the base version lacks', () => {
        const two = fixture('two-decisions.dmn');
        const decisionA = two.slice(two.indexOf('<decision id="Decision_A"'), two.indexOf('<decision id="Decision_B"'));
        const baseB = two.replace(decisionA, '').replace('<rule id="Rule_B1">', '<rule id="Rule_B0"></rule><rule id="Rule_B1">');
        const ids = run({ baseXml: baseB, headXml: two, decisionId: 'Decision_A' }).claims.map(claim => claim.change.elementId);
        assert.ok(ids.includes('Rule_A1'), ids);
        assert.ok(!ids.includes('Rule_B0'), ids);
    });
});
