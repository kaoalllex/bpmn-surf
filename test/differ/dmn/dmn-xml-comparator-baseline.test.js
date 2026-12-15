'use strict';

// Pins today's comparator result over the DMN fixture pairs, so adding fields cannot change what
// the differ shows. BASELINE_WRITE=1 regenerates test/fixtures/comparator-baseline/dmn.json.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createScope } = require('#scope');

const { DmnXmlComparator } = createScope();

const FIXTURES = path.join(__dirname, '../../fixtures');
const E2E_FIXTURES = path.join(__dirname, '../../e2e/fixtures');
const BASELINE = path.join(FIXTURES, 'comparator-baseline/dmn.json');
const FIELDS = ['headerDiffSelectors', 'missingInputIds', 'changedInputIds', 'missingOutputLabels',
    'changedOutputLabels', 'missingRuleIds', 'changedRuleIdToDiffsMap', 'changedOtherDecisionIds'];

const pairs = [[path.join(E2E_FIXTURES, 'c8-payment-risk.dmn'), path.join(E2E_FIXTURES, 'c8-payment-risk.dmn')]];
for (const changed of ['added-rule', 'dmn-cell-changed', 'changed-header', 'changed-input', 'changed-output-label',
    'added-input-column', 'added-output-column', 'changed-rule']) {
    pairs.push([path.join(FIXTURES, 'base.dmn'), path.join(FIXTURES, changed + '.dmn')]);
}
pairs.push([path.join(FIXTURES, 'two-decisions.dmn'), path.join(FIXTURES, 'two-decisions-changed.dmn')]);

// The comparator runs in the scope's realm, so `instanceof Map` is false for its results
function plain(value) {
    const tag = Object.prototype.toString.call(value);
    if (tag === '[object Map]') {
        return [...value].map(([k, v]) => [k, plain(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    }
    if (tag === '[object Set]') {
        return [...value].map(plain).sort();
    }
    return Array.isArray(value) ? value.map(plain) : value;
}

// Both decisions of the two-decision pair are shown in turn
const DECISIONS = { 'two-decisions.dmn': [undefined, 'Decision_B'], 'two-decisions-changed.dmn': [undefined, 'Decision_B'] };

function snapshot() {
    const out = {};
    for (const [a, b] of pairs) {
        const xmlA = fs.readFileSync(a, 'utf8');
        const xmlB = fs.readFileSync(b, 'utf8');
        for (const [mine, other, xmlM, xmlO] of [[a, b, xmlA, xmlB], [b, a, xmlB, xmlA]]) {
            for (const decisionId of DECISIONS[path.basename(mine)] ?? [undefined]) {
                const result = new DmnXmlComparator().compare(xmlM, xmlO, decisionId);
                const entry = {};
                FIELDS.forEach(field => { entry[field] = plain(result[field]); });
                out[`${path.basename(mine)} <- ${path.basename(other)}${decisionId ? ' @' + decisionId : ''}`] = entry;
            }
        }
    }
    return JSON.parse(JSON.stringify(out));
}

describe('DmnXmlComparator baseline', () => {
    it('keeps the pre-FEAT-0040 result fields over the DMN fixture pairs', () => {
        const actual = snapshot();
        if (process.env.BASELINE_WRITE) {
            fs.writeFileSync(BASELINE, JSON.stringify(actual, null, 1) + '\n');
            return;
        }
        assert.deepEqual(actual, JSON.parse(fs.readFileSync(BASELINE, 'utf8')));
    });
});
