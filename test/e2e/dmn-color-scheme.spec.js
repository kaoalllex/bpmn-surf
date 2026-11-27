'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootDmnDiffer: bootWithParams, wireDiagnostics, defaultDmnParams, BASE_DMN, ADDED_RULE_DMN, CHANGED_CELL_DMN,
    CHANGED_HEADER_DMN, CHANGED_INPUT_DMN, CHANGED_OUTPUT_LABEL_DMN
} = require('./support/boot-differ');
const { EXPECTED_DEFAULT, expectedFrom, luminanceOfCss } = require('./support/diff-colors');

// The computed diff colours of the DMN surfaces, pinned as literals (FEAT-0039).
// Each probe takes the expected set, so the other schemes can run the same probes.

// The scheme the running test boots the differ with; every probe boots through here.
let activeScheme = 'default';
const bootDmnDiffer = (page, options = {}) => bootWithParams(page, {
    ...options,
    params: { ...(options.params ?? defaultDmnParams()), colorScheme: activeScheme }
});

const rowOf = (page, ruleId) => page.locator(`.rule-index[data-row-id="${ruleId}"]`).locator('xpath=..');

function replaceOnce(xml, oldString, newString) {
    if (xml.split(oldString).length !== 2) {
        throw new Error(`the fixture must contain the anchor exactly once: ${oldString}`);
    }
    return xml.replace(oldString, newString);
}

async function expectTextNoLighter(locator, expectedText) {
    const color = await locator.first().evaluate((el) => getComputedStyle(el).color);
    expect(luminanceOfCss(color)).toBeLessThanOrEqual(luminanceOfCss(expectedText) + 1e-6);
}

const boot = (page, base, mr) =>
    bootDmnDiffer(page, { params: defaultDmnParams(), fixtures: { xmlByRef: { 'base-sha': base, 'mr-sha': mr } } });

async function probeAddedRule(page, expected) {
    await bootDmnDiffer(page);
    await expect(rowOf(page, 'Rule_3')).toHaveCSS('background-color', expected.addedFill);
}

async function probeChangedCell(page, expected) {
    await boot(page, BASE_DMN, CHANGED_CELL_DMN);
    const cell = page.locator('[data-element-id="LiteralExpression_2"]');
    await expect(cell).toHaveCSS('background-color', expected.changedFill);
    await expectTextNoLighter(cell, expected.changedText);
}

async function probeAnnotationCell(page, expected) {
    await boot(page, BASE_DMN, replaceOnce(BASE_DMN, '<description>big order</description>', '<description>huge order</description>'));
    const cell = rowOf(page, 'Rule_2').locator('.cell.annotation');
    await expect(cell).toHaveCSS('background-color', expected.changedFill);
    await expectTextNoLighter(cell, expected.changedText);
}

async function probeDecisionNameAndHeaders(page, expected) {
    await boot(page, BASE_DMN, CHANGED_HEADER_DMN);
    const name = page.locator('div.decision-table-name');
    await expect(name).toHaveCSS('background-color', expected.changedFill);
    await expectTextNoLighter(name, expected.changedText);
}

async function probeHitPolicy(page, expected) {
    await boot(page, BASE_DMN, replaceOnce(BASE_DMN, 'hitPolicy="FIRST"', 'hitPolicy="COLLECT"'));
    const hitPolicy = page.locator('span.hit-policy-value');
    await expect(hitPolicy).toHaveCSS('background-color', expected.changedFill);
    await expectTextNoLighter(hitPolicy, expected.changedText);
}

async function probeInputHeader(page, expected) {
    await boot(page, BASE_DMN, CHANGED_INPUT_DMN);
    const header = page.locator('.input-cell[data-col-id="Input_1"]').first();
    await expect(header).toHaveCSS('background-color', expected.changedFill);
    await expectTextNoLighter(header, expected.changedText);
}

async function probeOutputHeader(page, expected) {
    await boot(page, BASE_DMN, CHANGED_OUTPUT_LABEL_DMN);
    const header = page.locator('.output-label', { hasText: 'Rebate' }).locator('xpath=..');
    await expect(header).toHaveCSS('background-color', expected.changedFill);
    await expectTextNoLighter(header.locator('.output-label'), expected.changedText);
}

async function probeRemovedRule(page, expected) {
    await boot(page, ADDED_RULE_DMN, BASE_DMN);
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(rowOf(page, 'Rule_3')).toHaveCSS('background-color', expected.removedFill);
}

const probes = {
    'an added rule': probeAddedRule,
    'a changed cell': probeChangedCell,
    'a changed annotation cell': probeAnnotationCell,
    'the decision name': probeDecisionNameAndHeaders,
    'the hit policy': probeHitPolicy,
    'an input header': probeInputHeader,
    'an output header': probeOutputHeader,
    'a removed rule': probeRemovedRule
};

for (const scheme of ['default', 'blue-orange', 'high-contrast']) {
    test.describe(`${scheme} colour scheme (DMN)`, () => {
        test.beforeEach(() => { activeScheme = scheme; });

        for (const [name, probe] of Object.entries(probes)) {
            test(`pins the computed colours of ${name}`, async ({ page }) => {
                wireDiagnostics(page);
                let expected = EXPECTED_DEFAULT;
                if (scheme !== 'default') {
                    await page.goto('/test/e2e/harness/differ-harness.html');
                    await page.addScriptTag({ url: '/src/core/diff-color-schemes.js' });
                    expected = expectedFrom(await page.evaluate(id => DIFF_COLOR_SCHEMES[id], scheme));
                }
                await probe(page, expected);
            });
        }
    });
}

module.exports = { probes };
