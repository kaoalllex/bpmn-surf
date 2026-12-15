'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootBpmnDiffer, wireDiagnostics,
    C7_ORDER_MAIN_BASE_BPMN, C8_ORDER_MAIN_BASE_BPMN, C8_ORDER_MAIN_CHANGED_BPMN
} = require('./support/boot-differ');

// BUG-0053: a retargeted flow and a changed default flow are changes of the flow / the
// gateway; the ends' incoming/outgoing lists are not reported.

function replaceOnce(xml, oldString, newString) {
    if (xml.split(oldString).length !== 2) {
        throw new Error(`the fixture must contain the anchor exactly once: ${oldString}`);
    }
    return xml.replace(oldString, newString);
}

async function boot(page, base, changed) {
    const warnings = [];
    page.on('console', (msg) => {
        if (msg.type() === 'warning') warnings.push(msg.text());
    });
    wireDiagnostics(page);
    await bootBpmnDiffer(page, { fixtures: { xmlByRef: { 'base-sha': base, 'mr-sha': changed } } });
    return warnings;
}

const row = (page, id) => page.locator(`table.changes-table tbody tr[data-element-id="${id}"]`);
const badge = (page, id) => row(page, id).locator('.changes-table-badge');
const unmappedEndpoints = (warnings) => warnings.filter((text) =>
    text.includes('property group not found for diff') && /sourceRef|targetRef/.test(text));

test('one row per retargeted flow when the end task was replaced (C8)', async ({ page }) => {
    const warnings = await boot(page, C8_ORDER_MAIN_BASE_BPMN, C8_ORDER_MAIN_CHANGED_BPMN);
    await page.getByRole('button', { name: 'Show changes' }).click();

    await expect(badge(page, 'Flow_2')).toHaveAttribute('title', 'changed');
    await expect(badge(page, 'Flow_3')).toHaveAttribute('title', 'changed');
    await expect(badge(page, 'CheckAddress')).toHaveAttribute('title', 'added');
    await expect(row(page, 'Fulfillment')).toHaveCount(0);

    await page.getByRole('button', { name: /Switch branch/ }).click();
    await expect(badge(page, 'Flow_2')).toHaveAttribute('title', 'changed');
    await expect(badge(page, 'Flow_3')).toHaveAttribute('title', 'changed');
    await expect(badge(page, 'ScreenFraud')).toHaveAttribute('title', 'removed');
    await expect(row(page, 'CheckAddress')).toHaveCount(0);
    await expect(row(page, 'Fulfillment')).toHaveCount(0);

    expect(unmappedEndpoints(warnings)).toEqual([]);
});

test('a retargeted flow and a changed default flow (C7)', async ({ page }) => {
    const changed = replaceOnce(
        replaceOnce(C7_ORDER_MAIN_BASE_BPMN, 'default="Flow_om8"', 'default="Flow_om7"'),
        'targetRef="CancelOrder"', 'targetRef="OrderCancelled"');
    const warnings = await boot(page, C7_ORDER_MAIN_BASE_BPMN, changed);
    await expect(page.locator('td:has-text("Changed:") + td')).toHaveText('2');
    await page.getByRole('button', { name: 'Show changes' }).click();

    for (const id of ['PaidGateway', 'Flow_om8']) {
        await expect(badge(page, id)).toHaveAttribute('title', 'changed');
        await expect(row(page, id).locator('td').nth(2)).toHaveText('');
    }

    await page.getByRole('button', { name: /Switch branch/ }).click();
    for (const id of ['PaidGateway', 'Flow_om8']) {
        await expect(badge(page, id)).toHaveAttribute('title', 'changed');
    }

    expect(unmappedEndpoints(warnings)).toEqual([]);
});
