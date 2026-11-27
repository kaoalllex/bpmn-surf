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
        const reverse = compare(hitPolicy(base, 'hitPolicy="UNIQUE"'), hitPolicy(swapped, 'hitPolicy="UNIQUE"'));
        assert.deepEqual(Array.from(reverse.headerDiffSelectors), HIT_POLICY_CELL);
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

describe('DmnXmlComparator rule-level changes', () => {
    const DESCRIPTION = '        <description>big order</description>\n';
    const entryText = (id, text) => `<inputEntry id="${id}">\n          <text>${text}</text>`;

    it('reports a description removed on one side', () => {
        const removed = variant(DESCRIPTION, '');
        assert.deepEqual(mapToObject(compare(removed, base).changedRuleIdToDiffsMap), { Rule_2: ['description'] });
        assert.deepEqual(mapToObject(compare(base, removed).changedRuleIdToDiffsMap), { Rule_2: ['description'] });
    });

    it('treats an empty description as none', () => {
        const empty = variant(DESCRIPTION, '        <description></description>\n');
        const none = variant(DESCRIPTION, '');
        assert.equal(compare(empty, none).changedRuleIdToDiffsMap.size, 0);
        assert.equal(compare(none, empty).changedRuleIdToDiffsMap.size, 0);
    });

    it('reports an entry whose id was regenerated with new text', () => {
        const regenerated = variant(entryText('UnaryTests_1', '&lt; 100'), entryText('UnaryTests_1x', '&lt; 200'));
        assert.deepEqual(mapToObject(compare(regenerated, base).changedRuleIdToDiffsMap), { Rule_1: ['UnaryTests_1x'] });
        assert.deepEqual(mapToObject(compare(base, regenerated).changedRuleIdToDiffsMap), { Rule_1: ['UnaryTests_1'] });
    });

    it('reports a change of text that merely looks like an id attribute', () => {
        const withText = (text) => variant(entryText('UnaryTests_1', '&lt; 100'), entryText('UnaryTests_1', text));
        const changed = compare(withText('a id=&quot;x&quot;'), withText('a id=&quot;y&quot;'));
        assert.deepEqual(mapToObject(changed.changedRuleIdToDiffsMap), { Rule_1: ['UnaryTests_1'] });
    });

    it('ignores a regenerated entry id with the same text', () => {
        const regenerated = variant('<inputEntry id="UnaryTests_1">', '<inputEntry id="UnaryTests_1x">');
        assert.equal(compare(regenerated, base).changedRuleIdToDiffsMap.size, 0);
        assert.equal(compare(base, regenerated).changedRuleIdToDiffsMap.size, 0);
    });

    it('leaves the rules quiet when a column was added', () => {
        const addedInputColumn = fixture('added-input-column.dmn');
        const result = compare(addedInputColumn, base);
        assert.deepEqual(Array.from(result.missingInputIds), ['Input_2']);
        assert.equal(result.changedRuleIdToDiffsMap.size, 0);
        assert.equal(compare(base, addedInputColumn).changedRuleIdToDiffsMap.size, 0);
    });

    it('reports a changed annotationEntry', () => {
        const withNotes = (a1) => variant(
            '<output id="Output_1" label="Discount" name="discount" typeRef="double" />',
            '<output id="Output_1" label="Discount" name="discount" typeRef="double" /><annotation name="Notes" />'
        ).replace('<text>0</text>\n        </outputEntry>',
            `<text>0</text>\n        </outputEntry><annotationEntry><text>${a1}</text></annotationEntry>`);
        const changed = { Rule_1: ['annotationEntry'] };
        assert.deepEqual(mapToObject(compare(withNotes('x'), withNotes('y')).changedRuleIdToDiffsMap), changed);
        const oneSided = withNotes('x').replace('<annotationEntry><text>x</text></annotationEntry>', '');
        assert.deepEqual(mapToObject(compare(withNotes('x'), oneSided).changedRuleIdToDiffsMap), changed);
        assert.deepEqual(mapToObject(compare(oneSided, withNotes('x')).changedRuleIdToDiffsMap), changed);
        assert.equal(compare(withNotes('x'), withNotes('x')).changedRuleIdToDiffsMap.size, 0);
    });
});

describe('DmnXmlComparator rule entries follow their column', () => {
    const entry = (tag, id, text) => `<${tag} id="${id}"><text>${text}</text></${tag}>`;
    const column = (id, label) => `<input id="${id}" label="${label}"><inputExpression id="E_${id}" typeRef="string"><text>${label}</text></inputExpression></input>`;
    // columns: [[id, label]...]; entries: per rule, one entry text per column, ids derived from the column id
    const table = (columns, rows) => `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="D"><decision id="Dec" name="N"><decisionTable id="T" hitPolicy="FIRST">${columns.map(([id, label]) => column(id, label)).join('')}<output id="O" label="Out" name="o" typeRef="string" />${rows.map((cells, r) => `<rule id="R${r}">${cells.map(([id, text]) => entry('inputEntry', 'N_' + id + r, text)).join('')}${entry('outputEntry', 'Out' + r, '1')}</rule>`).join('')}</decisionTable></decision></definitions>`;
    const rows = (...ids) => [0, 1].map(r => ids.map(id => [id, `${id}${r}`]));
    const cols = (...ids) => ids.map(id => [id, id]);

    it('stays quiet when a column is replaced by another', () => {
        const a = table(cols('A'), rows('A'));
        const b = table(cols('B'), rows('B'));
        assert.equal(compare(a, b).changedRuleIdToDiffsMap.size, 0);
        assert.equal(compare(b, a).changedRuleIdToDiffsMap.size, 0);
    });

    it('stays quiet when one column is removed and another added', () => {
        const a = table(cols('A', 'B'), rows('A', 'B'));
        const b = table(cols('B', 'C'), rows('B', 'C'));
        assert.equal(compare(a, b).changedRuleIdToDiffsMap.size, 0);
        assert.equal(compare(b, a).changedRuleIdToDiffsMap.size, 0);
    });

    it('stays quiet when columns are reordered with their entries', () => {
        const a = table(cols('A', 'B'), rows('A', 'B'));
        const b = table(cols('B', 'A'), rows('B', 'A'));
        assert.equal(compare(a, b).changedRuleIdToDiffsMap.size, 0);
        assert.equal(compare(b, a).changedRuleIdToDiffsMap.size, 0);
    });
});

describe('DmnXmlComparator more than one decision', () => {
    const two = fixture('two-decisions.dmn');
    const twoChanged = fixture('two-decisions-changed.dmn');
    const withC = two.replace('</definitions>', '<decision id="Decision_C" name="C"><decisionTable id="Table_C"><input id="Input_C"><inputExpression id="InputExpression_C" typeRef="string"><text>c</text></inputExpression></input><output id="Output_C" label="Out C" name="c" typeRef="string" /><rule id="Rule_C1"><inputEntry id="C1_in"><text>"x"</text></inputEntry><outputEntry id="C1_out"><text>"y"</text></outputEntry></rule></decisionTable></decision></definitions>');

    it('pairs the first decision by id, not by position', () => {
        const diff = compare(twoChanged, two);
        assert.deepEqual(Array.from(diff.headerDiffSelectors), []);
        assert.deepEqual(mapToObject(diff.changedRuleIdToDiffsMap), { Rule_B1: ['B1_in'] });
        assert.deepEqual(Array.from(diff.changedOtherDecisionIds), []);
    });

    it('compares the decision it is told to', () => {
        const b = new DmnXmlComparator().compare(two, twoChanged, 'Decision_B');
        assert.deepEqual(mapToObject(b.changedRuleIdToDiffsMap), { Rule_B1: ['B1_in'] });
        assert.deepEqual(Array.from(b.headerDiffSelectors), []);
        const a = new DmnXmlComparator().compare(two, twoChanged, 'Decision_A');
        assert.equal(a.changedRuleIdToDiffsMap.size, 0);
        assert.deepEqual(Array.from(a.headerDiffSelectors), []);
        assert.deepEqual(Array.from(a.changedOtherDecisionIds), ['Decision_B']);
    });

    it('lists a decision only one version has', () => {
        assert.deepEqual(Array.from(new DmnXmlComparator().compare(two, withC, 'Decision_A').changedOtherDecisionIds), ['Decision_C']);
        const c = new DmnXmlComparator().compare(withC, two, 'Decision_C');
        assert.deepEqual(Array.from(c.missingRuleIds), ['Rule_C1']);
        assert.deepEqual(Array.from(c.missingInputIds), ['Input_C']);
        assert.deepEqual(Array.from(c.missingOutputLabels), ['Out C']);
        assert.deepEqual(Array.from(c.headerDiffSelectors), []);
    });

    it('keeps a renamed single decision compared', () => {
        const diff = compare(base.replace('id="Decision_1"', 'id="Decision_2"'), base);
        assert.deepEqual(Array.from(diff.missingRuleIds), []);
        assert.equal(diff.changedRuleIdToDiffsMap.size, 0);
        assert.deepEqual(Array.from(diff.headerDiffSelectors), []);
    });

    it('skips a first decision that has no table', () => {
        const literal = base.replace('<decision id="Decision_1"', '<decision id="Decision_L" name="L"><literalExpression id="Lit_1"><text>1</text></literalExpression></decision><decision id="Decision_1"');
        const diff = compare(literal, literal);
        assert.deepEqual(Array.from(diff.missingRuleIds), []);
        assert.deepEqual(Array.from(diff.missingInputIds), []);
        assert.deepEqual(Array.from(diff.changedOtherDecisionIds), []);
        assert.equal(diff.changedRuleIdToDiffsMap.size, 0);
    });

    it('does not pair a decision that became a literal expression with an unrelated table', () => {
        const other = base.replace(/<decisionTable[\s\S]*<\/decisionTable>/, '<literalExpression id="Lit"><text>1</text></literalExpression>')
            .replace('</definitions>', '<decision id="Decision_X" name="X"><decisionTable id="Table_X"><output id="Output_X" label="X" name="x" typeRef="string" /><rule id="Rule_X"><outputEntry id="X_out"><text>"y"</text></outputEntry></rule></decisionTable></decision></definitions>');
        const diff = compare(base, other, 'Decision_1');
        assert.deepEqual(Array.from(diff.missingRuleIds), ['Rule_1', 'Rule_2']);
        assert.deepEqual(Array.from(diff.headerDiffSelectors), []);
        assert.equal(compare(other, base).changedRuleIdToDiffsMap.size, 0);
    });
});
