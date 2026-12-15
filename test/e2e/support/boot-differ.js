'use strict';

// Shared Layer-2 harness helper: boots the real BPMN differ in the page with an
// injected FakePlatformClient (or, with realClient, the production client the
// spec's page.route()s answer for). The feature specs (differ-*.spec.js) import this
// so the boot sequence lives in one place and stays in sync with production.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

// Diagrammed (DI-bearing) fixtures — bpmn-js needs layout to render; the
// semantic test/fixtures/ pair omits it. See test/e2e/fixtures/.
const BASE_BPMN = read('test/e2e/fixtures/base.bpmn');
const ADDED_TASK_BPMN = read('test/e2e/fixtures/added-task.bpmn');
const CALL_ACTIVITY_BPMN = read('test/e2e/fixtures/call-activity.bpmn');
const CHANGED_TASK_NAME_BPMN = read('test/e2e/fixtures/changed-task-name.bpmn');
const SUBPROCESS_BASE_BPMN = read('test/e2e/fixtures/subprocess-base.bpmn');
const SUBPROCESS_CHANGED_CHILD_BPMN = read('test/e2e/fixtures/subprocess-changed-child.bpmn');
const CHANGED_FLOW_CONDITION_BPMN = read('test/e2e/fixtures/changed-flow-condition.bpmn');
const CALL_ACTIVITY_IN_BASE_BPMN = read('test/e2e/fixtures/call-activity-in-base.bpmn');
const CALL_ACTIVITY_IN_CHANGED_BPMN = read('test/e2e/fixtures/call-activity-in-changed.bpmn');
const SEARCH_MULTI_BPMN = read('test/e2e/fixtures/search-multi.bpmn');
const BUSINESS_RULE_TASK_BPMN = read('test/e2e/fixtures/business-rule-task.bpmn');
const MESSAGE_CORRELATION_BPMN = read('test/e2e/fixtures/message-correlation.bpmn');
const HANDLER_BADGES_BPMN = read('test/e2e/fixtures/handler-badges.bpmn');
const LISTENER_BADGES_BPMN = read('test/e2e/fixtures/listener-badges.bpmn');
// Camunda 8 material cut from the sandboxes' order-service-c8/ module (main vs
// c8/model-changes), plus the C7 Payment.bpmn migrated in place (c8/migrate-payment).
const C8_ORDER_MAIN_BASE_BPMN = read('test/e2e/fixtures/c8-order-main-base.bpmn');
const C8_ORDER_MAIN_CHANGED_BPMN = read('test/e2e/fixtures/c8-order-main-changed.bpmn');
const C8_PAYMENT_BASE_BPMN = read('test/e2e/fixtures/c8-payment-base.bpmn');
const C8_PAYMENT_CHANGED_BPMN = read('test/e2e/fixtures/c8-payment-changed.bpmn');
const C8_DELIVERY_BASE_BPMN = read('test/e2e/fixtures/c8-delivery-base.bpmn');
const C8_DELIVERY_CHANGED_BPMN = read('test/e2e/fixtures/c8-delivery-changed.bpmn');
const C8_FULFILLMENT_BASE_BPMN = read('test/e2e/fixtures/c8-fulfillment-base.bpmn');
const C8_FULFILLMENT_CHANGED_BPMN = read('test/e2e/fixtures/c8-fulfillment-changed.bpmn');
const C8_PAYMENT_C7_BPMN = read('test/e2e/fixtures/c8-payment-c7.bpmn');
const C8_PAYMENT_MIGRATED_BPMN = read('test/e2e/fixtures/c8-payment-migrated.bpmn');
const C8_PAYMENT_RISK_DMN = read('test/e2e/fixtures/c8-payment-risk.dmn');
// Camunda 7 material cut from the sandboxes (main vs c7/model-changes): one change per
// Camunda 7 properties-panel group.
const C7_ORDER_MAIN_BASE_BPMN = read('test/e2e/fixtures/c7-order-main-base.bpmn');
const C7_ORDER_MAIN_CHANGED_BPMN = read('test/e2e/fixtures/c7-order-main-changed.bpmn');
const C7_PAYMENT_BASE_BPMN = read('test/e2e/fixtures/c7-payment-base.bpmn');
const C7_PAYMENT_CHANGED_BPMN = read('test/e2e/fixtures/c7-payment-changed.bpmn');
const C7_DELIVERY_BASE_BPMN = read('test/e2e/fixtures/c7-delivery-base.bpmn');
const C7_DELIVERY_CHANGED_BPMN = read('test/e2e/fixtures/c7-delivery-changed.bpmn');
const C7_BILLING_BASE_BPMN = read('test/e2e/fixtures/c7-billing-base.bpmn');
const C7_BILLING_CHANGED_BPMN = read('test/e2e/fixtures/c7-billing-changed.bpmn');
const C7_FULFILLMENT_BASE_BPMN = read('test/e2e/fixtures/c7-fulfillment-base.bpmn');
const C7_FULFILLMENT_CHANGED_BPMN = read('test/e2e/fixtures/c7-fulfillment-changed.bpmn');
const camundaModdle = require(path.join(ROOT, 'libs/camunda-bpmn-moddle/resources/camunda.json'));
const zeebeModdle = require(path.join(ROOT, 'libs/zeebe-bpmn-moddle/resources/zeebe.json'));

// Default scenario: the MR (mr-sha) adds Task_2 'Notify' serviceTask + Flow_3
// over base (base-sha). show() renders the MR side first.
const BPMN_FIXTURES = { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': ADDED_TASK_BPMN } };

// DMN fixtures — semantic-only (no DI); dmn-js renders the decision table from
// semantics directly. base.dmn has 2 rules; added-rule.dmn adds a third.
const BASE_DMN = read('test/fixtures/base.dmn');
const ADDED_RULE_DMN = read('test/fixtures/added-rule.dmn');
const CHANGED_CELL_DMN = read('test/fixtures/dmn-cell-changed.dmn');
const CHANGED_HEADER_DMN = read('test/fixtures/changed-header.dmn');
const CHANGED_INPUT_DMN = read('test/fixtures/changed-input.dmn');
const CHANGED_OUTPUT_LABEL_DMN = read('test/fixtures/changed-output-label.dmn');
const ADDED_INPUT_COLUMN_DMN = read('test/fixtures/added-input-column.dmn');
const ADDED_OUTPUT_COLUMN_DMN = read('test/fixtures/added-output-column.dmn');
const TWO_DECISIONS_DMN = read('test/fixtures/two-decisions.dmn');
const TWO_DECISIONS_CHANGED_DMN = read('test/fixtures/two-decisions-changed.dmn');
const DMN_FIXTURES = { xmlByRef: { 'base-sha': BASE_DMN, 'mr-sha': ADDED_RULE_DMN } };

function defaultBpmnParams(overrides = {}) {
    return {
        platform: { kind: 'fake', projectUrl: 'http://localhost/p', hostUrl: 'http://localhost', projectId: '1' },
        sourceRef: 'mr-sha',
        sourceLabel: 'feature',
        targetRef: 'base-sha',
        targetLabel: 'master',
        filePath: 'diagram.bpmn',
        fileName: 'diagram.bpmn',
        camundaBpmnModdle: camundaModdle,
        zeebeBpmnModdle: zeebeModdle,
        ...overrides
    };
}

// Surface page errors and console.error in the test log (the trace also captures
// them on failure — see playwright.config.js). Call once at the top of a test.
function wireDiagnostics(page) {
    page.on('pageerror', (err) => console.log('[pageerror]', err.message));
    page.on('console', (msg) => {
        if (msg.type() === 'error') console.log('[console.error]', msg.text());
    });
}

function defaultDmnParams(overrides = {}) {
    return {
        platform: { kind: 'fake', projectUrl: 'http://localhost/p', hostUrl: 'http://localhost', projectId: '1' },
        sourceRef: 'mr-sha',
        sourceLabel: 'feature',
        targetRef: 'base-sha',
        targetLabel: 'master',
        filePath: 'decision.dmn',
        fileName: 'decision.dmn',
        ...overrides
    };
}

// beforeShow hook (run in the page): the scan's first request waits for the test.
function delayScan() {
    const original = FakePlatformClient.prototype.prChangedFiles;
    FakePlatformClient.prototype.prChangedFiles = function (...args) {
        return new Promise((resolve, reject) => {
            window.__releaseScan = () => resolve(original.apply(this, args));
            window.__failScan = () => reject(new Error('the changes cannot be listed'));
        });
    };
}

// beforeShow: an optional function run in the page after the scripts load, before show().
async function bootBpmnDiffer(page, { params = defaultBpmnParams(), fixtures = BPMN_FIXTURES, realClient = false, beforeShow } = {}) {
    await page.goto('/test/e2e/harness/differ-harness.html');

    // Load utils.js ONCE (defines loadScripts / loadFileContent). The real
    // loadScripts below re-includes utils.js, but a second load would throw
    // ("const fileCache already declared"), so neutralize that one re-load with
    // an empty data: script. Every other differ script loads fresh.
    await page.addScriptTag({ url: '/src/core/utils.js' });
    await page.evaluate(async () => {
        const getLocalUrl = (name) =>
            name === 'src/core/utils.js' ? 'data:application/javascript,' : '/' + name;
        await loadScripts(document, getLocalUrl);
    });

    if (!realClient) {
        await page.addScriptTag({ url: '/test/e2e/support/fake-platform-client.js' });
    }
    if (beforeShow) {
        await page.evaluate(beforeShow);
    }
    await page.evaluate(async ({ params, fixtures, realClient }) => {
        const client = realClient
            ? createPlatformClient(params.platform, { changeId: params.changeRequestId, headRef: params.sourceRef })
            : new FakePlatformClient(fixtures);
        // Kept on window so a spec can inspect what the differ asked the platform for.
        window.__platformClient = client;
        await new BpmnDiffer(params, client).show();
    }, { params, fixtures, realClient });
}

async function bootDmnDiffer(page, { params = defaultDmnParams(), fixtures = DMN_FIXTURES, realClient = false } = {}) {
    await page.goto('/test/e2e/harness/differ-harness.html');

    // Load utils.js ONCE (see bootBpmnDiffer for why the re-include is neutralized).
    await page.addScriptTag({ url: '/src/core/utils.js' });
    await page.evaluate(async () => {
        const getLocalUrl = (name) =>
            name === 'src/core/utils.js' ? 'data:application/javascript,' : '/' + name;
        await loadScripts(document, getLocalUrl);
    });

    if (!realClient) {
        await page.addScriptTag({ url: '/test/e2e/support/fake-platform-client.js' });
    }
    await page.evaluate(async ({ params, fixtures, realClient }) => {
        const client = realClient
            ? createPlatformClient(params.platform, { changeId: params.changeRequestId, headRef: params.sourceRef })
            : new FakePlatformClient(fixtures);
        // Kept on window so a spec can inspect what the differ asked the platform for.
        window.__platformClient = client;
        await new DmnDiffer(params, client).show();
    }, { params, fixtures, realClient });
}

module.exports = {
    ROOT, read, camundaModdle, zeebeModdle,
    BASE_BPMN, ADDED_TASK_BPMN, CALL_ACTIVITY_BPMN, CHANGED_TASK_NAME_BPMN,
    SUBPROCESS_BASE_BPMN, SUBPROCESS_CHANGED_CHILD_BPMN, CHANGED_FLOW_CONDITION_BPMN,
    CALL_ACTIVITY_IN_BASE_BPMN, CALL_ACTIVITY_IN_CHANGED_BPMN, SEARCH_MULTI_BPMN, BUSINESS_RULE_TASK_BPMN, MESSAGE_CORRELATION_BPMN, HANDLER_BADGES_BPMN, LISTENER_BADGES_BPMN, BPMN_FIXTURES,
    BASE_DMN, ADDED_RULE_DMN, CHANGED_CELL_DMN, CHANGED_HEADER_DMN,
    CHANGED_INPUT_DMN, CHANGED_OUTPUT_LABEL_DMN, ADDED_INPUT_COLUMN_DMN, ADDED_OUTPUT_COLUMN_DMN, TWO_DECISIONS_DMN, TWO_DECISIONS_CHANGED_DMN, DMN_FIXTURES,
    C8_ORDER_MAIN_BASE_BPMN, C8_ORDER_MAIN_CHANGED_BPMN, C8_PAYMENT_BASE_BPMN, C8_PAYMENT_CHANGED_BPMN,
    C8_DELIVERY_BASE_BPMN, C8_DELIVERY_CHANGED_BPMN, C8_FULFILLMENT_BASE_BPMN, C8_FULFILLMENT_CHANGED_BPMN,
    C8_PAYMENT_C7_BPMN, C8_PAYMENT_MIGRATED_BPMN, C8_PAYMENT_RISK_DMN,
    C7_ORDER_MAIN_BASE_BPMN, C7_ORDER_MAIN_CHANGED_BPMN, C7_PAYMENT_BASE_BPMN, C7_PAYMENT_CHANGED_BPMN,
    C7_DELIVERY_BASE_BPMN, C7_DELIVERY_CHANGED_BPMN, C7_BILLING_BASE_BPMN, C7_BILLING_CHANGED_BPMN,
    C7_FULFILLMENT_BASE_BPMN, C7_FULFILLMENT_CHANGED_BPMN,
    defaultBpmnParams, defaultDmnParams, delayScan,
    wireDiagnostics, bootBpmnDiffer, bootDmnDiffer
};
