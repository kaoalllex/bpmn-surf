'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope } = require('#scope');

const { ReviewFindings } = createScope();

const RULES = [
    { id: 'labels.name', group: 'labels', analyzer: 'xml', title: 'n', defaultLevel: 'minor', reason: 'Label' },
    { id: 'labels.doc', group: 'labels', analyzer: 'xml', title: 'd', defaultLevel: 'minor', reason: 'Doc' },
    { id: 'routing.cond', group: 'routing', analyzer: 'xml', title: 'c', defaultLevel: 'critical', reason: 'Route' },
    { id: 'events.msg', group: 'events', analyzer: 'xml', title: 'm', defaultLevel: 'warning', reason: 'Msg' },
    { id: 'quiet.rule', group: 'quiet', analyzer: 'xml', title: 'q', defaultLevel: 'hidden', reason: 'Quiet' },
    { id: 'other.change', group: 'other', analyzer: 'xml', title: 'o', defaultLevel: 'normal', reason: 'Other change' }
];

let seq = 0;
const claim = (elementId, ruleIds, { order = ++seq, side = 'both', group = null, before = 'a', after = 'b' } = {}) => ({
    change: { elementId, elementType: 'bpmn:task', ownerType: 'bpmn:task', field: 'name', group, op: 'changed',
        before, after, side, dialects: ['c7'] },
    ruleIds, order
});
const build = (claims, profile = {}, options) => {
    const f = new ReviewFindings(profile, RULES);
    f.add('xml', claims, options);
    return f;
};
const plain = v => JSON.parse(JSON.stringify(v));

describe('ReviewFindings level resolution', () => {
    it('picks the highest level among matching enabled rules', () => {
        const f = build([claim('A', ['labels.name', 'routing.cond'])]);
        assert.equal(f.findingsFor('A')[0].ruleId, 'routing.cond');
        assert.equal(f.levelOf('A'), 'critical');
        const tie = build([claim('A', ['labels.name', 'labels.doc'])]);
        assert.equal(tie.findingsFor('A')[0].ruleId, 'labels.name');
    });

    it('falls back to other.change at normal', () => {
        assert.equal(build([claim('A', [])]).findingsFor('A')[0].ruleId, 'other.change');
        const off = build([claim('A', ['routing.cond'])], { routing: { enabled: false } });
        assert.equal(off.findingsFor('A')[0].ruleId, 'other.change');
        assert.equal(off.levelOf('A'), 'normal');
    });

    it('applies group then rule overrides', () => {
        const regroup = build([claim('A', ['labels.name'])], { labels: { level: 'warning' } });
        assert.equal(regroup.levelOf('A'), 'warning');
        const own = build([claim('A', ['labels.name'])], { labels: { level: 'warning' }, 'labels.name': { level: 'hidden' } });
        assert.equal(own.findingsFor('A').length, 0);
        const off = build([claim('A', ['labels.name'])], { labels: { enabled: false } });
        assert.equal(off.findingsFor('A')[0].ruleId, 'other.change');
        const fallback = build([claim('A', [])], { 'other.change': { enabled: false, level: 'minor' } });
        assert.equal(fallback.findingsFor('A')[0].ruleId, 'other.change');
        assert.equal(fallback.levelOf('A'), 'minor');
    });

    it('groups claims into one finding per element and rule', () => {
        const f = build([claim('A', ['labels.name'], { order: 5 }), claim('A', ['labels.name'], { order: 2 }),
            claim('A', ['routing.cond'], { order: 9 })]);
        const findings = f.findingsFor('A');
        assert.equal(findings.length, 2);
        const label = findings.find(x => x.ruleId === 'labels.name');
        assert.equal(label.changes.length, 2);
        assert.equal(label.order, 2);
        assert.equal(label.reason, 'Label');
        assert.equal(label.analyzer, 'xml');
        assert.equal(findings[0].level, 'critical');
    });
});

describe('ReviewFindings element questions', () => {
    it('levelOf: hidden vs added/removed vs unknown', () => {
        const f = build([claim('A', ['quiet.rule']), claim('B', ['quiet.rule'], { side: 'head' }),
            claim('C', ['quiet.rule', 'labels.name'])]);
        assert.equal(f.levelOf('A'), null);
        assert.equal(f.levelOf('B'), 'normal');
        assert.equal(f.levelOf('C'), 'minor');
        assert.equal(f.levelOf('nobody'), 'normal');
    });

    it('shownSubProcessIds keeps the subprocesses that contain a shown change', () => {
        const f = build([claim('hid', ['quiet.rule']), claim('min', ['labels.name'])]);
        const subs = new Map([['S1', new Set(['hid'])], ['S2', new Set(['hid', 'min'])]]);
        assert.deepEqual(plain(f.shownSubProcessIds(subs, false)), ['S2']);
        assert.deepEqual(plain(f.shownSubProcessIds(subs, true)), []);
    });

    it('isShown and partitionChanged', () => {
        const f = build([claim('hid', ['quiet.rule']), claim('min', ['labels.name']), claim('crit', ['routing.cond']),
            claim('gone', ['labels.name'], { side: 'base' })]);
        const ids = ['hid', 'min', 'crit', 'gone'];
        assert.deepEqual(plain(f.partitionChanged(ids, false)), { changed: ['crit', 'gone'], minor: ['min'] });
        assert.deepEqual(plain(f.partitionChanged(ids, true)), { changed: ['crit', 'gone'], minor: [] });
        assert.equal(f.isShown('hid', false), false);
        assert.equal(f.isShown('min', true), false);
        assert.equal(f.isShown('min', false), true);
        assert.equal(f.isShown('gone', true), true);
    });

    it('paints a mixed group at its highest level', () => {
        const f = build([claim('A', ['labels.name'], { group: 'General' }), claim('A', ['other.change'], { group: 'General' }),
            claim('A', ['quiet.rule'], { group: 'Hidden group' }), claim('A', ['labels.name'], { group: 'Doc' })]);
        const groups = f.groupLevels().get('A');
        assert.equal(groups.get('General'), 'normal');
        assert.equal(groups.get('Doc'), 'minor');
        assert.equal(groups.get('Hidden group'), 'hidden');
    });

    it('keys a change without a panel group by null', () => {
        const f = build([claim('A', ['labels.name'])]);
        assert.equal(f.groupLevels().get('A').get(null), 'minor');
    });

    it('findingsOnSide keeps what exists on that side', () => {
        const f = build([claim('A', ['routing.cond']), claim('B', ['routing.cond'], { side: 'head' }),
            claim('C', ['routing.cond'], { side: 'base' })]);
        assert.deepEqual(plain([...f.findingsOnSide('base').keys()]), ['A', 'C']);
        assert.deepEqual(plain([...f.findingsOnSide('head').keys()]), ['A', 'B']);
    });
});

describe('ReviewFindings order', () => {
    it('orders flagged findings', () => {
        const f = build([claim('n1', ['other.change'], { order: 1 }), claim('w2', ['events.msg'], { order: 2 }),
            claim('c3', ['routing.cond'], { order: 3 }), claim('c1', ['routing.cond'], { order: 0 }),
            claim('m4', ['labels.name'], { order: 4 }), claim('m0', ['labels.name'], { order: 0.5 })]);
        assert.deepEqual(plain(f.flagged().map(x => x.elementId)), ['c1', 'c3', 'w2']);
        const all = f.findingsFor('n1').concat(f.findingsFor('w2'), f.findingsFor('c3'), f.findingsFor('c1'), f.findingsFor('m4'), f.findingsFor('m0'));
        const sorted = all.sort(ReviewFindings.compareReviewOrder).map(x => x.elementId);
        assert.deepEqual(plain(sorted), ['c1', 'c3', 'w2', 'm0', 'n1', 'm4']);
        assert.deepEqual(plain(sorted.slice(0, 3)), plain(f.flagged().map(x => x.elementId)));
    });

    it('keeps the merged document order', () => {
        const f = build([], {}, { order: new Map([['A', 0], ['B', 1]]) });
        assert.equal(f.orderOf('B'), 1);
        assert.equal(f.orderOf('Z'), undefined);
    });
});

describe('ReviewFindings paired ids', () => {
    it('answers for a paired element under its id on either side, counted once', () => {
        const f = new ReviewFindings({}, RULES);
        f.add('xml', [claim('Head_1', ['events.msg'], { group: 'Message' })],
            { order: new Map([['Head_1', 3]]), aliases: new Map([['Base_1', 'Head_1']]) });
        for (const id of ['Head_1', 'Base_1']) {
            assert.equal(f.levelOf(id), 'warning', id);
            assert.equal(f.findingsFor(id)[0].ruleId, 'events.msg', id);
            assert.equal(f.groupLevels().get(id).get('Message'), 'warning', id);
            assert.equal(f.orderOf(id), 3, id);
        }
        assert.deepEqual([...f.findingsOnSide('head').keys()], ['Head_1']);
        assert.deepEqual([...f.findingsOnSide('base').keys()], ['Base_1']);
        assert.equal(f.idOnSide('Head_1', 'base'), 'Base_1');
        assert.equal(f.idOnSide('Head_1', 'head'), 'Head_1');
        assert.equal(f.idOnSide('Other', 'base'), 'Other');
        assert.equal(f.summary().total, 1);
        assert.equal(f.flagged().length, 1);
    });
});

describe('ReviewFindings levelOf a key', () => {
    it('reads only the findings that touch the key, falling back to the element', () => {
        const keyed = (ruleId, key) => { const c = claim('Rule_1', [ruleId]); c.change.key = key; return c; };
        const f = build([keyed('labels.name', 'description'), keyed('quiet.rule', 'Entry_1')]);
        assert.equal(f.levelOf('Rule_1'), 'minor');
        assert.equal(f.levelOf('Rule_1', 'description'), 'minor');
        assert.equal(f.levelOf('Rule_1', 'Entry_1'), null);
        assert.equal(f.levelOf('Rule_1', 'Entry_2'), 'minor');
    });
});

describe('ReviewFindings displayed owners', () => {
    it('answers for an element drawn on no plane through its owner', () => {
        const f = build([claim('Sub', ['quiet.rule'])], {}, { owners: new Map([['Child', 'Sub']]) });
        assert.equal(f.isShown('Child', false), false);
        assert.deepEqual(plain(f.shownSubProcessIds(new Map([['Sub', new Set(['Child'])]]), false)), []);
        const shown = build([claim('Sub', ['labels.name'])], {}, { owners: new Map([['Child', 'Sub']]) });
        assert.deepEqual(plain(shown.shownSubProcessIds(new Map([['Sub', new Set(['Child'])]]), false)), ['Sub']);
    });

    it('puts a finding on the shape the base side draws it as, sharing it with that shape\'s own', () => {
        const f = build([claim('Child', ['routing.cond']), claim('Sub', ['labels.name'])], {}, { baseIds: new Map([['Child', 'Sub']]) });
        assert.equal(f.idOnSide('Child', 'base'), 'Sub');
        assert.equal(f.idOnSide('Child', 'head'), 'Child');
        assert.deepEqual(plain([...f.findingsOnSide('base')].map(([id, list]) => [id, list.map(x => x.ruleId)])),
            [['Sub', ['routing.cond', 'labels.name']]]);
        assert.deepEqual(plain([...f.findingsOnSide('head').keys()]), ['Child', 'Sub']);
    });
});

describe('ReviewFindings summary', () => {
    it('summarizes for the notice', () => {
        const f = build([claim('A', ['labels.name']), claim('A', ['other.change']), claim('B', ['labels.name']),
            claim('C', ['quiet.rule'])], {}, { layoutChanged: true });
        assert.deepEqual(plain(f.summary()),
            { total: 3, visible: 2, hidden: 1, minorCount: 1, minorOnly: false, layoutChanged: true });
        const minor = build([claim('B', ['labels.name'])]);
        assert.deepEqual(plain(minor.summary()),
            { total: 1, visible: 1, hidden: 0, minorCount: 1, minorOnly: true, layoutChanged: false });
        assert.equal(new ReviewFindings({}, RULES).summary().total, 0);
    });

    it('counts an element whose hidden finding sits next to a visible one', () => {
        const f = build([claim('A', ['labels.name']), claim('A', ['routing.cond'])], { 'routing.cond': { level: 'hidden' } });
        assert.deepEqual(plain(f.summary()),
            { total: 1, visible: 1, hidden: 1, minorCount: 1, minorOnly: true, layoutChanged: false });
        f.setShowHidden(true);
        assert.equal(f.summary().hidden, 0);
        // an added element shows whatever its findings: nothing of it is hidden
        const added = build([claim('B', ['routing.cond'], { side: 'head' })], { 'routing.cond': { level: 'hidden' } });
        assert.equal(added.summary().hidden, 0);
    });

    it('names the groups whose findings are all hidden', () => {
        const f = build([claim('A', ['labels.name'], { group: 'General' }), claim('A', ['routing.cond'], { group: 'Implementation' }),
            claim('A', ['labels.doc'], { group: 'Implementation' })], { 'routing.cond': { level: 'hidden' } });
        assert.deepEqual(plain(f.hiddenGroupsOf('A')), []);
        const g = build([claim('A', ['labels.name'], { group: 'General' }), claim('A', ['routing.cond'], { group: 'Implementation' })],
            { 'routing.cond': { level: 'hidden' } });
        assert.deepEqual(plain(g.hiddenGroupsOf('A')), ['Implementation']);
        assert.deepEqual(plain(g.hiddenGroupsOf('Z')), []);
        const header = build([claim('A', ['labels.name'], { group: 'General' }), claim('A', ['routing.cond'])],
            { 'routing.cond': { level: 'hidden' } });
        assert.deepEqual(plain(header.hiddenGroupsOf('A')), [null]);
    });

    it('Show all re-picks the winner', () => {
        const f = build([claim('A', ['routing.cond', 'labels.name'])], { 'routing.cond': { level: 'hidden' } });
        assert.equal(f.findingsFor('A')[0].ruleId, 'labels.name');
        f.setShowHidden(true);
        assert.equal(f.findingsFor('A')[0].ruleId, 'routing.cond');
    });

    it('setShowHidden lifts hidden findings to the rule default level', () => {
        const f = build([claim('A', ['quiet.rule']), claim('B', ['labels.name'])], { labels: { level: 'hidden' } });
        assert.equal(f.levelOf('A'), null);
        let calls = 0;
        f.onChange(() => calls++);
        f.setShowHidden(true);
        assert.equal(calls, 1);
        assert.equal(f.levelOf('A'), 'normal');
        assert.equal(f.levelOf('B'), 'minor');
        f.setShowHidden(false);
        assert.equal(f.levelOf('A'), null);
    });
});

describe('ReviewFindings analyzers', () => {
    it('track() merges a resolved analyzer and notifies', async () => {
        const f = new ReviewFindings({}, RULES);
        let calls = 0;
        f.onChange(() => calls++);
        const done = f.track('bg', Promise.resolve({ claims: [claim('A', ['routing.cond'])], layoutChanged: true, order: new Map([['A', 3]]) }));
        assert.equal(f.statuses().get('bg'), 'running');
        await done;
        assert.equal(f.statuses().get('bg'), 'done');
        assert.equal(f.levelOf('A'), 'critical');
        assert.equal(f.orderOf('A'), 3);
        assert.equal(f.summary().layoutChanged, true);
        assert.ok(calls >= 2);
    });

    it('track() keeps the findings of an incomplete analyzer and marks it incomplete', async () => {
        const f = new ReviewFindings({}, RULES);
        await f.track('bg', Promise.resolve({ claims: [claim('A', ['routing.cond'])], incomplete: true }));
        assert.equal(f.statuses().get('bg'), 'incomplete');
        assert.equal(f.levelOf('A'), 'critical');
    });

    it('track() marks a rejected analyzer failed and notifies', async () => {
        const f = new ReviewFindings({}, RULES);
        let calls = 0;
        f.onChange(() => calls++);
        await f.track('bg', Promise.reject(new Error('boom')));
        assert.equal(f.statuses().get('bg'), 'failed');
        assert.ok(calls >= 2);
    });

    it('keeps the state intact when a result is malformed', async () => {
        const f = build([claim('A', ['routing.cond'])]);
        const noChange = { claims: [{ ruleIds: [], order: 1 }], order: new Map() };
        const noOrder = { claims: [claim('B', ['routing.cond'])], order: null };
        await f.track('bg1', Promise.resolve(noChange));
        await f.track('bg2', Promise.resolve(noOrder));
        assert.equal(f.statuses().get('bg1'), 'failed');
        assert.equal(f.statuses().get('bg2'), 'failed');
        f.setShowHidden(true);
        assert.equal(f.levelOf('A'), 'critical');
        assert.deepEqual(plain(f.flagged().map(x => x.elementId)), ['A']);
        assert.equal(f.summary().total, 1);
    });

    it('never rejects when a listener throws', async () => {
        const f = new ReviewFindings({}, RULES);
        f.onChange(() => { throw new Error('listener'); });
        await f.track('bg', Promise.resolve({ claims: [], order: new Map() }));
        assert.equal(f.statuses().get('bg'), 'done');
    });

    it('rejects a rules table without the fallback', () => {
        assert.throws(() => new ReviewFindings({}, RULES.slice(0, -1)), /other\.change/);
    });

    it('setStatus records the status', () => {
        const f = new ReviewFindings({}, RULES);
        f.setStatus('xml', 'done');
        assert.equal(f.statuses().get('xml'), 'done');
    });
});

describe('ReviewFindings.formatValues', () => {
    it('truncates long values', () => {
        assert.equal(ReviewFindings.formatValues({ before: 'a'.repeat(100), after: null }), 'a'.repeat(60) + '… → none');
        assert.equal(ReviewFindings.formatValues({ before: 'x', after: 'y' }), 'x → y');
        assert.equal(ReviewFindings.formatValues({ before: null, after: null }), '');
    });
});

describe('ReviewFindings.describe', () => {
    it('joins the reason and the values', () => {
        assert.equal(ReviewFindings.describe({ reason: 'r', changes: [{ before: null, after: null }] }), 'r');
        assert.equal(ReviewFindings.describe({
            reason: 'r', changes: [{ before: 'a', after: 'b' }, { before: null, after: 'c' }]
        }), 'r (a → b; none → c)');
    });
});
