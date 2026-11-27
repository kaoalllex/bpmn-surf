'use strict';

const { test, expect } = require('@playwright/test');
const { bootDmnDiffer, wireDiagnostics, TWO_DECISIONS_DMN, TWO_DECISIONS_CHANGED_DMN } = require('./support/boot-differ');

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
