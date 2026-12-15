'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope } = require('#scope');

const { ReviewNavigator, WrongFlagLink } = createScope();

const finding = (elementId, level, reason) => ({ elementId, level, reason });

function build(findings) {
    const revealed = [];
    const navigator = new ReviewNavigator(async (each) => { revealed.push(each.elementId); });
    const element = navigator.createElement();
    navigator.setFlagged(findings);
    return { navigator, element, revealed };
}

describe('ReviewNavigator', () => {
    it('steps through flagged findings and wraps', async () => {
        const { navigator, revealed } = build([finding('A', 'critical', 'r1'), finding('B', 'warning', 'r2')]);
        await navigator.next();
        await navigator.next();
        await navigator.next();
        assert.deepEqual(revealed, ['A', 'B', 'A']);
    });

    it('announces the current finding', async () => {
        const { navigator, element } = build([finding('A', 'critical', 'May return different results'), finding('B', 'warning', 'r2')]);
        await navigator.next();
        const status = element.querySelector('[aria-live="polite"]');
        assert.equal(status.textContent, '1/2 · Critical · May return different results');
        assert.equal(element.querySelector('button').textContent, '⚠ 2');
    });

    it('ignores a click while a finding is still being revealed', async () => {
        const pending = [];
        const revealed = [];
        const navigator = new ReviewNavigator((each) => {
            revealed.push(each.elementId);
            return new Promise(resolve => pending.push(resolve));
        });
        navigator.createElement();
        navigator.setFlagged([finding('A', 'critical', 'r1'), finding('B', 'warning', 'r2')]);
        const clicks = [navigator.next(), navigator.next()];
        pending.forEach(resolve => resolve());
        await Promise.all(clicks);
        assert.deepEqual(revealed, ['A']);
    });

    it('hides itself with nothing flagged', () => {
        const { navigator, element } = build([]);
        assert.equal(element.hidden, true);
        navigator.setFlagged([finding('A', 'critical', 'r')]);
        assert.equal(element.hidden, false);
    });

    it('offers Wrong flag? for the current finding', async () => {
        const context = { extensionVersion: '1.4.0', dialects: ['c7', 'c7'] };
        const flagged = (ruleId) => ({ ...finding('A', 'critical', 'r'), ruleId, elementType: 'bpmn:serviceTask', changes: [] });
        const navigator = new ReviewNavigator(async () => {}, (each) => WrongFlagLink.createElement(each, context));
        const element = navigator.createElement();
        navigator.setFlagged([flagged('integrations.implementation'), flagged('other.change')]);
        await navigator.next();
        assert.equal(element.querySelectorAll('a.wrong-flag-link').length, 1);
        await navigator.next();
        assert.equal(element.querySelectorAll('a.wrong-flag-link').length, 0);
    });

    it('keeps its place when the list is set again', async () => {
        const findings = [finding('A', 'critical', 'r1'), finding('B', 'warning', 'r2')];
        const { navigator, revealed } = build(findings);
        await navigator.next();
        navigator.setFlagged(findings);
        await navigator.next();
        assert.deepEqual(revealed, ['A', 'B']);
    });

    it('follows the current finding when a late result moves it', async () => {
        const flagged = (elementId, ruleId) => ({ ...finding(elementId, 'warning', ruleId), ruleId });
        const { navigator, element, revealed } = build([flagged('A', 'r.a'), flagged('B', 'r.b')]);
        await navigator.next();
        await navigator.next();
        const status = element.querySelector('[aria-live="polite"]');
        assert.equal(status.textContent, '2/2 · Warning · r.b');

        // a handler finding lands earlier in the list; fresh objects, as a rebuild makes them
        navigator.setFlagged([flagged('X', 'r.x'), flagged('A', 'r.a'), flagged('B', 'r.b')]);
        assert.equal(status.textContent, '3/3 · Warning · r.b');
        await navigator.next();
        assert.deepEqual(revealed, ['A', 'B', 'X']);

        // the current finding is gone: start over
        navigator.setFlagged([flagged('A', 'r.a'), flagged('B', 'r.b')]);
        assert.equal(status.textContent, '');
        await navigator.next();
        assert.deepEqual(revealed, ['A', 'B', 'X', 'A']);
    });
});
