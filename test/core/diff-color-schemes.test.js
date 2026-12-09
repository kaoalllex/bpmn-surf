'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope } = require('#scope');

const fs = require('node:fs');
const path = require('node:path');

const { DIFF_COLOR_SCHEMES, DEFAULT_DIFF_COLOR_SCHEME, applyDiffColorScheme, normalizeDiffColorScheme } = createScope();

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
                removed: { fill: '#ff8888', stroke: '#aa0000', text: '#22242a', badgeBorder: '#cc4444', badgeHover: '#ee6666' },
                minor: { fill: '#b4b4d1', stroke: '#666688', text: '#22242a', badgeBorder: '#666688', badgeHover: '#dcdcf4' }
            },
            flags: {
                warning: { fill: '#ffcc00', stroke: '#8a6d00', text: '#22242a' },
                critical: { fill: '#ff7070', stroke: '#a01010', text: '#22242a' }
            },
            outline: { stroke: '#66ffff', glow: '#33ffff' }
        });
    });

    it('is deep-frozen', () => {
        const scheme = DIFF_COLOR_SCHEMES.default;
        for (const value of [DIFF_COLOR_SCHEMES, scheme, scheme.categories, scheme.categories.added, scheme.flags, scheme.flags.warning, scheme.outline]) {
            assert.ok(Object.isFrozen(value));
        }
    });
});

describe('applyDiffColorScheme', () => {
    it('sets exactly the 28 Default variables', () => {
        const style = recorder();
        assert.equal(applyDiffColorScheme(style, DIFF_COLOR_SCHEMES.default), undefined);
        assert.equal(style.calls.length, 28);
        const set = new Map(style.calls);
        assert.equal(set.size, 28);
        assert.equal(set.get('--diff-minor-fill'), '#b4b4d1');
        assert.equal(set.get('--diff-flag-critical-text'), '#22242a');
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

const WHITE = '#ffffff';
const UNCHANGED_STROKE = '#22242a';
const SIMULATIONS = {
    protanopia: [[0.11238, 0.88762, 0], [0.11238, 0.88762, 0], [0.00401, -0.00401, 1]],
    deuteranopia: [[0.29275, 0.70725, 0], [0.29275, 0.70725, 0], [-0.02234, 0.02234, 1]]
};

const rgbOf = (hex) => {
    const h = hex.length === 4 ? [...hex.slice(1)].map(c => c + c).join('') : hex.slice(1);
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
};
const toLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => {
    const [r, g, b] = rgbOf(hex).map(toLinear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};
const lab = (hex, sim) => {
    let lin = rgbOf(hex).map(toLinear);
    if (sim) {
        lin = SIMULATIONS[sim].map(row => Math.min(1, Math.max(0, row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2])));
    }
    const [r, g, b] = lin;
    const xyz = [
        (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047,
        0.2126729 * r + 0.7151522 * g + 0.072175 * b,
        (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883
    ];
    const f = t => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
    const [fx, fy, fz] = xyz.map(f);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};
const deltaE = (a, b, sim) => Math.hypot(...lab(a, sim).map((v, i) => v - lab(b, sim)[i]));

const CSS = fs.readFileSync(path.join(__dirname, '../../src/differ/styles.css'), 'utf8');
const CONDITION_TOKEN_COLOURS = [...CSS.matchAll(/\.cond-(\w+) \{ color: (#[0-9a-f]+); \}/g)].map(m => m[2]);

const ids = Object.keys(DIFF_COLOR_SCHEMES);
const alternatives = ids.filter(id => id !== DEFAULT_DIFF_COLOR_SCHEME);
const categoryNames = Object.keys(DIFF_COLOR_SCHEMES.default.categories);
const pairs = categoryNames.flatMap((a, i) => categoryNames.slice(i + 1).map(b => [a, b]));

describe('every scheme', () => {
    it('reads the condition token colours from the stylesheet', () => {
        assert.deepEqual(CONDITION_TOKEN_COLOURS, ['#508', '#700', '#042', '#036']);
    });

    for (const id of ids) {
        it(`${id}: has the shape of Default`, () => {
            const scheme = DIFF_COLOR_SCHEMES[id];
            const reference = DIFF_COLOR_SCHEMES.default;
            assert.equal(typeof scheme.label, 'string');
            assert.deepEqual(Object.keys(scheme.categories), Object.keys(reference.categories));
            for (const category of categoryNames) {
                assert.deepEqual(Object.keys(scheme.categories[category]), Object.keys(reference.categories[category]));
            }
            assert.deepEqual(Object.keys(scheme.flags), ['warning', 'critical']);
            for (const level of Object.keys(scheme.flags)) {
                assert.deepEqual(Object.keys(scheme.flags[level]), ['fill', 'stroke', 'text']);
            }
            assert.deepEqual(Object.keys(scheme.outline), ['stroke', 'glow']);
            const values = [...Object.values(scheme.outline), ...categoryNames.flatMap(c => Object.values(scheme.categories[c])),
                ...Object.values(scheme.flags).flatMap(f => Object.values(f))];
            for (const value of values) {
                assert.match(value, /^#[0-9a-f]{6}$/);
            }
        });
    }
});

// Nothing paints `text` yet (the libraries draw their own near-black); pinning it keeps a
// future dark fill with white text from passing the contrast check unnoticed.
describe('the text role', () => {
    for (const id of ids) {
        it(`${id}: is the libraries' near-black in every category`, () => {
            for (const category of categoryNames) {
                assert.equal(DIFF_COLOR_SCHEMES[id].categories[category].text, '#22242a');
            }
            for (const flag of Object.values(DIFF_COLOR_SCHEMES[id].flags)) {
                assert.equal(flag.text, '#22242a');
            }
        });
    }
});

describe('alternative schemes are readable', () => {
    for (const id of alternatives) {
        const scheme = DIFF_COLOR_SCHEMES[id];
        for (const category of categoryNames) {
            const c = scheme.categories[category];
            it(`${id}/${category}: text on the fill and on its hover is >= 4.5`, () => {
                assert.ok(contrast(c.text, c.fill) >= 4.5, `fill ${contrast(c.text, c.fill)}`);
                assert.ok(contrast(c.text, c.badgeHover) >= 4.5, `hover ${contrast(c.text, c.badgeHover)}`);
            });
            // bpmn-js draws a connection's label in its stroke, and the edit `-stroke` rules colour a pool's label, so the stroke is also text.
            it(`${id}/${category}: boundaries against white`, () => {
                assert.ok(contrast(c.stroke, WHITE) >= 4.5, `stroke ${contrast(c.stroke, WHITE)}`);
                assert.ok(contrast(c.badgeBorder, WHITE) >= 3, `badge border ${contrast(c.badgeBorder, WHITE)}`);
            });
        }
        it(`${id}: condition tokens on the added and removed fills are >= 4.5`, () => {
            for (const category of ['added', 'removed']) {
                for (const token of CONDITION_TOKEN_COLOURS) {
                    const ratio = contrast(token, scheme.categories[category].fill);
                    assert.ok(ratio >= 4.5, `${token} on ${category}: ${ratio}`);
                }
            }
        });
        it(`${id}: the outline stands out from white`, () => {
            assert.ok(contrast(scheme.outline.stroke, WHITE) >= 3);
        });
        it(`${id}: the categories tell apart from each other and from unchanged`, () => {
            for (const [a, b] of pairs) {
                assert.ok(deltaE(scheme.categories[a].fill, scheme.categories[b].fill) >= 30, `${a}/${b} fill`);
                assert.ok(deltaE(scheme.categories[a].stroke, scheme.categories[b].stroke) >= 30, `${a}/${b} stroke`);
            }
            for (const category of categoryNames) {
                const c = scheme.categories[category];
                assert.ok(deltaE(c.fill, WHITE) >= 20, `${category} fill vs white`);
                assert.ok(deltaE(c.stroke, UNCHANGED_STROKE) >= 30, `${category} stroke vs unchanged`);
            }
        });
    }
});

describe('colour-blindness', () => {
    // A 1-2px line has no area to carry a difference, so strokes need a wider margin than fills.
    const FILL_MIN = 30;
    const STROKE_MIN = 50;
    const MINOR_STROKE_MIN = 45;
    // How far the tightest pair is above its threshold; the pair is matched in either order.
    const margin = (scheme, sim, roles, threshold) => Math.min(...pairs.flatMap(([a, b]) => roles.map(
        role => deltaE(scheme.categories[a][role], scheme.categories[b][role], sim) - threshold(new Set([a, b])))));
    const fillThreshold = () => FILL_MIN;
    const strokeThreshold = (pair) => {
        // Minor is a level of "changed".
        if (pair.has('minor') && pair.has('changed')) return FILL_MIN;
        // Against added and removed, a minor stroke that also keeps 4.5:1 on white and
        // stays 30 apart from unchanged tops out near 47 under protanopia.
        if (pair.has('minor') && (pair.has('added') || pair.has('removed'))) return MINOR_STROKE_MIN;
        return STROKE_MIN;
    };

    // Only Blue / Orange promises to work without red vs green (R2); High contrast keeps today's hues.
    for (const id of ['blue-orange']) {
        for (const sim of Object.keys(SIMULATIONS)) {
            it(`${id}: fills tell apart under ${sim}`, () => {
                assert.ok(margin(DIFF_COLOR_SCHEMES[id], sim, ['fill'], fillThreshold) >= 0);
            });
            it(`${id}: strokes and badge borders tell apart under ${sim}`, () => {
                const m = margin(DIFF_COLOR_SCHEMES[id], sim, ['stroke', 'badgeBorder'], strokeThreshold);
                assert.ok(m >= 0, String(m));
            });
        }
    }

    it('the check rejects Default\'s red/green pair', () => {
        const { added, removed } = DIFF_COLOR_SCHEMES.default.categories;
        const worst = Math.min(...Object.keys(SIMULATIONS).map(sim => Math.min(
            deltaE(added.fill, removed.fill, sim), deltaE(added.stroke, removed.stroke, sim))));
        assert.ok(worst < 30, String(worst));
    });
});

describe('flag and minor colours, every scheme including Default', () => {
    for (const id of ids) {
        const { flags, categories } = DIFF_COLOR_SCHEMES[id];
        it(`${id}: flag fills hold the badge glyph, strokes stand out from white`, () => {
            for (const [level, f] of Object.entries(flags)) {
                assert.ok(contrast(f.text, f.fill) >= 4.5, `${level} fill ${contrast(f.text, f.fill)}`);
                assert.ok(contrast(f.stroke, WHITE) >= 4.5, `${level} stroke ${contrast(f.stroke, WHITE)}`);
            }
        });
        it(`${id}: warning and critical tell apart, also without colour vision`, () => {
            for (const sim of [undefined, ...Object.keys(SIMULATIONS)]) {
                const d = deltaE(flags.warning.fill, flags.critical.fill, sim);
                assert.ok(d >= 30, `${sim}: ${d}`);
            }
        });
        it(`${id}: minor text is readable and its stroke is text on white`, () => {
            const m = categories.minor;
            assert.ok(contrast(m.text, m.fill) >= 4.5, `fill ${contrast(m.text, m.fill)}`);
            assert.ok(contrast(m.text, m.badgeHover) >= 4.5, `hover ${contrast(m.text, m.badgeHover)}`);
            assert.ok(contrast(m.stroke, WHITE) >= 4.5, `stroke ${contrast(m.stroke, WHITE)}`);
        });
    }
    for (const id of ids) {
        it(`${id}: minor tells apart from unchanged and from the white canvas, also without colour vision`, () => {
            const m = DIFF_COLOR_SCHEMES[id].categories.minor;
            for (const sim of [undefined, ...Object.keys(SIMULATIONS)]) {
                assert.ok(deltaE(m.stroke, UNCHANGED_STROKE, sim) >= 30, `${sim} stroke vs unchanged`);
                assert.ok(deltaE(m.badgeBorder, UNCHANGED_STROKE, sim) >= 30, `${sim} badge border vs unchanged`);
                assert.ok(deltaE(m.fill, WHITE, sim) >= 30, `${sim} fill vs white`);
            }
        });
    }
    it('Default minor tells apart from the other Default categories', () => {
        const { minor, ...others } = DIFF_COLOR_SCHEMES.default.categories;
        for (const [name, c] of Object.entries(others)) {
            assert.ok(deltaE(minor.fill, c.fill) >= 30, `${name} fill`);
            assert.ok(deltaE(minor.stroke, c.stroke) >= 30, `${name} stroke`);
        }
    });
});

describe('High contrast against Default', () => {
    const hc = DIFF_COLOR_SCHEMES['high-contrast'];
    const def = DIFF_COLOR_SCHEMES.default;
    for (const category of categoryNames) {
        it(`${category}: the fill contrasts more with white`, () => {
            assert.ok(contrast(hc.categories[category].fill, WHITE) > contrast(def.categories[category].fill, WHITE));
        });
    }
    // The strokes trade darkness for a gap to the near-black unchanged lines.
    for (const category of ['added', 'changed', 'removed']) {
        it(`${category}: the stroke stands off the unchanged lines`, () => {
            const ratio = contrast(hc.categories[category].stroke, UNCHANGED_STROKE);
            assert.ok(ratio >= 2.5, `vs unchanged ${ratio}`);
        });
    }
    it('the outline contrasts more', () => {
        assert.ok(contrast(hc.outline.stroke, WHITE) > contrast(def.outline.stroke, WHITE));
    });
});

describe('normalizeDiffColorScheme', () => {
    it('keeps a known id', () => {
        assert.equal(normalizeDiffColorScheme('blue-orange'), 'blue-orange');
    });
    for (const bad of [undefined, null, 'neon', 'toString', '__proto__', ['blue-orange']]) {
        it(`reads ${String(bad)} as Default`, () => {
            assert.equal(normalizeDiffColorScheme(bad), 'default');
        });
    }
});
