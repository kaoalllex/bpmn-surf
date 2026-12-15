'use strict';

// Today's computed diff colours, as literals (never derived from the scheme table),
// and the helpers the colour-scheme specs share.
const EXPECTED_DEFAULT = {
    addedFill: 'rgb(136, 255, 136)', addedStroke: 'rgb(0, 170, 0)',
    changedFill: 'rgb(136, 136, 255)', changedStroke: 'rgb(0, 0, 170)',
    removedFill: 'rgb(255, 136, 136)', removedStroke: 'rgb(170, 0, 0)',
    addedBadgeBorder: 'rgb(68, 204, 68)', changedBadgeBorder: 'rgb(68, 68, 204)', removedBadgeBorder: 'rgb(204, 68, 68)',
    addedBadgeHover: 'rgb(102, 221, 102)', changedBadgeHover: 'rgb(102, 102, 238)', removedBadgeHover: 'rgb(238, 102, 102)',
    minorFill: 'rgb(180, 180, 209)', minorStroke: 'rgb(102, 102, 136)',
    minorBadgeBorder: 'rgb(102, 102, 136)', minorBadgeHover: 'rgb(220, 220, 244)',
    outlineStroke: 'rgb(102, 255, 255)', outlineGlow: 'rgb(51, 255, 255)',
    // bpmn-js label colour hsl(225, 10%, 15%)
    addedText: 'rgb(34, 36, 42)', changedText: 'rgb(34, 36, 42)', removedText: 'rgb(34, 36, 42)', minorText: 'rgb(34, 36, 42)'
};

// '#88ff88' -> 'rgb(136, 255, 136)'
function rgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
}

// The expected computed colours of a scheme table (DIFF_COLOR_SCHEMES[id], read in the page).
function expectedFrom(scheme) {
    const expected = { outlineStroke: rgb(scheme.outline.stroke), outlineGlow: rgb(scheme.outline.glow) };
    for (const [category, roles] of Object.entries(scheme.categories)) {
        for (const [role, hex] of Object.entries(roles)) {
            expected[`${category}${role[0].toUpperCase()}${role.slice(1)}`] = rgb(hex);
        }
    }
    return expected;
}

// Loads the scheme table in the harness page and returns its expected computed colours.
// Navigates, so call it before booting the differ; Default stays the pinned literals.
async function expectedFor(page, scheme) {
    if (scheme === 'default') return EXPECTED_DEFAULT;
    await page.goto('/test/e2e/harness/differ-harness.html');
    await page.addScriptTag({ url: '/src/core/diff-color-schemes.js' });
    return expectedFrom(await page.evaluate(id => DIFF_COLOR_SCHEMES[id], scheme));
}

// 'rgb(136, 255, 136)' -> '#88ff88'
function hexOf(rgbString) {
    return '#' + rgbString.match(/\d+/g).map(v => Number(v).toString(16).padStart(2, '0')).join('');
}

// WCAG relative luminance of a computed 'rgb(r, g, b)' / 'rgba(...)' string.
function luminanceOfCss(rgbString) {
    const [r, g, b] = rgbString.match(/[\d.]+/g).slice(0, 3).map((v) => {
        const c = Number(v) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

module.exports = { EXPECTED_DEFAULT, rgb, hexOf, expectedFrom, expectedFor, luminanceOfCss };
