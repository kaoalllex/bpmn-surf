'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope } = require('#scope');

const { DIFF_COLOR_SCHEMES, DEFAULT_DIFF_COLOR_SCHEME, applyDiffColorScheme } = createScope();

const recorder = () => {
    const calls = [];
    return { calls, setProperty: (name, value) => calls.push([name, value]) };
};

describe('DIFF_COLOR_SCHEMES', () => {
    it('Default is the colours the extension has always drawn', () => {
        assert.equal(DEFAULT_DIFF_COLOR_SCHEME, 'default');
        assert.deepEqual(JSON.parse(JSON.stringify(DIFF_COLOR_SCHEMES.default)), {
            label: 'Default',
            categories: {
                added: { fill: '#88ff88', stroke: '#00aa00', text: '#22242a', badgeBorder: '#44cc44', badgeHover: '#66dd66' },
                changed: { fill: '#8888ff', stroke: '#0000aa', text: '#22242a', badgeBorder: '#4444cc', badgeHover: '#6666ee' },
                removed: { fill: '#ff8888', stroke: '#aa0000', text: '#22242a', badgeBorder: '#cc4444', badgeHover: '#ee6666' }
            },
            outline: { stroke: '#66ffff', glow: '#33ffff' }
        });
    });

    it('is deep-frozen', () => {
        const scheme = DIFF_COLOR_SCHEMES.default;
        for (const value of [DIFF_COLOR_SCHEMES, scheme, scheme.categories, scheme.categories.added, scheme.outline]) {
            assert.ok(Object.isFrozen(value));
        }
    });
});

describe('applyDiffColorScheme', () => {
    it('sets exactly the 17 Default variables', () => {
        const style = recorder();
        assert.equal(applyDiffColorScheme(style, DIFF_COLOR_SCHEMES.default), undefined);
        assert.equal(style.calls.length, 17);
        const set = new Map(style.calls);
        assert.equal(set.size, 17);
        assert.equal(set.get('--diff-added-fill'), '#88ff88');
        assert.equal(set.get('--diff-changed-badge-border'), '#4444cc');
        assert.equal(set.get('--diff-removed-badge-hover'), '#ee6666');
        assert.equal(set.get('--diff-outline-glow'), '#33ffff');
        assert.equal(set.get('--diff-outline-stroke'), '#66ffff');
    });

    it('sets the variables of a category added to a scheme', () => {
        const style = recorder();
        const scheme = { categories: { minor: { fill: '#eeeeee' } }, outline: {} };
        applyDiffColorScheme(style, scheme);
        assert.deepEqual(style.calls, [['--diff-minor-fill', '#eeeeee']]);
    });
});
