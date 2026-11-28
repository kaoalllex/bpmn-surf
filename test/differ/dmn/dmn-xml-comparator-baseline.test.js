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

function snapshot() {
    const out = {};
    for (const [a, b] of pairs) {
        const xmlA = fs.readFileSync(a, 'utf8');
        const xmlB = fs.readFileSync(b, 'utf8');
        for (const [mine, other, xmlM, xmlO] of [[a, b, xmlA, xmlB], [b, a, xmlB, xmlA]]) {
            const result = new DmnXmlComparator().compare(xmlM, xmlO);
            const entry = {};
            FIELDS.forEach(field => {
                entry[field] = result[field] instanceof Map ? [...result[field]] : result[field];
            });
            out[`${path.basename(mine)} <- ${path.basename(other)}`] = entry;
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
