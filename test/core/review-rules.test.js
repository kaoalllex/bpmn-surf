'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope } = require('#scope');

const {
    REVIEW_LEVELS, reviewLevelRank, REVIEW_RULE_GROUPS, REVIEW_RULES, OTHER_CHANGE_RULE_ID,
    REVIEW_ANALYZER_TITLES, REVIEW_SWITCH_ID, normalizeReviewProfile, isReviewOn, matchesReviewRule, matchingReviewRuleIds
} = createScope();

const plain = value => JSON.parse(JSON.stringify(value));

const change = (overrides = {}) => ({
    elementId: 'Task_1', elementType: 'bpmn:serviceTask', ownerType: 'bpmn:serviceTask',
    field: 'name', op: 'changed', before: 'a', after: 'b', dialects: ['c7', 'c8'], context: undefined,
    ...overrides
});

describe('review levels', () => {
    it('ranks the levels in ascending order', () => {
        assert.deepEqual(plain(REVIEW_LEVELS), ['hidden', 'minor', 'normal', 'warning', 'critical']);
        assert.ok(Object.isFrozen(REVIEW_LEVELS));
        assert.ok(reviewLevelRank('critical') > reviewLevelRank('warning'));
        assert.ok(reviewLevelRank('minor') > reviewLevelRank('hidden'));
    });
});

describe('normalizeReviewProfile', () => {
    it('drops what it cannot read', () => {
        for (const raw of [undefined, null, [], 'x', 5]) {
            assert.deepEqual(plain(normalizeReviewProfile(raw)), {});
        }
        const kept = { 'labels.name': { level: 'hidden' }, labels: { enabled: false } };
        assert.deepEqual(plain(normalizeReviewProfile(kept)), kept);

        const hostile = JSON.parse(`{
            "a.b": { "level": "loud" }, "c.d": { "enabled": "yes" }, "e.f": {}, "g.h": [],
            "__proto__": { "level": "minor" }, "Labels": { "level": "minor" }, "a..b": { "level": "minor" },
            "${'x'.repeat(80)}": { "level": "minor" }, "x": { "level": "minor", "enabled": 1 }
        }`);
        assert.deepEqual(plain(normalizeReviewProfile(hostile)), { x: { level: 'minor' } });
        assert.equal(Object.hasOwn(normalizeReviewProfile(hostile), '__proto__'), false);
    });

    it('keeps at most 500 entries', () => {
        const raw = {};
        for (let i = 0; i < 10000; i++) raw[`g${i}`] = { level: 'minor' };
        assert.equal(Object.keys(normalizeReviewProfile(raw)).length, 500);
    });

    it('does not throw on a throwing getter', () => {
        const raw = { get x() { throw new Error('boom'); } };
        assert.deepEqual(plain(normalizeReviewProfile(raw)), {});
    });
});

describe('isReviewOn', () => {
    it('is on unless the switch entry turns it off', () => {
        const off = normalizeReviewProfile({ all: { enabled: false }, 'labels.name': { level: 'hidden' } });
        assert.equal(isReviewOn(off), false);
        assert.deepEqual(plain(off['labels.name']), { level: 'hidden' });
        for (const raw of [undefined, {}, { all: { enabled: true } }, { all: { level: 'hidden' } }, { all: { enabled: 'no' } }]) {
            assert.equal(isReviewOn(normalizeReviewProfile(raw)), true);
        }
    });

    it('keeps its id out of the catalogue', () => {
        assert.equal([...REVIEW_RULE_GROUPS, ...REVIEW_RULES].some(({ id }) => id === REVIEW_SWITCH_ID), false);
    });
});

describe('matchesReviewRule', () => {
    it('elementType, incl. typeChanged against before', () => {
        assert.equal(matchesReviewRule({ elementType: ['bpmn:serviceTask'] }, change()), true);
        assert.equal(matchesReviewRule({ elementType: ['bpmn:userTask'] }, change()), false);
        const retyped = change({ elementType: 'bpmn:inclusiveGateway', op: 'typeChanged', before: 'bpmn:exclusiveGateway' });
        assert.equal(matchesReviewRule({ elementType: ['bpmn:exclusiveGateway'] }, retyped), true);
        assert.equal(matchesReviewRule({ elementType: ['bpmn:exclusiveGateway'] },
            { ...retyped, op: 'changed' }), false);
    });

    it('ownerType', () => {
        assert.equal(matchesReviewRule({ ownerType: ['bpmn:serviceTask'] }, change()), true);
        assert.equal(matchesReviewRule({ ownerType: ['zeebe:taskDefinition'] }, change()), false);
    });

    it('field, with null for a whole node', () => {
        assert.equal(matchesReviewRule({ field: ['name'] }, change()), true);
        assert.equal(matchesReviewRule({ field: ['name'] }, change({ field: null })), false);
        assert.equal(matchesReviewRule({ field: [null] }, change({ field: null })), true);
    });

    it('op', () => {
        assert.equal(matchesReviewRule({ op: ['added'] }, change()), false);
        assert.equal(matchesReviewRule({ op: ['changed', 'added'] }, change()), true);
    });

    it('dialect', () => {
        assert.equal(matchesReviewRule({ dialect: 'c8' }, change({ dialects: ['c8'] })), true);
        assert.equal(matchesReviewRule({ dialect: 'c7' }, change({ dialects: ['c8'] })), false);
    });

    it('group', () => {
        assert.equal(matchesReviewRule({ group: ['Inputs', 'Outputs'] }, change({ group: 'Inputs' })), true);
        assert.equal(matchesReviewRule({ group: ['Inputs'] }, change({ group: 'Outputs' })), false);
        assert.equal(matchesReviewRule({ group: ['Inputs'] }, change({ group: null })), false);
        assert.equal(matchesReviewRule({ group: ['Inputs'] }, change()), false);
    });

    it('literal rejects expressions on either side', () => {
        assert.equal(matchesReviewRule({ literal: true }, change()), true);
        for (const value of ['${a}', '#{a}', '=a']) {
            assert.equal(matchesReviewRule({ literal: true }, change({ after: value })), false);
            assert.equal(matchesReviewRule({ literal: true }, change({ before: value })), false);
        }
        assert.equal(matchesReviewRule({ literal: true }, change({ before: null, after: null })), true);
    });

    it('context, scalar and array', () => {
        const rule = { context: { conditionEvaluated: [true] } };
        assert.equal(matchesReviewRule(rule, change({ context: { conditionEvaluated: true } })), true);
        assert.equal(matchesReviewRule(rule, change({ context: { conditionEvaluated: false } })), false);
        assert.equal(matchesReviewRule(rule, change()), false);
        const policy = { context: { hitPolicy: ['FIRST', 'RULE ORDER'] } };
        assert.equal(matchesReviewRule(policy, change({ context: { hitPolicy: ['UNIQUE', 'FIRST'] } })), true);
        assert.equal(matchesReviewRule(policy, change({ context: { hitPolicy: ['UNIQUE', 'ANY'] } })), false);
    });

    it('unless', () => {
        const rule = { ownerType: ['bpmn:documentation'], unless: { elementType: ['bpmn:userTask'], dialect: 'c7' } };
        const doc = change({ ownerType: 'bpmn:documentation', elementType: 'bpmn:serviceTask' });
        assert.equal(matchesReviewRule(rule, doc), true);
        assert.equal(matchesReviewRule(rule, { ...doc, elementType: 'bpmn:userTask', dialects: ['c7'] }), false);
        assert.equal(matchesReviewRule(rule, { ...doc, elementType: 'bpmn:userTask', dialects: ['c8'] }), true);
    });

    it('an array match is any', () => {
        const rule = [{ field: ['x'] }, { field: ['name'] }];
        assert.equal(matchesReviewRule(rule, change()), true);
        assert.equal(matchesReviewRule(rule, change({ field: 'y' })), false);
    });
});

describe('matchingReviewRuleIds', () => {
    const rules = [
        { id: 'a.one', analyzer: 'xml', match: { field: ['name'] } },
        { id: 'b.two', analyzer: 'other', match: { field: ['name'] } },
        { id: 'c.three', analyzer: 'xml', match: { field: ['name'] } },
        { id: OTHER_CHANGE_RULE_ID, analyzer: 'xml' }
    ];
    it('returns catalogue-order ids of the analyzer, never the fallback', () => {
        assert.deepEqual(plain(matchingReviewRuleIds(change(), 'xml', rules)), ['a.one', 'c.three']);
    });
});

describe('REVIEW_RULES catalogue', () => {
    const groupIds = new Set(REVIEW_RULE_GROUPS.map(g => g.id));
    const flat = match => (Array.isArray(match) ? match.flatMap(flat) : match ? [match] : []);

    it('has unique ids, known groups, valid levels and reasons without "safe"', () => {
        const ids = REVIEW_RULES.map(r => r.id);
        assert.equal(new Set(ids).size, ids.length);
        assert.ok(ids.includes(OTHER_CHANGE_RULE_ID));
        for (const rule of REVIEW_RULES) {
            assert.ok(groupIds.has(rule.group), `${rule.id}: unknown group`);
            assert.ok(REVIEW_LEVELS.includes(rule.defaultLevel), `${rule.id}: bad level`);
            assert.ok(rule.reason && !/safe/i.test(rule.reason), `${rule.id}: bad reason`);
        }
    });

    it('lists the handler rule under Handler code', () => {
        assert.deepEqual(plain(REVIEW_RULE_GROUPS.map(g => g.id)),
            ['labels', 'routing', 'integrations', 'events', 'execution', 'migration', 'dmn', 'handlers', 'other']);
        assert.equal(REVIEW_RULE_GROUPS.find(g => g.id === 'handlers').title, 'Handler code');
        const rule = REVIEW_RULES.find(r => r.id === 'handlers.changed');
        assert.deepEqual({ group: rule.group, defaultLevel: rule.defaultLevel, analyzer: rule.analyzer, reason: rule.reason },
            { group: 'handlers', defaultLevel: 'warning', analyzer: 'handlers',
                reason: 'Handler code changed in the compared changes' });
        assert.equal(REVIEW_ANALYZER_TITLES.handlers, 'Handler analysis');
    });

    it('every matcher that names a field also names its owner', () => {
        for (const rule of REVIEW_RULES) {
            for (const m of flat(rule.match)) {
                if (m.field) assert.ok(m.ownerType || m.elementType, `${rule.id}: field without owner`);
            }
        }
    });
});
