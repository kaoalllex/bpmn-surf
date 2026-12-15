'use strict';

// Pins today's comparator result over every fixture pair, so adding fields cannot change what the
// differ shows. BASELINE_WRITE=1 regenerates test/fixtures/comparator-baseline/bpmn.json.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createScope } = require('#scope');

const { BpmnXmlComparator } = createScope();

const FIXTURES = path.join(__dirname, '../../e2e/fixtures');
const BASELINE = path.join(__dirname, '../../fixtures/comparator-baseline/bpmn.json');
const FIELDS = ['missingShapeIds', 'missingRowIds', 'changedShapeIds', 'changedRowIds', 'changedProcessIds',
    'nodeIdToDiffsMap', 'nodeIdToConditions', 'nodeIdToMappingChanges', 'typeChangedIds', 'subProcessWithChangesIds'];

const names = fs.readdirSync(FIXTURES).filter(f => f.endsWith('.bpmn')).sort();
const pairs = [];
for (const base of names.filter(f => f.endsWith('-base.bpmn'))) {
    const prefix = base.slice(0, -'-base.bpmn'.length);
    for (const changed of names.filter(f => f.startsWith(prefix + '-changed'))) {
        pairs.push([base, changed]);
    }
}
pairs.push(['base.bpmn', 'added-task.bpmn'], ['base.bpmn', 'changed-task-name.bpmn'],
    ['base.bpmn', 'changed-flow-condition.bpmn'], ['c8-payment-c7.bpmn', 'c8-payment-migrated.bpmn']);
names.forEach(name => pairs.push([name, name]));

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

function snapshot() {
    const out = {};
    for (const [a, b] of pairs) {
        const xmlA = fs.readFileSync(path.join(FIXTURES, a), 'utf8');
        const xmlB = fs.readFileSync(path.join(FIXTURES, b), 'utf8');
        for (const [mine, other, xmlM, xmlO] of [[a, b, xmlA, xmlB], [b, a, xmlB, xmlA]]) {
            const result = new BpmnXmlComparator().compare(xmlM, xmlO);
            const entry = { processNode: result.processNode?.getAttribute('id') ?? null };
            FIELDS.forEach(field => { entry[field] = plain(result[field]); });
            out[`${mine} <- ${other}`] = entry;
        }
    }
    return JSON.parse(JSON.stringify(out));
}

describe('BpmnXmlComparator baseline', () => {
    it('keeps the pre-FEAT-0040 result fields over every fixture pair', () => {
        const actual = snapshot();
        if (process.env.BASELINE_WRITE) {
            fs.writeFileSync(BASELINE, JSON.stringify(actual, null, 1) + '\n');
            return;
        }
        assert.deepEqual(actual, JSON.parse(fs.readFileSync(BASELINE, 'utf8')));
    });
});
