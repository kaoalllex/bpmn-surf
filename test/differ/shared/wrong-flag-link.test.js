'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope, fixture } = require('#scope');
const { replaceOnce } = require('../../support/review-findings');

const { WrongFlagLink, BpmnXmlComparator, BpmnXmlAnalyzer, ReviewFindings } = createScope();

const context = { extensionVersion: '1.4.0', dialects: ['c7', 'c7'] };
const finding = (ruleId, elementType = 'bpmn:serviceTask') => ({ ruleId, elementType, level: 'warning', reason: 'r', changes: [] });

const PRIVATE_VALUES = ['Acme_Payroll_Task_4711', 'Jane Doe salary run', 'acme-payroll-secret-topic',
    '${janeDoeSalary > 99999}', 'janeDoeSalary', 'ACME_SECRET_MESSAGE', 'ACME_SECRET_ERROR'];

function drop(xml, id) {
    const pattern = new RegExp(`\\s*<bpmn:(\\w+) id="${id}"(?:[^>]*/>|[^>]*>[\\s\\S]*?</bpmn:\\1>)`);
    assert.ok(pattern.test(xml), `element ${id} exists`);
    return xml.replace(pattern, '');
}

// camunda-base.bpmn carrying the private values; the head changes one of them in each rule family.
const base = fixture('camunda-base.bpmn')
    .replaceAll('ExternalTask_1', 'Acme_Payroll_Task_4711')
    .replace('name="External task"', 'name="Jane Doe salary run"')
    .replace('camunda:topic="externalTopic"', 'camunda:topic="acme-payroll-secret-topic"')
    .replace('${approved == true}', '${janeDoeSalary > 99999}')
    .replace('name="STATUS_CHANGED"', 'name="ACME_SECRET_MESSAGE"')
    .replace('name="PAYMENT_FAILED" errorCode="PAYMENT_FAILED"', 'name="ACME_SECRET_ERROR" errorCode="ACME_SECRET_ERROR"');
let head = replaceOnce(base, 'name="Jane Doe salary run"', 'name="Jane Doe salary run v2"');
head = replaceOnce(head, '${janeDoeSalary > 99999}', '${janeDoeSalary > 100000}');
head = replaceOnce(head, 'acme-payroll-secret-topic', 'acme-payroll-secret-topic-v2');
head = replaceOnce(head, 'name="ACME_SECRET_MESSAGE"', 'name="ACME_SECRET_MESSAGE_V2"');
head = replaceOnce(head, 'errorCode="ACME_SECRET_ERROR"', 'errorCode="ACME_SECRET_ERROR_V2"');
head = replaceOnce(head, 'id="ServiceTask_1" name="Service task one" camunda:asyncBefore="true"', 'id="ServiceTask_1" name="Service task one"');
head = drop(head, 'TimerEvent_1');

// Every finding of every claimed element, hidden ones included.
function allFindings(baseXml, headXml) {
    const result = new BpmnXmlAnalyzer(new BpmnXmlComparator()).run({ baseXml, headXml });
    const review = new ReviewFindings();
    review.add('xml', result.claims, result);
    review.setShowHidden(true);
    return [...new Set(result.claims.map(claim => claim.change.elementId))].flatMap(id => review.findingsFor(id));
}

describe('WrongFlagLink', () => {
    it('builds an issue URL with only the four fields', () => {
        const body = 'Rule: routing.condition\nElement type: bpmn:sequenceFlow\nCamunda: c7\nExtension: 1.4.0\n\n'
            + '<!-- What did you expect instead? Nothing else from your diagram is included. -->';
        assert.equal(WrongFlagLink.urlFor(finding('routing.condition', 'bpmn:sequenceFlow'), context),
            'https://github.com/kaoalllex/bpmn-surf/issues/new?title=Wrong%20flag%3A%20routing.condition&body='
            + encodeURIComponent(body));
    });

    it('leaks nothing from the diagram', () => {
        const families = new Set();
        for (const [from, to] of [[base, head], [head, base]]) {
            for (const each of allFindings(from, to)) {
                const url = WrongFlagLink.urlFor(each, context);
                if (!url) {
                    continue;
                }
                families.add(each.ruleId.split('.')[0]);
                const decoded = decodeURIComponent(url);
                for (const value of PRIVATE_VALUES) {
                    assert.ok(!decoded.includes(value), `${each.ruleId} leaks ${value}`);
                }
                const params = new URL(url).searchParams;
                assert.deepEqual([...params.keys()], ['title', 'body']);
                const fieldLines = params.get('body').split('\n').slice(0, 4);
                for (const line of fieldLines) {
                    assert.match(line, /^(Rule|Element type|Camunda|Extension): [A-Za-z0-9.:\- →]+$/);
                }
            }
        }
        assert.deepEqual([...families].sort(), ['events', 'execution', 'integrations', 'labels', 'migration', 'routing']);
    });

    it('is not offered for user-defined rules or the fallback', () => {
        assert.equal(WrongFlagLink.isOffered(finding('acme.private-rule')), false);
        assert.equal(WrongFlagLink.urlFor(finding('acme.private-rule'), context), null);
        assert.equal(WrongFlagLink.createElement(finding('acme.private-rule'), context), null);
        assert.equal(WrongFlagLink.urlFor(finding('other.change'), context), null);
        assert.equal(WrongFlagLink.createElement(finding('other.change'), context), null);
    });

    it('sends unknown for a non-standard element type and a malformed version', () => {
        const odd = finding('labels.name', 'acme:secretTask');
        for (const extensionVersion of ['1.2.3-acme', undefined]) {
            const fields = WrongFlagLink.fields(odd, { extensionVersion, dialects: ['c7', 'c7'] });
            assert.equal(fields.elementType, 'unknown');
            assert.equal(fields.extension, 'unknown');
            const decoded = decodeURIComponent(WrongFlagLink.urlFor(odd, { extensionVersion, dialects: ['c7', 'c7'] }));
            assert.ok(decoded.includes('Element type: unknown\nCamunda: c7\nExtension: unknown'), decoded);
            assert.ok(!decoded.includes('acme'), decoded);
        }
        assert.equal(WrongFlagLink.fields(finding('dmn.entry', 'rule'), context).elementType, 'dmn:rule');
        assert.equal(WrongFlagLink.fields(finding('labels.name'), {}).camunda, 'unknown');
    });

    it('names a migration', () => {
        assert.equal(WrongFlagLink.fields(finding('labels.name'), { dialects: ['c7', 'c8'] }).camunda, 'c7 → c8');
    });

    it('renders a link that sends no referrer', () => {
        const link = WrongFlagLink.createElement(finding('labels.name'), context);
        assert.equal(link.tagName, 'A');
        assert.equal(link.className, 'wrong-flag-link');
        assert.equal(link.textContent, 'Wrong flag?');
        assert.equal(link.getAttribute('href'), WrongFlagLink.urlFor(finding('labels.name'), context));
        assert.equal(link.target, '_blank');
        assert.equal(link.rel, 'noopener noreferrer');
        assert.equal(link.title, 'Report this flag on GitHub. Only the rule id, the element type, the Camunda dialect and the extension version are sent.');
    });
});
