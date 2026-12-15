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
    other: 'Other change',
    rule: 'May return different results: a rule was added or removed',
    column: 'May evaluate differently, or break callers that read the result: a column was added or removed',
    definition: 'May evaluate differently, or break callers that read the result by name: an input expression or type, or an output name or type changed',
    entry: 'May match other inputs or return other values: an entry of this rule changed'
};
const addedRule = fixture('added-rule.dmn');
const addedInput = fixture('added-input-column.dmn');
const addedOutput = fixture('added-output-column.dmn');
const level = (ruleId, level, reason, values) => ({ ruleId, level, reason, values });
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

describe('dmn.hit-policy aggregation', () => {
    it('an aggregation outside COLLECT is a normal change', () => {
        expectFinding(withPolicy(base, 'hitPolicy="FIRST" aggregation="SUM"'), base, 'DecisionTable_1',
            level('other.change', 'normal', REASON.other, ['SUM', null]));
    });

    it('an aggregation added under COLLECT is critical', () => {
        expectFinding(withPolicy(base, 'hitPolicy="COLLECT"'), withPolicy(base, 'hitPolicy="COLLECT" aggregation="SUM"'),
            'DecisionTable_1', level('dmn.hit-policy', 'critical', REASON.hitPolicy, [null, 'SUM']));
    });

    it('UNIQUE to FIRST with a reorder gives both findings', () => {
        const unique = withPolicy(base, 'hitPolicy="UNIQUE"');
        const head = swap(base);
        for (const findings of [findingsOf(unique, head), findingsOf(head, unique)]) {
            const found = findings.findingsFor('DecisionTable_1');
            assert.equal(found.map(finding => finding.ruleId).sort().join(), 'dmn.hit-policy,dmn.rule-order');
            assert.ok(found.every(finding => finding.level === 'critical'));
        }
    });
});

describe('dmn.rule-added', () => {
    it('an added rule is a warning', () => {
        expectFinding(base, addedRule, 'Rule_3', level('dmn.rule-added', 'warning', REASON.rule));
    });
});

describe('dmn.column-added', () => {
    it('an added input column is critical and its entries stay quiet', () => {
        expectFinding(base, addedInput, 'Input_2', level('dmn.column-added', 'critical', REASON.column));
        assert.equal(findingsOf(base, addedInput).findingsFor('Rule_1').length, 0);
    });

    it('an added output column is critical', () => {
        expectFinding(base, addedOutput, 'Output_2', level('dmn.column-added', 'critical', REASON.column));
    });
});

describe('dmn.column-definition', () => {
    const column = (from, to, id, values) =>
        expectFinding(base, replaceOnce(base, from, to), id, level('dmn.column-definition', 'critical', REASON.definition, values));

    it('an input expression text is critical', () => column('<text>amount</text>', '<text>amount + 1</text>', 'Input_1', ['amount', 'amount + 1']));
    it('an input type is critical', () => column('typeRef="integer"', 'typeRef="number"', 'Input_1', ['integer', 'number']));
    it('an expression language is critical', () => column('<inputExpression id="InputExpression_1"', '<inputExpression id="InputExpression_1" expressionLanguage="feel"', 'Input_1', [null, 'feel']));
    it('an input variable is critical', () => {
        const camunda = replaceOnce(base, '<definitions ', '<definitions xmlns:camunda="http://camunda.org/schema/1.0/dmn" ');
        expectFinding(camunda, replaceOnce(camunda, '<input id="Input_1"', '<input id="Input_1" camunda:inputVariable="amt"'),
            'Input_1', level('dmn.column-definition', 'critical', REASON.definition, [null, 'amt']));
    });
    it('an output name is critical', () => column('name="discount" typeRef', 'name="rebate" typeRef', 'Output_1', ['discount', 'rebate']));
    it('an output type is critical', () => column('typeRef="double"', 'typeRef="integer"', 'Output_1', ['double', 'integer']));

    it('input values are a normal change', () => {
        const values = replaceOnce(base, '</inputExpression>', '</inputExpression><inputValues id="IV_1"><text>"a"</text></inputValues>');
        const found = findingsOf(base, values).findingsFor('Input_1');
        assert.equal(found.map(finding => `${finding.ruleId}:${finding.level}`).join(), 'other.change:normal');
    });
});

describe('dmn.entry', () => {
    const entry = (from, to, id, values) =>
        expectFinding(base, replaceOnce(base, from, to), id, level('dmn.entry', 'warning', REASON.entry, values));

    it('an input entry is a warning', () => entry('&lt; 100', '&lt; 200', 'Rule_1', ['&lt; 100', '&lt; 200'].map(v => v.replace('&lt;', '<'))));
    it('an output entry is a warning', () => entry('<text>0.1</text>', '<text>0.2</text>', 'Rule_2', ['0.1', '0.2']));

    it('an entry dropped from a rule while its column stays is a warning, in both directions', () => {
        const incomplete = replaceOnce(base, base.match(/ *<inputEntry id="UnaryTests_1">[\s\S]*?<\/inputEntry>\n/)[0], '');
        for (const findings of [findingsOf(base, incomplete), findingsOf(incomplete, base)]) {
            assert.ok(findings.findingsFor('Rule_1').some(finding => finding.ruleId === 'dmn.entry' && finding.level === 'warning'),
                JSON.stringify(findings.findingsFor('Rule_1').map(f => f.ruleId)));
        }
    });

    it('an entry that now sits under another column is a warning', () => {
        const [first, second] = ['Input_1', 'Input_2'].map(id =>
            addedInput.slice(addedInput.indexOf(`      <input id="${id}"`), addedInput.indexOf('      </input>', addedInput.indexOf(`<input id="${id}"`)) + '      </input>\n'.length - 1));
        const swapped = replaceOnce(addedInput, first + '\n' + second, second + '\n' + first);
        for (const findings of [findingsOf(addedInput, swapped), findingsOf(swapped, addedInput)]) {
            for (const id of ['Rule_1', 'Rule_2']) {
                assert.ok(findings.findingsFor(id).some(finding => finding.ruleId === 'dmn.entry' && finding.level === 'warning'), id);
            }
        }
    });
});
