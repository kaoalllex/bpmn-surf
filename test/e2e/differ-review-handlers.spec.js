'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootBpmnDiffer, defaultBpmnParams, delayScan, HANDLER_BADGES_BPMN, BASE_BPMN, ADDED_TASK_BPMN, C8_DELIVERY_BASE_BPMN
} = require('./support/boot-differ');
const { EXPECTED_DEFAULT } = require('./support/diff-colors');
const { installHandlerOpenCapture, getOpenCalls } = require('./support/handler-open-capture');

// FEAT-0040: the changed-handler scan is a second, background review analyzer. Its
// findings join the ⚠ badges, the counter and the notice; the </> badge stays as it is.
const CLASS_TASK_CHANGED = {
    changedFiles: [{ path: 'src/PrepareDelegate.kt', status: 'changed' }],
    contentByRefPath: { 'mr-sha:src/PrepareDelegate.kt': 'class PrepareDelegate' }
};
const handlerFixtures = (base, head = base) => ({
    xmlByRef: { 'base-sha': base, 'mr-sha': head }, ...CLASS_TASK_CHANGED
});
const params = (overrides = {}) => defaultBpmnParams({ changeRequestId: 42, ...overrides });

const badges = (page) => page.locator('.finding-badge');
const badgeOn = (page, id) => page.locator(`.djs-overlays[data-container-id="${id}"] .finding-badge-warning`);
const next = (page) => page.getByRole('button', { name: /^⚠ \d+$/ });
const notice = (page) => page.locator('.review-notice');
const element = (page, id) => page.locator(`svg .djs-element[data-element-id="${id}"]`);
const visual = (page, id) => element(page, id).locator('.djs-visual > rect').first();
const switchBranch = (page) => page.getByRole('button', { name: 'Switch branch' }).click();
const WARNING = 'Warning: Handler code changed in the compared changes';

function collectErrors(page) {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
    return errors;
}

test('flags a task whose handler changed, next to its handler badge', async ({ page }) => {
    const errors = collectErrors(page);
    await bootBpmnDiffer(page, { params: params(), fixtures: handlerFixtures(HANDLER_BADGES_BPMN) });

    const badge = badgeOn(page, 'ClassTask');
    await expect(badge).toHaveCount(1);
    await expect(badge).toHaveAttribute('aria-label', WARNING);
    await expect(badge.locator('.finding-tooltip')).toHaveText(WARNING);
    await expect(next(page)).toHaveText('⚠ 1');

    await installHandlerOpenCapture(page);
    const handlerBadge = page.locator('.handler-link-changed');
    await expect(handlerBadge).toBeVisible();
    await handlerBadge.click();
    await expect.poll(async () => (await getOpenCalls(page)).length).toBe(1);
    expect((await getOpenCalls(page))[0]).toMatch(/^http:\/\/localhost\/mr\/42\/diffs\?file_path=src%2FPrepareDelegate\.kt/);
    expect(errors).toEqual([]);
});

test('flags a Camunda 8 task whose job worker changed', async ({ page }) => {
    await bootBpmnDiffer(page, {
        params: params(),
        fixtures: {
            xmlByRef: { 'base-sha': C8_DELIVERY_BASE_BPMN, 'mr-sha': C8_DELIVERY_BASE_BPMN },
            changedFiles: [{ path: 'src/main/kotlin/FindItemsWorker.kt', status: 'changed' }],
            contentByRefPath: {
                'mr-sha:src/main/kotlin/FindItemsWorker.kt':
                    'class FindItemsWorker {\n    @JobWorker(type = "find-items")\n    fun findItems() {}\n}'
            }
        }
    });
    await expect(page.locator('.djs-overlays[data-container-id="FindItems"] .handler-link-changed')).toBeVisible();
    await expect(badgeOn(page, 'FindItems')).toHaveCount(1);
    await expect(badges(page)).toHaveCount(1);
});

test('hides the finding but not the handler badge at Hidden', async ({ page }) => {
    await bootBpmnDiffer(page, {
        params: params({ reviewProfile: { 'handlers.changed': { level: 'hidden' } } }),
        fixtures: handlerFixtures(HANDLER_BADGES_BPMN)
    });
    await expect(page.locator('.handler-link-changed')).toBeVisible();
    await expect(notice(page)).toContainText('hidden by your settings');
    await expect(badges(page)).toHaveCount(0);
});

test('says the handler analysis is unavailable when the scan fails', async ({ page }) => {
    const errors = collectErrors(page);
    const head = HANDLER_BADGES_BPMN.replace('name="Score the Car"', 'name="Score the car"');
    await bootBpmnDiffer(page, {
        params: params(), fixtures: handlerFixtures(HANDLER_BADGES_BPMN, head), beforeShow: delayScan
    });
    await expect(visual(page, 'ExternalTask')).toHaveCSS('fill', EXPECTED_DEFAULT.minorFill);

    await page.evaluate(() => window.__failScan());
    await expect(notice(page)).toContainText('Handler analysis unavailable');
    await expect(visual(page, 'ExternalTask')).toHaveCSS('fill', EXPECTED_DEFAULT.minorFill);
    await expect(element(page, 'ClassTask')).toBeVisible();
    await expect(badges(page)).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('concludes nothing until the scan resolves', async ({ page }) => {
    await bootBpmnDiffer(page, {
        params: params(), fixtures: handlerFixtures(HANDLER_BADGES_BPMN), beforeShow: delayScan
    });
    await expect(element(page, 'ClassTask')).toBeVisible();
    await expect(notice(page)).toHaveText('Handler analysis in progress…');

    await page.evaluate(() => window.__releaseScan());
    await expect(badgeOn(page, 'ClassTask')).toHaveCount(1);
    await expect(notice(page)).toBeHidden();
});

test('repaints in place when the scan resolves', async ({ page }) => {
    const errors = collectErrors(page);
    await bootBpmnDiffer(page, {
        params: params(), fixtures: handlerFixtures(HANDLER_BADGES_BPMN), beforeShow: delayScan
    });
    await element(page, 'ClassTask').click();
    const viewport = page.locator('.djs-container svg g.viewport').first();
    const fitted = await viewport.getAttribute('transform');
    await page.locator('.djs-container').first().hover();
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -300);
    await page.keyboard.up('Control');
    await expect.poll(() => viewport.getAttribute('transform')).not.toBe(fitted);
    const zoomed = await viewport.getAttribute('transform');
    await expect(badges(page)).toHaveCount(0);

    await page.evaluate(() => window.__releaseScan());
    await expect(badgeOn(page, 'ClassTask')).toHaveCount(1);
    await expect(next(page)).toHaveText('⚠ 1');
    await expect(viewport).toHaveAttribute('transform', zoomed);
    await expect(page.locator('svg .djs-element.selected')).toHaveAttribute('data-element-id', 'ClassTask');
    expect(errors).toEqual([]);
});

test('a handler result during a side switch lands on the side shown last', async ({ page }) => {
    const errors = collectErrors(page);
    // Task_2 exists only in the base: its finding belongs to the base side alone.
    const base = ADDED_TASK_BPMN.replace('camunda:delegateExpression="${notifier}"', 'camunda:class="com.example.PrepareDelegate"');
    await bootBpmnDiffer(page, {
        params: params({ reviewProfile: { 'routing.flow-added': { enabled: false } } }), fixtures: handlerFixtures(base, BASE_BPMN), beforeShow: delayScan
    });
    await expect(element(page, 'Task_1')).toBeVisible();

    await switchBranch(page);
    await page.evaluate(() => window.__releaseScan());
    await expect(element(page, 'Task_2')).toBeVisible();
    await expect(badgeOn(page, 'Task_2')).toHaveCount(1);
    await expect(badges(page)).toHaveCount(1);

    await switchBranch(page);
    await expect(element(page, 'Task_2')).toHaveCount(0);
    await expect(badges(page)).toHaveCount(0);
    await expect(next(page)).toHaveText('⚠ 1');
    expect(errors).toEqual([]);
});

test('a handler result on a side without the diagram repaints nothing', async ({ page }) => {
    const errors = collectErrors(page);
    await bootBpmnDiffer(page, {
        params: params(),
        fixtures: { xmlByRef: { 'base-sha': HANDLER_BADGES_BPMN }, ...CLASS_TASK_CHANGED },
        beforeShow: delayScan
    });
    await expect(element(page, 'ClassTask')).toBeVisible();
    await switchBranch(page);
    await expect(page.locator('svg .djs-element[data-element-id]')).toHaveCount(0);

    await page.evaluate(() => window.__releaseScan());
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
    await expect(page.locator('svg .djs-element[data-element-id]')).toHaveCount(0);
    await expect(badges(page)).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('adds no flag inside the editor', async ({ page }) => {
    const errors = collectErrors(page);
    await bootBpmnDiffer(page, {
        params: params({ mode: 'edit', editSide: 'source' }), fixtures: handlerFixtures(HANDLER_BADGES_BPMN)
    });
    await expect(page.locator('.handler-link-changed')).toBeVisible();
    await expect(badges(page)).toHaveCount(0);
    await expect(page.locator('.review-navigator')).toHaveCount(0);
    expect(errors).toEqual([]);
});
