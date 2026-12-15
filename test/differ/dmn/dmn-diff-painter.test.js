'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope, fixture } = require('#scope');

const { DIFF_COLOR_SCHEMES } = createScope();

// DmnDiffPainter works on the realm's global document,
// so each test gets a fresh scope with the dmn-js table markup.
function createPaintedScope() {
    const scope = createScope();
    scope.document.body.innerHTML = fixture('dmn-table.html');
    return scope;
}

// element.style normalizes colors (hex -> rgb), so compare against
// the same color assigned to a scratch element
function colorOf(document, hex) {
    const el = document.createElement('div');
    el.style.backgroundColor = hex;
    return el.style.backgroundColor;
}

const emptyDiff = {
    headerDiffSelectors: [],
    missingInputIds: [],
    changedInputIds: [],
    missingOutputLabels: [],
    changedOutputLabels: [],
    missingRuleIds: [],
    changedRuleIdToDiffsMap: new Map()
};

describe('DmnDiffPainter.paint', () => {
    it('paints nothing for an empty diff', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(emptyDiff, DiffType.ADD);
        for (const el of document.querySelectorAll('*')) {
            assert.equal(el.style.backgroundColor, '');
        }
    });

    it('paints header diffs with the CHANGE color', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(
            { ...emptyDiff, headerDiffSelectors: ['div.decision-table-name', 'span.hit-policy-value'] },
            DiffType.ADD
        );
        const changeColor = colorOf(document, '#8888ff');
        assert.equal(document.querySelector('div.decision-table-name').style.backgroundColor, changeColor);
        assert.equal(document.querySelector('span.hit-policy-value').style.backgroundColor, changeColor);
    });

    it('paints missing input with the given diff type and changed input with CHANGE', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(
            { ...emptyDiff, missingInputIds: ['Input_1'] },
            DiffType.REMOVE
        );
        const inputCell = document.querySelector('.input-cell[data-col-id="Input_1"]');
        assert.equal(inputCell.style.backgroundColor, colorOf(document, '#ff8888'));

        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint({ ...emptyDiff, changedInputIds: ['Input_1'] }, DiffType.ADD);
        assert.equal(inputCell.style.backgroundColor, colorOf(document, '#8888ff'));
    });

    it('paints an output header by its position, not its label', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        // a second output with the same label; dmn-js gives the header cells no id
        document.querySelector('th.output-cell').insertAdjacentHTML('afterend',
            '<th class="output-cell"><span class="output-label">Discount</span></th>');
        const outputIds = ['Output_1', 'Output_2'];
        const [first, second] = document.querySelectorAll('th.output-cell');
        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(
            { ...emptyDiff, changedOutputLabels: ['Discount'], changedOutputIds: ['Output_2'], outputIds },
            DiffType.ADD
        );
        assert.equal(second.style.backgroundColor, colorOf(document, '#8888ff'));
        assert.equal(first.style.backgroundColor, '');

        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(
            { ...emptyDiff, missingOutputLabels: ['Discount'], missingOutputIds: ['Output_2'], outputIds },
            DiffType.REMOVE
        );
        assert.equal(second.style.backgroundColor, colorOf(document, '#ff8888'));
        assert.equal(first.style.backgroundColor, '');
    });

    it('paints the whole row of a missing rule', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(
            { ...emptyDiff, missingRuleIds: ['Rule_2'] },
            DiffType.ADD
        );
        const ruleRow = document.querySelector('.rule-index[data-row-id="Rule_2"]').parentElement;
        assert.equal(ruleRow.style.backgroundColor, colorOf(document, '#88ff88'));
    });

    it('paints changed rule cells: entry by data-element-id, description as annotation cell', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(
            {
                ...emptyDiff,
                changedRuleIdToDiffsMap: new Map([
                    ['Rule_1', ['UnaryTests_1']],
                    ['Rule_2', ['description']]
                ])
            },
            DiffType.ADD
        );
        const changeColor = colorOf(document, '#8888ff');
        assert.equal(
            document.querySelector('[data-element-id="UnaryTests_1"]').style.backgroundColor,
            changeColor
        );
        const rule2Row = document.querySelector('.rule-index[data-row-id="Rule_2"]').parentElement;
        assert.equal(rule2Row.querySelector('.cell.annotation').style.backgroundColor, changeColor);
    });

    it('paints an annotationEntry change on the annotation cell', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(
            { ...emptyDiff, changedRuleIdToDiffsMap: new Map([['Rule_1', ['annotationEntry']]]) },
            DiffType.ADD
        );
        const annotationOf = id => document.querySelector(`.rule-index[data-row-id="${id}"]`)
            .parentElement.querySelector('.cell.annotation');
        assert.equal(annotationOf('Rule_1').style.backgroundColor, colorOf(document, '#8888ff'));
        assert.equal(annotationOf('Rule_2').style.backgroundColor, '');
    });

    it('paints diff produced by DmnXmlComparator on fixtures', () => {
        const scope = createPaintedScope();
        const { DmnXmlComparator, DmnDiffPainter, DiffType, document } = scope;
        const diff = new DmnXmlComparator().compare(fixture('changed-rule.dmn'), fixture('base.dmn'));
        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(diff, DiffType.ADD);
        assert.equal(
            document.querySelector('[data-element-id="UnaryTests_1"]').style.backgroundColor,
            colorOf(document, '#8888ff')
        );
    });
});

describe('DmnDiffPainter levels and reveal', () => {
    it('paints a minor cell in the minor fill', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(
            { ...emptyDiff, changedInputIds: ['Input_1'] }, DiffType.ADD, () => 'minor');
        assert.equal(document.querySelector('.input-cell[data-col-id="Input_1"]').style.backgroundColor,
            colorOf(document, DIFF_COLOR_SCHEMES.default.categories.minor.fill));
    });

    it('leaves a hidden change unpainted', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        new DmnDiffPainter(DIFF_COLOR_SCHEMES.default).paint(
            { ...emptyDiff, changedInputIds: ['Input_1'], missingRuleIds: ['Rule_2'],
                changedRuleIdToDiffsMap: new Map([['Rule_1', ['UnaryTests_1']]]) },
            DiffType.REMOVE, () => null);
        assert.equal(document.querySelector('.input-cell[data-col-id="Input_1"]').style.backgroundColor, '');
        assert.equal(document.querySelector('[data-element-id="UnaryTests_1"]').style.backgroundColor, '');
        // a missing rule keeps its direction colour whatever the level says
        assert.equal(document.querySelector('.rule-index[data-row-id="Rule_2"]').parentElement.style.backgroundColor,
            colorOf(document, DIFF_COLOR_SCHEMES.default.categories.removed.fill));
    });

    it('reveals the hit-policy cell for a table finding', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        const painter = new DmnDiffPainter(DIFF_COLOR_SCHEMES.default);
        painter.paint({ ...emptyDiff, changes: [{ elementId: 'Table_1', elementType: 'decisionTable' }] }, DiffType.ADD);
        assert.equal(painter.reveal('Table_1'), true);
        assert.ok(document.querySelector('.hit-policy').classList.contains('review-reveal'));
        assert.equal(painter.reveal('Nothing'), false);
    });

    it('reveals a rule row and a column header', () => {
        const { DmnDiffPainter, DiffType, document } = createPaintedScope();
        const painter = new DmnDiffPainter(DIFF_COLOR_SCHEMES.default);
        painter.paint({ ...emptyDiff, changes: [
            { elementId: 'Rule_2', elementType: 'rule' }, { elementId: 'Input_1', elementType: 'input' }] }, DiffType.ADD);
        assert.equal(painter.reveal('Rule_2'), true);
        assert.ok(document.querySelector('.rule-index[data-row-id="Rule_2"]').parentElement.classList.contains('review-reveal'));
        assert.equal(painter.reveal('Input_1'), true);
        assert.equal(document.querySelectorAll('.review-reveal').length, 1);
    });
});
