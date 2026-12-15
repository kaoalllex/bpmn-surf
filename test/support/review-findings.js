'use strict';

// Helpers of the review-rule tests: real comparator + analyzer + ReviewFindings over two documents.

const assert = require('node:assert/strict');
const { createScope } = require('#scope');

const { BpmnXmlComparator, BpmnXmlAnalyzer, DmnXmlComparator, DmnXmlAnalyzer, ReviewFindings } = createScope();

function replaceOnce(xml, from, to) {
    assert.equal(xml.split(from).length, 2, `anchor must occur once: ${from}`);
    return xml.replace(from, to);
}

function findingsOf(baseXml, headXml) {
    const result = baseXml.includes('/DMN/')
        ? new DmnXmlAnalyzer(new DmnXmlComparator()).run({ baseXml, headXml, decisionId: 'Decision_1' })
        : new BpmnXmlAnalyzer(new BpmnXmlComparator()).run({ baseXml, headXml });
    const findings = new ReviewFindings();
    findings.add('xml', result.claims, result);
    return findings;
}

const format = ReviewFindings.formatValues;

// Asserts the one finding of `id` (rule, level, reason) in both Switch directions; `values` is the
// [before, after] of one of its changes (swapped for the reverse direction).
function expectFinding(baseXml, headXml, id, expected) {
    for (const [findings, swap] of [[findingsOf(baseXml, headXml), false], [findingsOf(headXml, baseXml), true]]) {
        const found = findings.findingsFor(id);
        assert.equal(found.length, 1, `${id}: ${JSON.stringify(found.map(f => [f.ruleId, f.level]))}`);
        const [finding] = found;
        assert.equal(finding.ruleId, expected.ruleId);
        assert.equal(finding.level, expected.level);
        assert.equal(finding.reason, expected.reason);
        if (expected.values) {
            const [before, after] = swap ? [expected.values[1], expected.values[0]] : expected.values;
            const shown = finding.changes.map(change => format(change));
            assert.ok(shown.includes(format({ before, after })), `${format({ before, after })} in ${JSON.stringify(shown)}`);
        }
    }
}

module.exports = { replaceOnce, findingsOf, expectFinding, format };
