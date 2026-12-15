// The diff colours of every colour scheme (FEAT-0039): the one place a diff
// colour is defined. Loaded in all three scopes — the popup lists the schemes,
// the content script checks the stored id, the differ page paints — so it stays
// free of chrome.* and DOM.
//
// A category is keyed by its DiffType name. Roles:
//   fill        shapes, DMN cells, panel headers and entries, condition lines,
//               the changes-table badge, the handler badge
//   stroke      connections, pool/lane borders, a subprocess with changes inside,
//               edit-mode strokes and outlines; bpmn-js draws a connection's label
//               in it too, so it is text on the white canvas as well
//   text        the text that sits on the fill: the libraries' near-black
//               (bpmn-js hsl(225, 10%, 15%)). Nothing paints it; the contrast test
//               reads it, the e2e pins that the surfaces really draw it (or darker)
//   badgeBorder, badgeHover   the changed-handler badge
// `flags` (warning, critical) colour the review-flag markers; the same in every scheme.
// A new category is one more entry in every scheme's `categories`: the CSS
// variables (--diff-<category>-<role>) and the contrast checks pick it up.
const DEFAULT_DIFF_COLOR_SCHEME = 'default';

const DIFF_COLOR_SCHEMES = (() => {
    const freeze = value => {
        if (value && typeof value === 'object') {
            Object.values(value).forEach(freeze);
            Object.freeze(value);
        }
        return value;
    };
    return freeze({
        default: {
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
            // The ☼ button's attention outline and its pulse glow: not a category.
            outline: { stroke: '#66ffff', glow: '#33ffff' }
        },
        'blue-orange': {
            label: 'Blue / Orange',
            categories: {
                added: { fill: '#a8d8ff', stroke: '#0060b0', text: '#22242a', badgeBorder: '#0060b0', badgeHover: '#c4e4ff' },
                changed: { fill: '#a47cf8', stroke: '#4000f0', text: '#22242a', badgeBorder: '#4000f0', badgeHover: '#b898fa' },
                removed: { fill: '#ffb366', stroke: '#a04000', text: '#22242a', badgeBorder: '#a04000', badgeHover: '#ffc88f' },
                minor: { fill: '#acac9e', stroke: '#8c6874', text: '#22242a', badgeBorder: '#8c6874', badgeHover: '#d8d8cc' }
            },
            flags: {
                warning: { fill: '#ffcc00', stroke: '#8a6d00', text: '#22242a' },
                critical: { fill: '#ff7070', stroke: '#a01010', text: '#22242a' }
            },
            outline: { stroke: '#008080', glow: '#00a0a0' }
        },
        'high-contrast': {
            label: 'High contrast',
            categories: {
                added: { fill: '#00c000', stroke: '#008000', text: '#22242a', badgeBorder: '#008000', badgeHover: '#33cc33' },
                changed: { fill: '#7884fc', stroke: '#3348ff', text: '#22242a', badgeBorder: '#3348ff', badgeHover: '#8c96ff' },
                removed: { fill: '#fc807c', stroke: '#d00000', text: '#22242a', badgeBorder: '#d00000', badgeHover: '#ff9a96' },
                minor: { fill: '#acacbc', stroke: '#585880', text: '#22242a', badgeBorder: '#585880', badgeHover: '#ccccdd' }
            },
            flags: {
                warning: { fill: '#ffcc00', stroke: '#8a6d00', text: '#22242a' },
                critical: { fill: '#ff7070', stroke: '#a01010', text: '#22242a' }
            },
            outline: { stroke: '#008080', glow: '#00a0a0' }
        }
    });
})();

// Sets --diff-<category>-<role> for every category role, --diff-flag-<level>-<role> and --diff-outline-<role>.
function applyDiffColorScheme(style, scheme) {
    const kebab = role => role.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
    for (const [category, roles] of Object.entries(scheme.categories)) {
        for (const [role, value] of Object.entries(roles)) {
            style.setProperty(`--diff-${category}-${kebab(role)}`, value);
        }
    }
    for (const [level, roles] of Object.entries(scheme.flags ?? {})) {
        for (const [role, value] of Object.entries(roles)) {
            style.setProperty(`--diff-flag-${level}-${kebab(role)}`, value);
        }
    }
    for (const [role, value] of Object.entries(scheme.outline)) {
        style.setProperty(`--diff-outline-${kebab(role)}`, value);
    }
}

// An id from storage, an import or the wire that is not a scheme reads as Default.
function normalizeDiffColorScheme(id) {
    return typeof id === 'string' && Object.hasOwn(DIFF_COLOR_SCHEMES, id) ? id : DEFAULT_DIFF_COLOR_SCHEME;
}
