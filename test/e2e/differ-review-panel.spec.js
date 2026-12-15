'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootBpmnDiffer, wireDiagnostics, defaultBpmnParams, delayScan, BASE_BPMN, C8_PAYMENT_BASE_BPMN, C8_PAYMENT_CHANGED_BPMN
} = require('./support/boot-differ');

// FEAT-0040: the selected element's reasons sit above its properties (view mode only).
const PROPS = '#bpmnProps_12345bf3d4e842caa0d88194431197c0';
const CRITICAL = 'Critical: May run different code: the implementation or job type changed (charge-customer → charge-card)';
const MINOR = 'Minor: Label text: shown to people, not evaluated by the engine (Charge the customer → Charge the client)';
const ASSESS = 'Warning: May pass different data in or out: a variable mapping, the business key or a result variable changed';
// A built-in rule's line ends with its Wrong flag? link.
const FLAG = ' Wrong flag?';
const HANDLER = 'Warning: Handler code changed in the compared changes';

// ChargeCustomer: the job type (critical), the retries (warning) and the name (minor) change;
// AssessRisk gets an input mapping (warning); RetryCharge only an extension property (other).
const chargeChanged = C8_PAYMENT_CHANGED_BPMN
    .replace('type="charge-customer"', 'type="charge-card"')
    .replace('name="Charge the customer"', 'name="Charge the client"')
    .replace('<zeebe:taskDefinition type="charge-customer-with-retry" retries="3" />',
        '<zeebe:taskDefinition type="charge-customer-with-retry" retries="3" />'
        + '<zeebe:properties><zeebe:property name="owner" value="payments" /></zeebe:properties>');
const charge = {
    xmlByRef: { 'base-sha': C8_PAYMENT_BASE_BPMN, 'mr-sha': chargeChanged },
    changedFiles: [{ path: 'src/main/kotlin/ChargeWorker.kt', status: 'changed' }],
    contentByRefPath: {
        'mr-sha:src/main/kotlin/ChargeWorker.kt': 'class ChargeWorker {\n    @JobWorker(type = "charge-card")\n    fun charge() {}\n}'
    }
};

const block = (page) => page.locator(`${PROPS} .panel-findings`);
const lines = (page) => block(page).locator('.panel-finding');
const select = (page, id) => page.locator(`svg .djs-element[data-element-id="${id}"]`).click();
const panelHeader = (page) => page.locator(`${PROPS} .bio-properties-panel-header-label`);

async function open(page, options) {
    wireDiagnostics(page);
    await bootBpmnDiffer(page, options);
}

test('shows the reasons of the selected element above the properties', async ({ page }) => {
    await open(page, { fixtures: charge });
    await select(page, 'ChargeCustomer');
    await expect(page.locator(`${PROPS} > :first-child`)).toHaveClass('panel-findings');
    await expect(page.locator(`${PROPS} > .bio-properties-panel-container`)).toHaveCount(1);
    await expect(block(page)).toBeVisible();
    await expect(lines(page).filter({ hasText: CRITICAL })).toHaveText(CRITICAL + FLAG);
    await expect(lines(page).filter({ hasText: CRITICAL })).toHaveClass(/panel-finding-critical/);
    await expect(lines(page).filter({ hasText: MINOR })).toHaveText(MINOR + FLAG);
    await expect(lines(page).filter({ hasText: MINOR })).toHaveClass(/panel-finding-minor/);
});

test('shows nothing for an element with only other changes', async ({ page }) => {
    await open(page, { fixtures: charge });
    await select(page, 'ChargeCustomer');
    await expect(lines(page).filter({ hasText: CRITICAL })).toHaveCount(1);
    await select(page, 'RetryCharge');
    await expect(panelHeader(page)).toHaveText('Retry the charge');
    await expect(block(page)).toHaveCount(1);
    await expect(block(page)).toBeHidden();
    await expect(lines(page)).toHaveCount(0);
});

test('follows the selection, Switch branch and Hide minor', async ({ page }) => {
    await open(page, {
        params: defaultBpmnParams({ changeRequestId: 42 }), fixtures: charge, beforeShow: delayScan
    });
    await select(page, 'AssessRisk');
    await expect(lines(page)).toHaveCount(1);
    await expect(lines(page).first()).toContainText(ASSESS);

    await select(page, 'ChargeCustomer');
    await expect(lines(page).filter({ hasText: CRITICAL })).toHaveCount(1);
    await expect(lines(page).filter({ hasText: MINOR })).toHaveCount(1);
    await expect(block(page)).not.toContainText(ASSESS);

    await page.getByLabel(/Hide minor changes/).check();
    await expect(lines(page).filter({ hasText: CRITICAL })).toHaveCount(1);
    await expect(lines(page).filter({ hasText: MINOR })).toHaveCount(0);

    for (let i = 0; i < 2; i++) {
        await page.getByRole('button', { name: 'Switch branch' }).click();
        await expect(page.locator('.panel-findings')).toHaveCount(1);
        await expect(lines(page).filter({ hasText: CRITICAL })).toHaveCount(1);
    }
    await expect(page.locator(`${PROPS} > :first-child`)).toHaveClass('panel-findings');

    await expect(lines(page).filter({ hasText: HANDLER })).toHaveCount(0);
    await page.evaluate(() => window.__releaseScan());
    await expect(lines(page).filter({ hasText: HANDLER })).toHaveCount(1);
    await expect(lines(page).filter({ hasText: CRITICAL })).toHaveCount(1);
    await expect(page.locator('.panel-findings')).toHaveCount(1);
});

test('shows the root\'s reasons with nothing selected', async ({ page }) => {
    const head = BASE_BPMN.replace('<bpmn:process id="Process_1" isExecutable="true">',
        '<bpmn:process id="Process_1" isExecutable="true"><bpmn:extensionElements>'
        + '<camunda:executionListener class="a.B" event="start" /></bpmn:extensionElements>');
    await open(page, { fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': head } } });
    await expect(lines(page)).toHaveText([
        'Warning: May run different code, or run it at another point: a listener changed (none → a.B; none → start)' + FLAG
    ]);
});

test('keeps the root\'s reasons on both sides of a renamed process', async ({ page }) => {
    const head = BASE_BPMN.replace('<bpmn:process id="Process_1" isExecutable="true">',
        '<bpmn:process id="Process_9" isExecutable="true"><bpmn:extensionElements>'
        + '<camunda:executionListener class="a.B" event="start" /></bpmn:extensionElements>')
        .replace('bpmnElement="Process_1"', 'bpmnElement="Process_9"');
    expect(head).not.toContain('"Process_1"');
    await open(page, { fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': head } } });
    const listener = /^Warning: May run different code, or run it at another point: a listener changed/;
    await expect(lines(page).filter({ hasText: listener })).toHaveCount(1);
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(page.locator('span', { hasText: 'Original · master' })).toBeVisible();
    await expect(lines(page).filter({ hasText: listener })).toHaveCount(1);
});

test('renders values literally in the panel', async ({ page }) => {
    const head = BASE_BPMN.replace('name="Review request"', 'name="&lt;img src=x onerror=window.__x=1&gt;"');
    await open(page, {
        params: defaultBpmnParams({ reviewProfile: { 'labels.name': { level: 'critical' } } }),
        fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': head } }
    });
    await select(page, 'Task_1');
    await expect(lines(page)).toContainText(['(Review request → <img src=x onerror=window.__x=1>)']);
    await expect(block(page).locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => window.__x)).toBeUndefined();
});

test('shows no reasons in the editor', async ({ page }) => {
    await open(page, { params: defaultBpmnParams({ mode: 'edit', editSide: 'target' }), fixtures: charge });
    await select(page, 'ChargeCustomer');
    await expect(panelHeader(page)).toHaveText('Charge the customer');
    await expect(page.locator(`${PROPS} .bio-properties-panel-container`)).toHaveCount(1);
    await expect(page.locator('.panel-findings')).toHaveCount(0);
});
