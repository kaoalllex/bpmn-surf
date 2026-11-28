'use strict';

// FEAT-0039: every diff colour is defined once, in src/core/diff-color-schemes.js.
// Anywhere else under src/ a Default colour value is a copy that a colour scheme
// would not reach. `text` is not ours (#22242a is the libraries' near-black).

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { read, listSrcJsFiles, listFiles } = require('../support/source-tree.js');
const { createScope } = require('#scope');

const TABLE_FILE = 'src/core/diff-color-schemes.js';

describe('diff colours: one source', () => {
    it('no other file under src/ repeats a Default diff colour', () => {
        const { DIFF_COLOR_SCHEMES } = createScope();
        const { categories, flags, outline } = DIFF_COLOR_SCHEMES.default;
        const needles = [
            ...Object.values(categories).flatMap(({ fill, stroke, badgeBorder, badgeHover }) =>
                [fill, stroke, badgeBorder, badgeHover]),
            ...Object.values(flags).flatMap(({ fill, stroke }) => [fill, stroke]),
            ...Object.values(outline),
            'hsl(180, 100%, 70%)', 'hsl(180, 100%, 60%)'
        ].map(value => value.toLowerCase());
        assert.equal(new Set(needles).size, 14 + 2 + 3 + 4);

        const files = [...listSrcJsFiles(), ...listFiles('src', '.css'), ...listFiles('src', '.html')]
            .filter(file => file !== TABLE_FILE);
        const offenders = files.flatMap(file => {
            const text = read(file).toLowerCase();
            return needles.filter(needle => text.includes(needle)).map(needle => `${file}: ${needle}`);
        });
        assert.deepEqual(offenders, []);
    });

    it('the ⚠ badge colours come from the --diff-flag variables', () => {
        const css = read('src/differ/styles.css');
        for (const level of ['warning', 'critical']) {
            const block = css.match(new RegExp(`\\.finding-badge-${level} \\{[^}]*\\}`))[0];
            for (const role of ['fill', 'text', 'stroke']) {
                assert.ok(block.includes(`var(--diff-flag-${level}-${role})`), `${level} ${role}`);
            }
            assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
        }
    });
});
