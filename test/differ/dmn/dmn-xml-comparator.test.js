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

    it('an omitted hit policy equals UNIQUE', () => {
        const unique = hitPolicy(base, 'hitPolicy="UNIQUE"');
        const omitted = hitPolicy(base, '');
        for (const [a, b] of [[unique, omitted], [omitted, unique]]) {
            const result = compare(a, b);
            assert.deepEqual(Array.from(result.headerDiffSelectors), []);
            assert.equal(result.changes.filter(c => c.field === 'hitPolicy').length, 0);
        }
        const reordered = compare(hitPolicy(swapped, ''), unique).changes.find(c => c.field === 'ruleOrder');
        assert.deepEqual(JSON.parse(JSON.stringify(reordered.context.hitPolicy)), ['UNIQUE', 'UNIQUE']);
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

    it('does not pair a renamed table with a decision that kept its id as a literal expression', () => {
        const head = base.replace('id="Decision_1"', 'id="X"')
            .replace('</definitions>', '<decision id="Decision_1" name="L"><literalExpression id="Lit"><text>1</text></literalExpression></decision></definitions>');
        const x = new DmnXmlComparator().compare(head, base, 'X');
        assert.equal(x.counterpartId, null);
        assert.deepEqual(Array.from(x.missingRuleIds), ['Rule_1', 'Rule_2']);
        assert.deepEqual(Array.from(x.missingInputIds), ['Input_1']);
        assert.deepEqual(Array.from(x.missingOutputIds), ['Output_1']);
        assert.equal(new DmnXmlComparator().compare(base, head, 'Decision_1').counterpartId, null);
    });
});

describe('DmnXmlComparator typed changes', () => {
    const fs = require('node:fs');
    const path = require('node:path');

    const changesOf = (result, id) => result.changes.filter(c => c.elementId === id);
    const plain = value => JSON.parse(JSON.stringify(value));
    // the record has every listed property with exactly that value
    function assertHas(change, expected) {
        assert.ok(change, 'a change was expected');
        assert.deepEqual(plain(Object.fromEntries(Object.keys(expected).map(k => [k, change[k]]))), expected);
    }
    const sole = (result, id, predicate = () => true) => {
        const found = changesOf(result, id).filter(predicate);
        assert.equal(found.length, 1, JSON.stringify(found));
        return found[0];
    };

    it('records a hit policy change', () => {
        const result = compare(variant('hitPolicy="FIRST"', 'hitPolicy="COLLECT"'), base);
        assertHas(sole(result, 'DecisionTable_1'), {
            elementType: 'decisionTable', ownerType: 'decisionTable', field: 'hitPolicy', op: 'changed',
            mine: 'COLLECT', other: 'FIRST', context: { hitPolicy: ['COLLECT', 'FIRST'] }
        });
        const aggregated = compare(variant('hitPolicy="FIRST"', 'hitPolicy="FIRST" aggregation="SUM"'), base);
        assertHas(sole(aggregated, 'DecisionTable_1'), { field: 'aggregation', op: 'added', mine: 'SUM', other: null });
    });

    it('records a rule reorder as one table change', () => {
        const rules = base.match(/ *<rule id="Rule_1">[\s\S]*?<\/rule>\n/)[0];
        const rule2 = base.match(/ *<rule id="Rule_2">[\s\S]*?<\/rule>\n/)[0];
        const swapped = base.replace(rules + rule2, rule2 + rules);
        assert.notEqual(swapped, base);
        const result = compare(swapped, base);
        assertHas(sole(result, 'DecisionTable_1'),
            { field: 'ruleOrder', op: 'reordered', mine: 'Rule_2, Rule_1', other: 'Rule_1, Rule_2' });
        assert.equal(result.changes.length, 1);
    });

    it('records the decision name', () => {
        assertHas(sole(compare(changedHeader, base), 'Decision_1'),
            { elementType: 'decision', ownerType: 'decision', field: 'name', op: 'changed', mine: 'Rebate', other: 'Discount' });
    });

    it('records column fields', () => {
        const label = compare(variant('label="Amount"', 'label="Total"'), base);
        assertHas(sole(label, 'Input_1'), { elementType: 'input', ownerType: 'input', field: 'label', mine: 'Total' });

        assertHas(sole(compare(changedInput, base), 'Input_1'),
            { ownerType: 'inputExpression', field: 'text', mine: 'total', other: 'amount' });

        const named = compare(variant('name="discount" typeRef', 'name="rebate" typeRef'), base);
        assertHas(sole(named, 'Output_1'), { ownerType: 'output', field: 'name' });
        assert.deepEqual(Array.from(named.changedOutputIds), ['Output_1']);
        assert.deepEqual(Array.from(named.changedOutputIds).length, named.changedOutputLabels.length);
    });

    it('records rule cells', () => {
        const noDescription = compare(variant('<description>small order</description>', ''), base);
        assertHas(sole(noDescription, 'Rule_1'),
            { ownerType: 'description', field: 'text', op: 'removed', mine: null, other: 'small order' });

        const entry = compare(changedRule, base);
        assertHas(sole(entry, 'Rule_1'), { ownerType: 'inputEntry', field: 'text', key: 'UnaryTests_1' });

        const annotated = compare(variant('</outputEntry>\n      </rule>\n      <rule id="Rule_2">',
            '</outputEntry><annotationEntry><text>note</text></annotationEntry>\n      </rule>\n      <rule id="Rule_2">'), base);
        assertHas(sole(annotated, 'Rule_1'), { ownerType: 'annotationEntry', field: 'text', op: 'added', mine: 'note' });
    });

    it('records added rules and columns', () => {
        assertHas(sole(compare(addedRule, base), 'Rule_3', c => c.field === null), { op: 'added', ownerType: 'rule' });
        const result = compare(fixture('added-input-column.dmn'), base);
        assertHas(sole(result, 'Input_2'), { elementType: 'input', op: 'added', field: null });
    });

    it('lists every id the result lists', () => {
        const dir = path.join(__dirname, '../../fixtures');
        const docs = fs.readdirSync(dir).filter(f => f.endsWith('.dmn')).map(f => fs.readFileSync(path.join(dir, f), 'utf8'));
        docs.push(fs.readFileSync(path.join(__dirname, '../../e2e/fixtures/c8-payment-risk.dmn'), 'utf8'));
        for (const mine of docs) {
            for (const other of docs) {
                const result = compare(mine, other);
                const has = id => result.changes.some(c => c.elementId === id);
                const ids = [...result.missingInputIds, ...result.changedInputIds, ...result.changedOutputIds,
                    ...result.missingOutputIds, ...result.missingRuleIds, ...result.changedRuleIdToDiffsMap.keys(),
                    ...result.changedOtherDecisionIds];
                assert.deepEqual(ids.filter(id => !has(id)).length, 0);
                assert.equal(result.changedOutputIds.length, result.changedOutputLabels.length);
                assert.equal(result.missingOutputIds.length, result.missingOutputLabels.length);
                if (result.headerDiffSelectors.length > 0) {
                    assert.ok(result.changes.some(c => ['decision', 'decisionTable'].includes(c.elementType)));
                }
                const listed = new Set(ids);
                result.changes.filter(c => !['decision', 'decisionTable'].includes(c.elementType))
                    .forEach(c => assert.ok(listed.has(c.elementId), c.elementId));
            }
        }
    });

    it('records a changed cell written as CDATA', () => {
        const cdata = text => variant('<text>&lt; 100</text>', `<text><![CDATA[${text}]]></text>`);
        assertHas(sole(compare(cdata('< 200'), cdata('< 300')), 'Rule_1'),
            { ownerType: 'inputEntry', field: 'text', mine: '< 200', other: '< 300' });
        assertHas(sole(compare(cdata('< 200'), base), 'Rule_1'),
            { ownerType: 'inputEntry', field: 'text', mine: '< 200', other: '< 100' });
    });

    it('records the other decisions that differ', () => {
        const changed = new DmnXmlComparator().compare(fixture('two-decisions-changed.dmn'), fixture('two-decisions.dmn'), 'Decision_A');
        assert.deepEqual(Array.from(changed.changedOtherDecisionIds), ['Decision_B']);
        assertHas(sole(changed, 'Decision_B'),
            { elementType: 'decision', ownerType: 'decision', field: null, key: null, group: null, op: 'changed' });

        const result = compare(fixture('two-decisions.dmn'), base);
        assertHas(sole(result, 'Decision_B'), { op: 'added', field: null });
        assertHas(sole(result, 'Decision_1'), { op: 'removed', field: null });
    });
});
