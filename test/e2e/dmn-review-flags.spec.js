'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootDmnDiffer, wireDiagnostics, defaultDmnParams, BASE_DMN, ADDED_RULE_DMN, ADDED_INPUT_COLUMN_DMN, CHANGED_INPUT_DMN, CHANGED_OUTPUT_LABEL_DMN, CHANGED_HEADER_DMN,
    TWO_DECISIONS_DMN, TWO_DECISIONS_CHANGED_DMN
} = require('./support/boot-differ');

// FEAT-0040: the DMN toolbar's ⚠ counter, the ⚠ markers on cells and the Minor colour of a label change.
const MINOR = 'rgb(180, 180, 209)';
const boot = (page, base, mr, reviewProfile = {}) =>
    bootDmnDiffer(page, {
        params: defaultDmnParams({ reviewProfile }),
        fixtures: { xmlByRef: { 'base-sha': base, 'mr-sha': mr } }
    });
const counter = (page) => page.getByRole('button', { name: /^⚠ \d+$/ });
const rowOf = (page, ruleId) => page.locator(`.rule-index[data-row-id="${ruleId}"]`).locator('xpath=..');

test.beforeEach(({ page }) => wireDiagnostics(page));

test('reveals the hit-policy cell for a table-wide finding', async ({ page }) => {
    await boot(page, BASE_DMN, BASE_DMN.replace('hitPolicy="FIRST"', 'hitPolicy="UNIQUE"'));
    await expect(counter(page)).toHaveText('⚠ 1');
    await expect(page.locator('.hit-policy .finding-badge-critical')).toHaveCount(1);

    await counter(page).click();
    await expect(page.locator('.hit-policy')).toHaveClass(/review-reveal/);
    await expect(page.locator('.review-navigator-status')).toContainText('Critical · May return different results');
});

test('offers Wrong flag? for the current DMN finding', async ({ page }) => {
    await boot(page, BASE_DMN, BASE_DMN.replace('hitPolicy="FIRST"', 'hitPolicy="UNIQUE"'));
    await counter(page).click();
    const link = page.locator('.review-navigator-status a.wrong-flag-link');
    await expect(link).toHaveCount(1);
    expect(decodeURIComponent(await link.getAttribute('href'))).toContain('Rule: dmn.hit-policy');
});

test('switches to the side that has a flagged rule and reveals its row', async ({ page }) => {
    await boot(page, ADDED_RULE_DMN, BASE_DMN, { 'other.change': { level: 'critical' }, 'dmn.rule-added': { enabled: false } });
    await expect(page.locator('span', { hasText: 'Changed · feature' })).toBeVisible();
    await expect(counter(page)).toHaveText('⚠ 1');

    await counter(page).click();
    await expect(page.locator('span', { hasText: 'Original · master' })).toBeVisible();
    await expect(rowOf(page, 'Rule_3')).toHaveClass(/review-reveal/);
    await expect(rowOf(page, 'Rule_3').locator('.finding-badge-critical')).toHaveCount(1);
    await expect(counter(page)).toHaveText('⚠ 1');
});

test('keeps one marker per flagged cell across Switch branch', async ({ page }) => {
    await boot(page, BASE_DMN, BASE_DMN.replace('hitPolicy="FIRST"', 'hitPolicy="UNIQUE"'));
    await expect(page.locator('.finding-badge')).toHaveCount(1);
    for (const label of ['Original · master', 'Changed · feature']) {
        await page.getByRole('button', { name: 'Switch branch' }).click();
        await expect(page.locator('span', { hasText: label })).toBeVisible();
        await expect(page.locator('.finding-badge')).toHaveCount(1);
    }
});

test('paints a decision name change in the minor fill and shows no counter', async ({ page }) => {
    await boot(page, BASE_DMN, BASE_DMN.replace('name="Discount"', 'name="Rebate"'));
    await expect(page.locator('div.decision-table-name')).toHaveCSS('background-color', MINOR);
    await expect(page.locator('.review-navigator')).toBeHidden();
    await expect(page.locator('.finding-badge')).toHaveCount(0);
});

test('marks and reveals flagged column headers', async ({ page }) => {
    const flagged = { 'other.change': { level: 'warning' }, 'labels.dmn-text': { level: 'warning' }, 'dmn.column-definition': { enabled: false } };
    await boot(page, BASE_DMN, CHANGED_INPUT_DMN, flagged);
    await expect(counter(page)).toHaveText('⚠ 1');
    await expect(page.locator('.input-cell[data-col-id="Input_1"] .finding-badge-warning').first()).toBeVisible();
    await counter(page).click();
    await expect(page.locator('.input-cell[data-col-id="Input_1"]').first()).toHaveClass(/review-reveal/);

    // dmn-js gives an output's header no id; its body cells have one and must not carry the marker
    await boot(page, BASE_DMN, CHANGED_OUTPUT_LABEL_DMN, flagged);
    await expect(page.locator('th.output-cell .finding-badge-warning')).toHaveCount(1);
    await expect(page.locator('td.output-cell .finding-badge')).toHaveCount(0);
    await counter(page).click();
    await expect(page.locator('th.output-cell')).toHaveClass(/review-reveal/);
});

test('marks and paints the changed one of two outputs with the same label, on both sides', async ({ page }) => {
    const second = '<output id="Output_2" label="Discount" name="rate" typeRef="double" />';
    const entry = n => `<outputEntry id="Rate_${n}"><text>0</text></outputEntry>`;
    const withSecond = name => BASE_DMN.replace('<output id="Output_1" label="Discount" name="discount" typeRef="double" />',
        `<output id="Output_1" label="Discount" name="discount" typeRef="double" />${second.replace('rate', name)}`)
        .replace('<text>0</text>\n        </outputEntry>', `<text>0</text>\n        </outputEntry>${entry(1)}`)
        .replace('<text>0.1</text>\n        </outputEntry>', `<text>0.1</text>\n        </outputEntry>${entry(2)}`);
    expect(withSecond('rate')).toContain('Rate_2');
    await boot(page, withSecond('rate'), withSecond('ratio'));
    for (const label of ['Changed · feature', 'Original · master']) {
        await expect(page.locator('span', { hasText: label })).toBeVisible();
        const [first, other] = [page.locator('th.output-cell').nth(0), page.locator('th.output-cell').nth(1)];
        await expect(other.locator('.finding-badge-critical')).toHaveCount(1);
        await expect(other).toHaveCSS('background-color', 'rgb(136, 136, 255)');
        await expect(first.locator('.finding-badge')).toHaveCount(0);
        await expect(first).not.toHaveCSS('background-color', 'rgb(136, 136, 255)');
        await page.getByRole('button', { name: 'Switch branch' }).click();
    }
});

// The other decisions of the file are only logged (FEAT-0045): no counter, no marker on the shown one.
test('flags nothing for a change in a decision that is not shown', async ({ page }) => {
    await boot(page, TWO_DECISIONS_CHANGED_DMN, TWO_DECISIONS_DMN, { 'other.change': { level: 'critical' } });
    await expect(page.locator('div.decision-table-name')).toContainText('Decision A');
    await expect(page.locator('.review-navigator')).toBeHidden();
    await expect(page.locator('.finding-badge')).toHaveCount(0);
});

test('flags an added rule and an added column with the default profile', async ({ page }) => {
    await boot(page, BASE_DMN, ADDED_RULE_DMN);
    await expect(counter(page)).toHaveText('⚠ 1');
    await expect(rowOf(page, 'Rule_3').locator('.finding-badge-warning')).toHaveCount(1);

    await boot(page, BASE_DMN, ADDED_INPUT_COLUMN_DMN);
    await expect(page.locator('.input-cell[data-col-id="Input_2"] .finding-badge-critical').first()).toBeVisible();
});

test('keeps a renamed table\'s level and marker on both sides', async ({ page }) => {
    const head = CHANGED_HEADER_DMN.replace('id="DecisionTable_1"', 'id="DecisionTable_9"');
    expect(head).toContain('DecisionTable_9');
    await boot(page, BASE_DMN, head);
    for (const label of ['Changed · feature', 'Original · master']) {
        await expect(page.locator('span', { hasText: label })).toBeVisible();
        await expect(page.locator('.hit-policy .finding-badge-critical')).toHaveCount(1);
        await expect(counter(page)).toHaveText('⚠ 1');
        await page.getByRole('button', { name: 'Switch branch' }).click();
    }

    await boot(page, BASE_DMN, head, { 'dmn.hit-policy': { level: 'hidden' } });
    for (const label of ['Changed · feature', 'Original · master']) {
        await expect(page.locator('span', { hasText: label })).toBeVisible();
        await expect(page.locator('span.hit-policy-value')).not.toHaveCSS('background-color', 'rgb(136, 136, 255)');
        await page.getByRole('button', { name: 'Switch branch' }).click();
    }
});

test('reviews a table whose base decision is a literal expression', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    const table = BASE_DMN.slice(BASE_DMN.indexOf('<decisionTable'), BASE_DMN.indexOf('</decisionTable>') + '</decisionTable>'.length);
    const literal = '<literalExpression id="Literal_1"><text>0</text></literalExpression>';
    for (const base of [BASE_DMN.replace(table, literal),
        BASE_DMN.replace(table, literal).replace('id="Decision_1"', 'id="Decision_9"')]) {
        await boot(page, base, BASE_DMN);
        await expect(rowOf(page, 'Rule_1')).toHaveCSS('background-color', 'rgb(136, 255, 136)');
        await expect(rowOf(page, 'Rule_2')).toHaveCSS('background-color', 'rgb(136, 255, 136)');
        await expect(counter(page)).toHaveText(`⚠ ${await page.locator('.finding-badge').count()}`);
    }
    expect(errors).toEqual([]);
});

test('reviews an added decision without the changes of another one', async ({ page }) => {
    const decisionA = TWO_DECISIONS_DMN.slice(TWO_DECISIONS_DMN.indexOf('<decision id="Decision_A"'),
        TWO_DECISIONS_DMN.indexOf('<decision id="Decision_B"'));
    const secondRow = '<rule id="Rule_B2"><inputEntry id="B2_in"><text>&gt;= 10</text></inputEntry>'
        + '<outputEntry id="B2_out"><text>"high"</text></outputEntry></rule>';
    const base = TWO_DECISIONS_DMN.replace(decisionA, '').replace('</rule>\n    </decisionTable>\n  </decision>\n</definitions>',
        `</rule>${secondRow}\n    </decisionTable>\n  </decision>\n</definitions>`);
    expect(base).toContain('Rule_B2');
    expect(base).not.toContain('Decision_A');
    await boot(page, base, TWO_DECISIONS_DMN);
    await expect(rowOf(page, 'Rule_A1')).toBeVisible();
    // Decision A is new: its two rules and two columns, nothing from Decision B
    await expect(page.locator('.finding-badge')).toHaveCount(4);
    await expect(counter(page)).toHaveText('⚠ 4');
});

// Every corner and the centre of an open tooltip is the tooltip itself, not a cell drawn over it
// or the page behind a clipping container.
const coveredPoints = tooltip => tooltip.evaluate(tip => {
    const r = tip.getBoundingClientRect();
    const points = [[r.left + 3, r.top + 3], [r.right - 3, r.top + 3], [r.left + 3, r.bottom - 3],
        [r.right - 3, r.bottom - 3], [(r.left + r.right) / 2, (r.top + r.bottom) / 2]];
    return points.filter(([x, y]) => !tip.contains(document.elementFromPoint(x, y))).map(p => p.map(Math.round));
});

test('shows a DMN badge\'s tooltip whole: a rule on hover, a column header on focus', async ({ page }) => {
    // Rule_1's tooltip opens over Rule_2's sticky number cell and reaches below the table
    await boot(page, BASE_DMN, BASE_DMN.replace('<text>0</text>', '<text>0.05</text>'));
    const rule = rowOf(page, 'Rule_1').locator('.finding-badge-warning');
    await rule.hover();
    await expect(rule.locator('.finding-tooltip')).toBeVisible();
    expect(await coveredPoints(rule.locator('.finding-tooltip'))).toEqual([]);

    await boot(page, BASE_DMN, ADDED_INPUT_COLUMN_DMN);
    const header = page.locator('.input-cell[data-col-id="Input_2"] .finding-badge-critical').first();
    await header.focus();
    await expect(header.locator('.finding-tooltip')).toBeVisible();
    expect(await coveredPoints(header.locator('.finding-tooltip'))).toEqual([]);
});

test('keeps a focused DMN badge\'s tooltip under its badge while the table scrolls', async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 260 });
    await boot(page, BASE_DMN, BASE_DMN.replace('<text>0</text>', '<text>0.05</text>'));
    const badge = rowOf(page, 'Rule_1').locator('.finding-badge-warning');
    await badge.focus();
    const tooltip = badge.locator('.finding-tooltip');
    await expect(tooltip).toBeVisible();
    const moved = await badge.evaluate(b => {
        const before = b.getBoundingClientRect().top;
        for (let box = b.parentElement; box; box = box.parentElement) {
            if (box.scrollHeight > box.clientHeight) { box.scrollTop += 15; }
        }
        scrollBy(0, 15);
        return before - b.getBoundingClientRect().top;
    });
    expect(moved).toBeGreaterThan(0);
    await expect.poll(async () => {
        const [at, tip] = await Promise.all([badge.boundingBox(), tooltip.boundingBox()]);
        return Math.min(Math.abs(tip.y - (at.y + at.height + 4)), Math.abs(tip.y + tip.height - (at.y - 4)));
    }).toBeLessThan(2);
});
