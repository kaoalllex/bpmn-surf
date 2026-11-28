'use strict';

// The `dmn` rows of the v1 catalogue: hit policy and aggregation, rule order only where it is behaviour.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('#scope');
const { replaceOnce, findingsOf, expectFinding } = require('../support/review-findings');

const base = fixture('base.dmn');
const REASON = {
    hitPolicy: 'May return different results: the hit policy or its aggregation changed',
    ruleOrder: 'Rule order matters here: under FIRST another rule may win, under RULE ORDER the matches come back in another order',
    other: 'Other change'
};
const withPolicy = (xml, attrs) => replaceOnce(xml, 'hitPolicy="FIRST"', attrs);
const RULE_1 = base.slice(base.indexOf('      <rule id="Rule_1">'), base.indexOf('      <rule id="Rule_2">'));
const RULE_2 = base.slice(base.indexOf('      <rule id="Rule_2">'), base.indexOf('    </decisionTable>'));
const swap = xml => replaceOnce(xml, RULE_1 + RULE_2, RULE_2 + RULE_1);

describe('dmn.hit-policy', () => {
    it('FIRST to UNIQUE is critical', () => {
        expectFinding(base, withPolicy(base, 'hitPolicy="UNIQUE"'), 'DecisionTable_1',
            { ruleId: 'dmn.hit-policy', level: 'critical', reason: REASON.hitPolicy, values: ['FIRST', 'UNIQUE'] });
    });

    it('an aggregation change is critical', () => {
        const sum = withPolicy(base, 'hitPolicy="COLLECT" aggregation="SUM"');
        expectFinding(sum, withPolicy(base, 'hitPolicy="COLLECT" aggregation="COUNT"'), 'DecisionTable_1',
            { ruleId: 'dmn.hit-policy', level: 'critical', reason: REASON.hitPolicy, values: ['SUM', 'COUNT'] });
    });

    it('UNIQUE written out and omitted is no change', () => {
        const findings = findingsOf(withPolicy(base, 'hitPolicy="UNIQUE"'), withPolicy(base, ''));
        assert.equal(findings.summary().total, 0);
    });
});

describe('dmn.rule-order', () => {
    for (const policy of ['FIRST', 'RULE ORDER']) {
        it(`a swap under ${policy} is critical`, () => {
            const ordered = withPolicy(base, `hitPolicy="${policy}"`);
            expectFinding(ordered, swap(ordered), 'DecisionTable_1', {
                ruleId: 'dmn.rule-order', level: 'critical', reason: REASON.ruleOrder,
                values: ['Rule_1, Rule_2', 'Rule_2, Rule_1']
            });
        });
    }

    for (const policy of ['UNIQUE', 'ANY', 'COLLECT', 'PRIORITY', 'OUTPUT ORDER']) {
        it(`a swap under ${policy} is a normal change`, () => {
            const ordered = withPolicy(base, `hitPolicy="${policy}"`);
            expectFinding(ordered, swap(ordered), 'DecisionTable_1', {
                ruleId: 'other.change', level: 'normal', reason: REASON.other, values: ['Rule_1, Rule_2', 'Rule_2, Rule_1']
            });
        });
    }

    it('a hit policy change with a swap under FIRST gives both findings, critical', () => {
        const head = swap(withPolicy(base, 'hitPolicy="COLLECT"'));
        for (const findings of [findingsOf(base, head), findingsOf(head, base)]) {
            const found = findings.findingsFor('DecisionTable_1');
            assert.equal(found.map(finding => finding.ruleId).sort().join(), 'dmn.hit-policy,dmn.rule-order');
            assert.ok(found.every(finding => finding.level === 'critical'));
            assert.equal(findings.levelOf('DecisionTable_1'), 'critical');
        }
    });
});
