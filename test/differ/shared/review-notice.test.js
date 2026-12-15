'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope } = require('#scope');

const { ReviewNotice } = createScope();

const summary = (overrides = {}) => ({
    total: 2, visible: 2, hidden: 0, minorCount: 0, minorOnly: false, layoutChanged: false, ...overrides
});
const done = new Map([['xml', 'done']]);
// Plain host values: the lines come from the scope's realm.
const plain = value => JSON.parse(JSON.stringify(value));
const texts = lines => plain(lines.map(line => line.text));

describe('ReviewNotice.linesFor', () => {
    it('says nothing before the review ran', () => {
        assert.deepEqual(plain(ReviewNotice.linesFor(summary({ total: 0 }), new Map(), 'process')), []);
    });

    it('says nothing for an ordinary diff', () => {
        assert.deepEqual(plain(ReviewNotice.linesFor(summary(), done, 'process')), []);
    });

    it('says no changes detected in the compared process or decision', () => {
        const empty = summary({ total: 0, visible: 0 });
        assert.deepEqual(texts(ReviewNotice.linesFor(empty, done, 'process')), ['No changes detected in the compared process']);
        assert.deepEqual(texts(ReviewNotice.linesFor(empty, done, 'decision')), ['No changes detected in the compared decision']);
    });

    it('says only the drawing differs', () => {
        const lines = ReviewNotice.linesFor(summary({ total: 0, visible: 0, layoutChanged: true }), done, 'process');
        assert.deepEqual(texts(lines), ['Only the drawing differs']);
    });

    it('says only minor changes with their count', () => {
        const lines = ReviewNotice.linesFor(summary({ total: 1, visible: 1, minorCount: 1, minorOnly: true }), done, 'process');
        assert.deepEqual(texts(lines), ['Only minor changes (1)']);
    });

    it('offers Show all for changes hidden by the settings', () => {
        const lines = ReviewNotice.linesFor(summary({ total: 3, visible: 1, hidden: 2 }), done, 'process');
        assert.deepEqual(plain(lines), [{ text: '2 changes hidden by your settings', action: 'Show all' }]);
        const one = ReviewNotice.linesFor(summary({ total: 1, visible: 0, hidden: 1 }), done, 'process');
        assert.deepEqual(texts(one), ['1 change hidden by your settings']);
    });

    it('says the review is unavailable instead of claiming no changes', () => {
        const lines = ReviewNotice.linesFor(summary({ total: 0, visible: 0 }), new Map([['xml', 'failed']]), 'process');
        assert.deepEqual(plain(lines), [{ text: 'Change review unavailable' }]);
    });

    it('names a failed background analyzer', () => {
        const lines = ReviewNotice.linesFor(summary(), new Map([['xml', 'done'], ['handlers', 'failed']]), 'process',
            { xml: 'Change review', handlers: 'Handler analysis' });
        assert.deepEqual(texts(lines), ['Handler analysis unavailable']);
    });

    it('draws no clean conclusion over a failed or incomplete background analyzer', () => {
        const titles = { xml: 'Change review', handlers: 'Handler analysis' };
        for (const pending of [summary({ total: 0, visible: 0 }), summary({ total: 1, visible: 1, minorCount: 1, minorOnly: true })]) {
            assert.deepEqual(texts(ReviewNotice.linesFor(pending, new Map([['xml', 'done'], ['handlers', 'incomplete']]), 'process', titles)),
                ['Handler analysis incomplete: some changed files could not be read']);
            assert.deepEqual(texts(ReviewNotice.linesFor(pending, new Map([['xml', 'done'], ['handlers', 'failed']]), 'process', titles)),
                ['Handler analysis unavailable']);
        }
    });

    it('draws no conclusion while a background analyzer runs', () => {
        const running = new Map([['xml', 'done'], ['handlers', 'running']]);
        const titles = { xml: 'Change review', handlers: 'Handler analysis' };
        for (const pending of [summary({ total: 0, visible: 0 }), summary({ total: 0, visible: 0, layoutChanged: true }),
            summary({ total: 1, visible: 1, minorCount: 1, minorOnly: true })]) {
            assert.deepEqual(texts(ReviewNotice.linesFor(pending, running, 'process', titles)), ['Handler analysis in progress…']);
        }
        const hidden = ReviewNotice.linesFor(summary({ total: 1, visible: 1, minorCount: 1, minorOnly: true, hidden: 1 }),
            running, 'process', titles);
        assert.deepEqual(texts(hidden), ['Handler analysis in progress…', '1 change hidden by your settings']);
        // nothing would be concluded: nothing to defer
        assert.deepEqual(texts(ReviewNotice.linesFor(summary(), running, 'process', titles)), []);
    });
});

describe('ReviewNotice', () => {
    function build() {
        const scope = createScope();
        const container = scope.document.createElement('div');
        scope.document.body.appendChild(container);
        let showAll = 0;
        const notice = new scope.ReviewNotice(container, () => showAll++);
        return { container, notice, showAll: () => showAll };
    }

    it('shows each line as text and runs the action of its button', () => {
        const { container, notice, showAll } = build();
        notice.show([{ text: '<b>1</b> change hidden by your settings', action: 'Show all' }, { text: 'Only minor changes (1)' }]);
        const element = container.querySelector('.review-notice');
        assert.equal(element.hidden, false);
        assert.equal(element.querySelectorAll('.review-notice-line').length, 2);
        assert.equal(element.querySelector('b'), null);
        element.querySelector('button').click();
        assert.equal(showAll(), 1);
    });

    it('hides itself with no lines, and on hide', () => {
        const { container, notice } = build();
        notice.hide();
        assert.equal(container.querySelector('.review-notice'), null);
        notice.show([{ text: 'Only the drawing differs' }]);
        notice.show([]);
        assert.equal(container.querySelector('.review-notice').hidden, true);
        notice.show([{ text: 'Only the drawing differs' }]);
        notice.hide();
        assert.equal(container.querySelector('.review-notice').hidden, true);
    });
});
