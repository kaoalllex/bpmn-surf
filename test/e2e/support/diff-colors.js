'use strict';

// Today's computed diff colours, as literals (never derived from the scheme table),
// and the helpers the colour-scheme specs share.
const EXPECTED_DEFAULT = {
    addedFill: 'rgb(136, 255, 136)', addedStroke: 'rgb(0, 170, 0)',
    changedFill: 'rgb(136, 136, 255)', changedStroke: 'rgb(0, 0, 170)',
    removedFill: 'rgb(255, 136, 136)', removedStroke: 'rgb(170, 0, 0)',
    addedBadgeBorder: 'rgb(68, 204, 68)', changedBadgeBorder: 'rgb(68, 68, 204)', removedBadgeBorder: 'rgb(204, 68, 68)',
    addedBadgeHover: 'rgb(102, 221, 102)', changedBadgeHover: 'rgb(102, 102, 238)', removedBadgeHover: 'rgb(238, 102, 102)',
    outlineStroke: 'rgb(102, 255, 255)', outlineGlow: 'rgb(51, 255, 255)',
    // bpmn-js label colour hsl(225, 10%, 15%)
    addedText: 'rgb(34, 36, 42)', changedText: 'rgb(34, 36, 42)', removedText: 'rgb(34, 36, 42)'
};

// '#88ff88' -> 'rgb(136, 255, 136)'
function rgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
}

// WCAG relative luminance of a computed 'rgb(r, g, b)' / 'rgba(...)' string.
function luminanceOfCss(rgbString) {
    const [r, g, b] = rgbString.match(/[\d.]+/g).slice(0, 3).map((v) => {
        const c = Number(v) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

module.exports = { EXPECTED_DEFAULT, rgb, luminanceOfCss };
