'use strict';

const { test, expect } = require('@playwright/test');
const { bootDmnDiffer, wireDiagnostics, BASE_DMN, TWO_DECISIONS_DMN, TWO_DECISIONS_CHANGED_DMN } = require('./support/boot-differ');

const BLUE = 'rgb(136, 136, 255)';

// The MR lists Decision_B first, so it is the displayed one; the comparator must pair it by id,
// on the MR side and after Switch branch (dmn-js re-opens the decision with the same id).
test('compares the displayed decision with its counterpart by id', async ({ page }) => {
    wireDiagnostics(page);
    await bootDmnDiffer(page, { fixtures: { xmlByRef: { 'mr-sha': TWO_DECISIONS_CHANGED_DMN, 'base-sha': TWO_DECISIONS_DMN } } });

    const name = page.locator('.decision-table-name');
    const changedCell = page.locator('[data-element-id="B1_in"]');
    const inlineBackgrounds = () => page.evaluate(() => [
        document.querySelector('.decision-table-name').style.backgroundColor,
        document.querySelector('span.hit-policy-value').style.backgroundColor
    ]);

    await expect(name).toHaveText('Decision B');
    await expect(changedCell).toHaveCSS('background-color', BLUE);
    expect(await inlineBackgrounds()).toEqual(['', '']);

    await page.getByRole('button', { name: 'Switch branch' }).click();

    await expect(name).toHaveText('Decision B');
    await expect(changedCell).toHaveCSS('background-color', BLUE);
    expect(await inlineBackgrounds()).toEqual(['', '']);
});

// Without a DRD the viewer opens the first decision: a literal expression has no table to fit.
test('opens the table when a literal-expression decision comes first', async ({ page }) => {
    wireDiagnostics(page);
    const literalFirst = xml => xml.replace('<decision id="Decision_1"',
        '<decision id="Decision_L" name="Literal"><literalExpression id="Lit_1"><text>1</text></literalExpression></decision><decision id="Decision_1"');
    const head = literalFirst(BASE_DMN.replace('<text>0.1</text>', '<text>0.2</text>'));
    await bootDmnDiffer(page, { fixtures: { xmlByRef: { 'mr-sha': head, 'base-sha': literalFirst(BASE_DMN) } } });
    await expect(page.locator('.decision-table-name')).toHaveText('Discount');
    await expect(page.locator('[data-element-id="LiteralExpression_2"]')).toHaveCSS('background-color', BLUE);
});
