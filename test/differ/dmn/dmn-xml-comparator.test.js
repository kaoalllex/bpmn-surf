'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope, fixture, mapToObject } = require('#scope');

const { DmnXmlComparator } = createScope();

const base = fixture('base.dmn');
const addedRule = fixture('added-rule.dmn');
const changedHeader = fixture('changed-header.dmn');
const changedInput = fixture('changed-input.dmn');
const changedOutputLabel = fixture('changed-output-label.dmn');
const changedRule = fixture('changed-rule.dmn');

function compare(myXml, otherXml) {
    return new DmnXmlComparator().compare(myXml, otherXml);
}

// base with one anchor replaced; throws when the anchor is missing or repeated
function variant(from, to) {
    const parts = base.split(from);
    if (parts.length !== 2) {
        throw new Error(`anchor must occur exactly once, found ${parts.length - 1}: ${from}`);
    }
    return parts.join(to);
}

describe('DmnXmlComparator.compare', () => {
    it('finds no diffs for identical documents', () => {
        const result = compare(base, base);
        assert.deepEqual(Array.from(result.headerDiffSelectors), []);
        assert.deepEqual(Array.from(result.missingInputIds), []);
        assert.deepEqual(Array.from(result.changedInputIds), []);
        assert.deepEqual(Array.from(result.missingOutputLabels), []);
        assert.deepEqual(Array.from(result.changedOutputLabels), []);
        assert.deepEqual(Array.from(result.missingRuleIds), []);
        assert.equal(result.changedRuleIdToDiffsMap.size, 0);
    });

    it('detects added rule as missing in the other version', () => {
        const result = compare(addedRule, base);
        assert.deepEqual(Array.from(result.missingRuleIds), ['Rule_3']);
        assert.deepEqual(Array.from(result.headerDiffSelectors), []);
        assert.equal(result.changedRuleIdToDiffsMap.size, 0);
    });

    it('reverse direction of added rule is clean', () => {
        const result = compare(base, addedRule);
        assert.deepEqual(Array.from(result.missingRuleIds), []);
        assert.deepEqual(Array.from(result.headerDiffSelectors), []);
        assert.equal(result.changedRuleIdToDiffsMap.size, 0);
    });

    it('detects changed decision name and hit policy as header diff selectors', () => {
        const result = compare(changedHeader, base);
        assert.deepEqual(Array.from(result.headerDiffSelectors), [
            'div.decision-table-name',
            'span.hit-policy-value'
        ]);
    });

    it('detects changed input expression', () => {
        const result = compare(changedInput, base);
        assert.deepEqual(Array.from(result.changedInputIds), ['Input_1']);
        assert.deepEqual(Array.from(result.missingInputIds), []);
    });

    it('detects changed output label (reports my label)', () => {
        const result = compare(changedOutputLabel, base);
        assert.deepEqual(Array.from(result.changedOutputLabels), ['Rebate']);
        assert.deepEqual(Array.from(result.missingOutputLabels), []);
    });

    it('detects changed rule entries and descriptions per rule', () => {
        const result = compare(changedRule, base);
        assert.deepEqual(Array.from(result.missingRuleIds), []);
        assert.deepEqual(mapToObject(result.changedRuleIdToDiffsMap), {
            Rule_1: ['UnaryTests_1'],
            Rule_2: ['description']
        });
    });
});

// Inputs, outputs and rule entries are matched as serialised markup, so a file
// that is only indented differently would otherwise read as changed everywhere.
const compact = (xml) => xml.replace(/>\s+</g, '><');

describe('DmnXmlComparator document indentation', () => {
    it('finds no diffs between a compact document and its indented twin', () => {
        const result = compare(compact(base), base);
        assert.deepEqual(Array.from(result.headerDiffSelectors), []);
        assert.deepEqual(Array.from(result.changedInputIds), []);
        assert.deepEqual(Array.from(result.changedOutputLabels), []);
        assert.deepEqual(Array.from(result.missingRuleIds), []);
        assert.equal(result.changedRuleIdToDiffsMap.size, 0);
    });

    it('still detects a real change between differently indented documents', () => {
        const result = compare(compact(changedRule), base);
        assert.deepEqual(mapToObject(result.changedRuleIdToDiffsMap), {
            Rule_1: ['UnaryTests_1'],
            Rule_2: ['description']
        });
    });

    it('still detects a changed input expression between the two forms', () => {
        const result = compare(compact(changedInput), base);
        assert.deepEqual(Array.from(result.changedInputIds), ['Input_1']);
    });
});

const RULE_1 = base.slice(base.indexOf('      <rule id="Rule_1">'), base.indexOf('      <rule id="Rule_2">'));
const RULE_2 = base.slice(base.indexOf('      <rule id="Rule_2">'), base.indexOf('    </decisionTable>'));
const swapped = variant(RULE_1 + RULE_2, RULE_2 + RULE_1);
const hitPolicy = (xml, attrs) => xml.replace('hitPolicy="FIRST"', attrs);
const HIT_POLICY_CELL = ['span.hit-policy-value'];

describe('DmnXmlComparator table-level changes', () => {
    it('reports swapped rules under FIRST', () => {
        for (const [a, b] of [[swapped, base], [base, swapped]]) {
            const result = compare(a, b);
            assert.deepEqual(Array.from(result.headerDiffSelectors), HIT_POLICY_CELL);
            assert.equal(result.changedRuleIdToDiffsMap.size, 0);
            assert.deepEqual(Array.from(result.missingRuleIds), []);
        }
    });

    it('reports swapped rules under UNIQUE too', () => {
        const result = compare(hitPolicy(swapped, 'hitPolicy="UNIQUE"'), hitPolicy(base, 'hitPolicy="UNIQUE"'));
        assert.deepEqual(Array.from(result.headerDiffSelectors), HIT_POLICY_CELL);
    });

    it('reports a changed aggregation', () => {
        const max = hitPolicy(base, 'hitPolicy="COLLECT" aggregation="MAX"');
        const sum = hitPolicy(base, 'hitPolicy="COLLECT" aggregation="SUM"');
        const none = hitPolicy(base, 'hitPolicy="COLLECT"');
        for (const [a, b] of [[max, sum], [sum, max], [sum, none], [none, sum]]) {
            assert.deepEqual(Array.from(compare(a, b).headerDiffSelectors), HIT_POLICY_CELL);
        }
    });

    it('names the hit-policy cell once', () => {
        const result = compare(hitPolicy(swapped, 'hitPolicy="COLLECT" aggregation="SUM"'), base);
        assert.deepEqual(Array.from(result.headerDiffSelectors), HIT_POLICY_CELL);
    });

    it('ignores an added or removed rule', () => {
        const inserted = variant(
            '      <rule id="Rule_2">',
            '      <rule id="Rule_new"><inputEntry id="UnaryTests_n"><text>1</text></inputEntry><outputEntry id="LiteralExpression_n"><text>1</text></outputEntry></rule>\n      <rule id="Rule_2">'
        );
        for (const [a, b, missing] of [[inserted, base, ['Rule_new']], [base, inserted, []]]) {
            const result = compare(a, b);
            assert.deepEqual(Array.from(result.headerDiffSelectors), []);
            assert.deepEqual(Array.from(result.missingRuleIds), missing);
        }
    });

    it('ignores indentation', () => {
        assert.deepEqual(Array.from(compare(compact(swapped), base).headerDiffSelectors), HIT_POLICY_CELL);
    });
});
