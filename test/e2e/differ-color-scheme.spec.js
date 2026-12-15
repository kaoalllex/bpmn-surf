'use strict';

const { test, expect } = require('@playwright/test');
const {
    bootBpmnDiffer: bootWithParams, wireDiagnostics, defaultBpmnParams, BASE_BPMN, ADDED_TASK_BPMN, CHANGED_TASK_NAME_BPMN,
    CHANGED_FLOW_CONDITION_BPMN, SUBPROCESS_BASE_BPMN, SUBPROCESS_CHANGED_CHILD_BPMN,
    C8_ORDER_MAIN_BASE_BPMN, C8_ORDER_MAIN_CHANGED_BPMN, HANDLER_BADGES_BPMN,
    CALL_ACTIVITY_IN_BASE_BPMN, CALL_ACTIVITY_IN_CHANGED_BPMN
} = require('./support/boot-differ');
const { EXPECTED_DEFAULT, expectedFrom, expectedFor, hexOf, rgb, luminanceOfCss } = require('./support/diff-colors');

// The computed diff colours of the Default scheme, pinned as literals so that the
// refactor into one table (FEAT-0039) changes nothing visible. Each probe takes the
// expected set, so the other schemes can run the same probes.

// The scheme the running test boots the differ with; every probe boots through here.
let activeScheme = 'default';
const bootBpmnDiffer = (page, options = {}) => bootWithParams(page, {
    ...options,
    params: { ...(options.params ?? defaultBpmnParams()), colorScheme: activeScheme }
});

const element = (page, id) => page.locator(`svg .djs-element[data-element-id="${id}"]`);
const visual = (page, id) => element(page, id).locator('.djs-visual > rect').first();
const groupHeader = (page, name) => page.locator('.bio-properties-panel-group-header', { hasText: name });
const entryHeader = (page, text) => page.locator('.bio-properties-panel-collapsible-entry-header', {
    has: page.getByText(text, { exact: true })
});
const swapped = { xmlByRef: { 'base-sha': ADDED_TASK_BPMN, 'mr-sha': BASE_BPMN } };

function replaceOnce(xml, oldString, newString) {
    if (xml.split(oldString).length !== 2) {
        throw new Error(`the fixture must contain the anchor exactly once: ${oldString}`);
    }
    return xml.replace(oldString, newString);
}

// The text colour of a painted surface must be at most as light as expected.<c>Text.
async function expectTextNoLighter(locator, expectedText) {
    const color = await locator.first().evaluate((el) => getComputedStyle(el).color);
    expect(luminanceOfCss(color)).toBeLessThanOrEqual(luminanceOfCss(expectedText) + 1e-6);
}

async function probeAddedOnMrSide(page, expected) {
    await bootBpmnDiffer(page);
    await expect(visual(page, 'Task_2')).toHaveCSS('fill', expected.addedFill);
    await expect(element(page, 'Task_2').locator('.djs-visual text').first()).toHaveCSS('fill', expected.addedText);
    await expect(element(page, 'Flow_3').locator('.djs-visual > path')).toHaveCSS('stroke', expected.addedStroke);

    await page.getByRole('button', { name: 'Show changes' }).click();
    const badge = page.locator('table.changes-table tbody tr', { hasText: 'Task_2' }).locator('.changes-table-badge');
    await expect(badge).toHaveCSS('background-color', expected.addedFill);
    await expectTextNoLighter(badge, expected.addedText);
}

async function probeOutline(page, expected) {
    await bootBpmnDiffer(page);
    const task = element(page, 'Task_2');
    await page.getByTitle('Turn diff highlight on').click();
    const outline = task.locator('.djs-outline');
    await expect(task).toHaveClass(/(^|\s)highlight-diff-pulse(\s|$)/);
    await expect(outline).toHaveCSS('filter', new RegExp(expected.outlineGlow.replace(/[()]/g, '\\$&')));
    await expect(task).toHaveClass(/(^|\s)highlight-diff(\s|$)/, { timeout: 3000 });
    await expect(outline).toHaveCSS('stroke', expected.outlineStroke);

    await page.getByTitle('Turn diff highlight off').click();
    await page.getByRole('button', { name: 'Show changes' }).click();
    await page.locator('table.changes-table tbody tr', { hasText: 'Task_2' }).click();
    await expect(task).toHaveClass(/(^|\s)highlight-diff-big(\s|$)/);
    await expect(task.locator('.djs-outline')).toHaveCSS('stroke', expected.outlineStroke);
}

async function probeRemovedOnTargetSide(page, expected) {
    await bootBpmnDiffer(page, { fixtures: swapped });
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(visual(page, 'Task_2')).toHaveCSS('fill', expected.removedFill);
    await expect(element(page, 'Flow_3').locator('.djs-visual > path')).toHaveCSS('stroke', expected.removedStroke);
    await page.getByRole('button', { name: 'Show changes' }).click();
    await expect(page.locator('table.changes-table tbody tr', { hasText: 'Task_2' }).locator('.changes-table-badge'))
        .toHaveCSS('background-color', expected.removedFill);
}

// A rename is Minor by default (FEAT-0040); the probes whose subject is the Changed colour keep it at Normal.
const RENAME_AT_NORMAL = { labels: { level: 'normal' } };

async function probeChangedShapeAndPanel(page, expected) {
    await bootBpmnDiffer(page, { params: defaultBpmnParams({ reviewProfile: RENAME_AT_NORMAL }), fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': CHANGED_TASK_NAME_BPMN } } });
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', expected.changedFill);
    await element(page, 'Task_1').click();
    const header = groupHeader(page, 'General');
    await expect(header).toHaveCSS('background-color', expected.changedFill);
    await expectTextNoLighter(header.locator('.bio-properties-panel-group-header-title'), expected.changedText);
    await expectTextNoLighter(page.locator('.bio-properties-panel-header-type'), expected.changedText);

    // The target side of Switch branch shows the same change in the same colour.
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(groupHeader(page, 'General')).toHaveCSS('background-color', expected.changedFill);
    await expect(visual(page, 'Task_1')).toHaveCSS('fill', expected.changedFill);
}

async function probePanelListEntries(page, expected) {
    await bootBpmnDiffer(page, {
        fixtures: { xmlByRef: { 'base-sha': CALL_ACTIVITY_IN_BASE_BPMN, 'mr-sha': CALL_ACTIVITY_IN_CHANGED_BPMN } }
    });
    await element(page, 'CallActivity_1').click();
    await expect(groupHeader(page, 'In mappings')).toHaveCSS('background-color', expected.changedFill);
    await expect(entryHeader(page, 'varIn')).toHaveCSS('background-color', expected.changedFill);
    await expectTextNoLighter(entryHeader(page, 'varIn').locator('.bio-properties-panel-collapsible-entry-header-title'),
        expected.changedText);
    await expect(entryHeader(page, 'newVar')).toHaveCSS('background-color', expected.addedFill);
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(entryHeader(page, 'oldVar')).toHaveCSS('background-color', expected.removedFill);
}

async function probeConditionLines(page, expected) {
    await bootBpmnDiffer(page, {
        fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': CHANGED_FLOW_CONDITION_BPMN } }
    });
    await element(page, 'Flow_2').locator('.djs-hit').click({ force: true });
    const line = page.locator('div.properties-condition div', { hasText: 'approved' });
    await expect(line).toHaveCSS('background-color', expected.addedFill);
    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(page.locator('div.properties-condition div', { hasText: 'approved' }))
        .toHaveCSS('background-color', expected.removedFill);
}

async function probeSubprocessRing(page, expected) {
    await bootBpmnDiffer(page, {
        fixtures: { xmlByRef: { 'base-sha': SUBPROCESS_BASE_BPMN, 'mr-sha': SUBPROCESS_CHANGED_CHILD_BPMN } }
    });
    await expect(visual(page, 'SubProcess_1')).toHaveCSS('stroke', expected.changedStroke);
    await page.getByRole('button', { name: 'Show changes' }).click();
    const badge = page.locator('table.changes-table tbody tr', { hasText: 'CollapsedSub_1' }).locator('.changes-table-badge');
    await expect(badge).toHaveAttribute('title', 'changed inside');
    await expect(badge).toHaveCSS('box-shadow', new RegExp(expected.changedStroke.replace(/[()]/g, '\\$&')));
}

// A subprocess changed itself and inside: the fill's own label colour, not the container stroke's.
async function probeFilledSubprocessLabel(page, expected) {
    const head = SUBPROCESS_CHANGED_CHILD_BPMN.replace('name="Sign UZ"', 'name="Sign UZ v2"');
    expect(head).not.toBe(SUBPROCESS_CHANGED_CHILD_BPMN);
    const label = element(page, 'CollapsedSub_1').locator('.djs-visual text').first();
    const fixtures = { xmlByRef: { 'base-sha': SUBPROCESS_BASE_BPMN, 'mr-sha': head } };
    await bootBpmnDiffer(page, { fixtures });
    await expect(visual(page, 'CollapsedSub_1')).toHaveCSS('fill', expected.minorFill);
    await expect(visual(page, 'CollapsedSub_1')).toHaveCSS('stroke', expected.changedStroke);
    await expect(label).toHaveCSS('fill', expected.minorText);

    await bootBpmnDiffer(page, { fixtures, params: defaultBpmnParams({ reviewProfile: { labels: { level: 'normal' } } }) });
    await expect(visual(page, 'CollapsedSub_1')).toHaveCSS('fill', expected.changedFill);
    await expect(visual(page, 'CollapsedSub_1')).toHaveCSS('stroke', expected.changedStroke);
    await expect(label).toHaveCSS('fill', expected.changedText);
}

async function probeC8Pool(page, expected) {
    await bootBpmnDiffer(page, {
        fixtures: { xmlByRef: { 'base-sha': C8_ORDER_MAIN_BASE_BPMN, 'mr-sha': C8_ORDER_MAIN_CHANGED_BPMN } }
    });
    await expect(visual(page, 'Participant_Order')).toHaveCSS('stroke', expected.changedStroke);
    await expect(visual(page, 'Participant_Order')).toHaveCSS('stroke-width', '4px');

    await page.getByRole('button', { name: 'Switch branch' }).click();
    await expect(visual(page, 'Participant_Order')).toHaveCSS('stroke', expected.changedStroke);
    await expect(visual(page, 'Participant_Order')).toHaveCSS('stroke-width', '4px');
}

async function probeTextAnnotation(page, expected) {
    const annotation = '<bpmn:textAnnotation id="Note_1"><bpmn:text>note</bpmn:text></bpmn:textAnnotation>';
    const shape = '<bpmndi:BPMNShape id="Note_1_di" bpmnElement="Note_1"><dc:Bounds x="300" y="20" width="100" height="30" /></bpmndi:BPMNShape>';
    const xml = replaceOnce(replaceOnce(BASE_BPMN, '  </bpmn:process>', `    ${annotation}\n  </bpmn:process>`),
        '</bpmndi:BPMNPlane>', `${shape}</bpmndi:BPMNPlane>`);
    await bootBpmnDiffer(page, { fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': xml } } });
    await expect(visual(page, 'Note_1')).toHaveCSS('fill', expected.addedFill);
}

async function probeHandlerBadges(page, expected) {
    await bootBpmnDiffer(page, {
        params: defaultBpmnParams({ changeRequestId: 42 }),
        fixtures: {
            xmlByRef: { 'mr-sha': HANDLER_BADGES_BPMN, 'base-sha': HANDLER_BADGES_BPMN },
            changedFiles: [
                { path: 'src/ScoreCarTask.kt', status: 'added' },
                { path: 'src/PrepareDelegate.kt', status: 'changed' },
                { path: 'src/NotifyDelegate.kt', status: 'removed' }
            ],
            contentByRefPath: {
                'mr-sha:src/ScoreCarTask.kt': '@ExternalTaskSubscription("scoreCar")\nclass ScoreCarTask',
                'mr-sha:src/PrepareDelegate.kt': 'class PrepareDelegate',
                'base-sha:src/NotifyDelegate.kt': 'class NotifyDelegate'
            }
        }
    });
    for (const c of ['added', 'changed', 'removed']) {
        const badge = page.locator(`.handler-link-${c}`);
        await expect(badge).toBeVisible();
        await expect(badge).toHaveCSS('background-color', expected[`${c}Fill`]);
        await expect(badge).toHaveCSS('border-color', expected[`${c}BadgeBorder`]);
        await expectTextNoLighter(badge, expected[`${c}Text`]);
        await badge.hover();
        await expect(badge).toHaveCSS('background-color', expected[`${c}BadgeHover`]);
    }
}

async function downloadedXml(page) {
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTitle('Download the edited .bpmn').click()
    ]);
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
}

async function probeEditMode(page, expected, editSide) {
    const params = defaultBpmnParams({ mode: 'edit', editSide });
    const fixtures = editSide === 'source' ? undefined : swapped;
    const c = editSide === 'source' ? 'added' : 'removed';
    await bootBpmnDiffer(page, fixtures ? { params, fixtures } : { params });
    const task = element(page, 'Task_2');
    await expect(task).toHaveClass(new RegExp(`edit-diff-${c}`), { timeout: 5000 });
    await expect(task.locator('.djs-visual > :first-child')).toHaveCSS('fill', expected[`${c}Fill`]);
    const flow = element(page, 'Flow_3');
    await expect(flow.locator('.djs-visual > path')).toHaveCSS('stroke', expected[`${c}Stroke`]);
    await expect(flow.locator('.djs-visual marker path')).toHaveCSS('fill', expected[`${c}Stroke`]);

    // A shape the user did not recolour carries the diff fill in the download, in both namespaces.
    if (editSide === 'source') {
        const fill = hexOf(expected.addedFill);
        const xml = await downloadedXml(page);
        expect(xml).toMatch(new RegExp(`bpmnElement="Task_2"[^>]*color:background-color="${fill}"`));
        expect(xml).toMatch(new RegExp(`bpmnElement="Task_2"[^>]*bioc:fill="${fill}"`));
    }

    // An explicitly coloured element keeps its fill and gets the dashed outline.
    await task.click();
    await page.getByTitle('Colour the selection red').click();
    await expect(task).toHaveClass(/edit-diff-outline/);
    await expect(task.locator('.djs-outline')).toHaveCSS('stroke', expected[`${c}Stroke`]);

    if (editSide === 'source') {
        const xml = await downloadedXml(page);
        expect(xml).toContain('#ffcdd2');
        const stroke = hexOf(expected.addedStroke);
        expect(xml).toMatch(new RegExp(`bpmnElement="Flow_3"[^>]*color:border-color="${stroke}"`));
        expect(xml).toMatch(new RegExp(`bpmnElement="Flow_3"[^>]*bioc:stroke="${stroke}"`));
    }
}

async function probeEditChangedAndPool(page, expected, editSide) {
    await bootBpmnDiffer(page, {
        params: defaultBpmnParams({ mode: 'edit', editSide }),
        fixtures: { xmlByRef: { 'base-sha': C8_ORDER_MAIN_BASE_BPMN, 'mr-sha': C8_ORDER_MAIN_CHANGED_BPMN } }
    });
    await expect(visual(page, 'Participant_Order')).toHaveCSS('stroke', expected.changedStroke, { timeout: 5000 });
    await expect(visual(page, 'Participant_Order')).toHaveCSS('stroke-width', '4px');
}

async function probeEditChangedFill(page, expected, editSide) {
    await bootBpmnDiffer(page, {
        params: defaultBpmnParams({ mode: 'edit', editSide, reviewProfile: RENAME_AT_NORMAL }),
        fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': CHANGED_TASK_NAME_BPMN } }
    });
    await expect(element(page, 'Task_1')).toHaveClass(/edit-diff-changed/, { timeout: 5000 });
    await expect(element(page, 'Task_1').locator('.djs-visual > :first-child')).toHaveCSS('fill', expected.changedFill);
    await element(page, 'Task_1').click();
    await page.getByTitle('Colour the selection red').click();
    await expect(element(page, 'Task_1').locator('.djs-outline')).toHaveCSS('stroke', expected.changedStroke);
}

async function probeEditDownloadHex(page, expected) {
    await bootBpmnDiffer(page, {
        params: defaultBpmnParams({ mode: 'edit', editSide: 'source' }),
        fixtures: { xmlByRef: { 'base-sha': C8_ORDER_MAIN_BASE_BPMN, 'mr-sha': C8_ORDER_MAIN_CHANGED_BPMN } }
    });
    await expect(visual(page, 'Participant_Order')).toHaveCSS('stroke-width', '4px', { timeout: 5000 });
    const xml = await downloadedXml(page);
    expect(xml).toMatch(new RegExp(`id="Participant_Order_di"[^>]*color:border-color="${hexOf(expected.changedStroke)}"`));
}

const probes = {
    'added elements on the MR side': probeAddedOnMrSide,
    'the diff highlight outline': probeOutline,
    'removed elements on the target side': probeRemovedOnTargetSide,
    'a changed shape and the properties panel': probeChangedShapeAndPanel,
    'properties panel list entries': probePanelListEntries,
    'condition lines': probeConditionLines,
    'a subprocess with changes inside': probeSubprocessRing,
    'a filled subprocess with changes inside': probeFilledSubprocessLabel,
    'a Camunda 8 pool': probeC8Pool,
    'an added text annotation': probeTextAnnotation,
    'changed-handler badges': probeHandlerBadges
};

const SCHEMES = ['default', 'blue-orange', 'high-contrast'];

for (const scheme of SCHEMES) {
    test.describe(`${scheme} colour scheme`, () => {
        test.beforeEach(() => { activeScheme = scheme; });

        for (const [name, probe] of Object.entries(probes)) {
            test(`pins the computed colours of ${name}`, async ({ page }) => {
                wireDiagnostics(page);
                await probe(page, await expectedFor(page, scheme));
            });
        }

        for (const editSide of ['source', 'target']) {
            test(`pins the edit-mode colours, edit side ${editSide}`, async ({ page }) => {
                wireDiagnostics(page);
                await probeEditMode(page, await expectedFor(page, scheme), editSide);
            });
            test(`pins the edit-mode changed colours, edit side ${editSide}`, async ({ page }) => {
                wireDiagnostics(page);
                await probeEditChangedFill(page, await expectedFor(page, scheme), editSide);
            });
            test(`pins the edit-mode pool stroke, edit side ${editSide}`, async ({ page }) => {
                wireDiagnostics(page);
                await probeEditChangedAndPool(page, await expectedFor(page, scheme), editSide);
            });
        }

        test('paints a rename in the minor colour in every scheme', async ({ page }) => {
            wireDiagnostics(page);
            const expected = await expectedFor(page, scheme);
            if (scheme === 'default') {
                expect(expected.minorFill).toBe('rgb(180, 180, 209)');
            }
            await bootBpmnDiffer(page, {
                fixtures: { xmlByRef: { 'base-sha': BASE_BPMN, 'mr-sha': CHANGED_TASK_NAME_BPMN } }
            });
            await expect(visual(page, 'Task_1')).toHaveCSS('fill', expected.minorFill);
            await element(page, 'Task_1').click();
            await expect(groupHeader(page, 'General')).toHaveCSS('background-color', expected.minorFill);
        });

        test('pins the colours written into the downloaded file', async ({ page }) => {
            wireDiagnostics(page);
            await probeEditDownloadHex(page, await expectedFor(page, scheme));
        });
    });
}

test('the Default table matches the pinned Default literals', async ({ page }) => {
    await page.goto('/test/e2e/harness/differ-harness.html');
    await page.addScriptTag({ url: '/src/core/diff-color-schemes.js' });
    expect(expectedFrom(await page.evaluate(() => DIFF_COLOR_SCHEMES.default))).toEqual(EXPECTED_DEFAULT);
});

test.describe('Blue / Orange: what the scheme leaves alone', () => {
    test.beforeEach(() => { activeScheme = 'blue-orange'; });

    test('the branch label keeps its fixed colours', async ({ page }) => {
        wireDiagnostics(page);
        await bootBpmnDiffer(page);
        await expect(page.locator('span', { hasText: 'Changed · feature' })).toHaveCSS('color', 'rgb(0, 0, 139)');
        await page.getByRole('button', { name: 'Switch branch' }).click();
        await expect(page.locator('span', { hasText: 'Original · master' })).toHaveCSS('color', 'rgb(139, 0, 0)');
    });

    test('the swatches and an explicitly coloured element keep their own colours in edit mode', async ({ page }) => {
        wireDiagnostics(page);
        const blueOrange = await expectedFor(page, 'blue-orange');
        const swatchColours = async (scheme) => {
            activeScheme = scheme;
            await bootBpmnDiffer(page, { params: defaultBpmnParams({ mode: 'edit', editSide: 'source' }) });
            return page.locator('.edit-color-swatch').evaluateAll(
                els => els.map(el => getComputedStyle(el).backgroundColor));
        };
        const underDefault = await swatchColours('default');
        expect(underDefault).toHaveLength(6);
        expect(await swatchColours('blue-orange')).toEqual(underDefault);

        const task = element(page, 'Task_2');
        await expect(task).toHaveClass(/edit-diff-added/, { timeout: 5000 });
        await task.click();
        await page.getByTitle('Colour the selection red').click();
        await expect(task).toHaveClass(/edit-diff-outline/);
        await expect(task.locator('.djs-visual > :first-child')).toHaveCSS('fill', rgb('#ffcdd2'));
        await expect(task.locator('.djs-outline')).toHaveCSS('stroke', blueOrange.addedStroke);
    });
});
