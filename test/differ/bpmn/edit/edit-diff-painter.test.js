'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createScope } = require('#scope');

const { EditDiffPainter, EditColorResolver, DiffType } = createScope();

// A canvas double that records the marker calls, mirroring diagram-js' API.
function fakeCanvas() {
    const markers = new Map();
    return {
        markers,
        addMarker(element, marker) {
            const id = element.id;
            if (!markers.has(id)) markers.set(id, new Set());
            markers.get(id).add(marker);
        },
        removeMarker(element, marker) {
            const set = markers.get(element.id);
            if (set) set.delete(marker);
        }
    };
}

const fakeRegistry = (ids) => ({
    get: (id) => (ids.includes(id) ? { id } : undefined)
});

describe('EditDiffPainter', () => {
    it('marks added and changed elements with their own classes', () => {
        const canvas = fakeCanvas();
        const painter = new EditDiffPainter(canvas, fakeRegistry(['A', 'B']));
        painter.paint(EditColorResolver.resolve([
            { ids: ['A'], diffType: DiffType.ADD },
            { ids: ['B'], diffType: DiffType.CHANGE }
        ]));
        assert.deepEqual([...canvas.markers.get('A')], ['edit-diff-added']);
        assert.deepEqual([...canvas.markers.get('B')], ['edit-diff-changed']);
    });

    it('marks a minor element with edit-diff-minor', () => {
        const canvas = fakeCanvas();
        const painter = new EditDiffPainter(canvas, fakeRegistry(['A']));
        painter.paint(EditColorResolver.resolve([{ ids: ['A'], diffType: DiffType.MINOR }]));
        assert.deepEqual([...canvas.markers.get('A')], ['edit-diff-minor']);
    });

    it('strokes a subprocess that only contains a change, without the fill marker', () => {
        const canvas = fakeCanvas();
        const painter = new EditDiffPainter(canvas, fakeRegistry(['Sub']));
        painter.paint(EditColorResolver.resolve([
            { ids: ['Sub'], diffType: DiffType.CHANGE, strokeOnly: true }
        ]));
        assert.deepEqual([...canvas.markers.get('Sub')], ['edit-diff-changed-stroke']);
    });

    it('strokes a pool or lane in any diff colour, with the thick-border marker', () => {
        const canvas = fakeCanvas();
        const types = { Pool: 'bpmn:Participant', Lane: 'bpmn:Lane' };
        const painter = new EditDiffPainter(canvas, { get: (id) => ({ id, type: types[id] }) });
        painter.paint(EditColorResolver.resolve([
            { ids: ['Pool'], diffType: DiffType.CHANGE },
            { ids: ['Lane'], diffType: DiffType.REMOVE }
        ]));
        assert.deepEqual([...canvas.markers.get('Pool')], ['edit-diff-changed-stroke', 'diff-stroked-shape']);
        assert.deepEqual([...canvas.markers.get('Lane')], ['edit-diff-removed-stroke', 'diff-stroked-shape']);
    });

    it('adds the outline modifier for an explicitly coloured element', () => {
        const canvas = fakeCanvas();
        const painter = new EditDiffPainter(canvas, fakeRegistry(['A']));
        painter.paint(EditColorResolver.resolve(
            [{ ids: ['A'], diffType: DiffType.ADD }], new Set(['A'])));
        assert.deepEqual(
            [...canvas.markers.get('A')].sort(), ['edit-diff-added', 'edit-diff-outline']);
    });

    it('removes the previous markers on repaint', () => {
        const canvas = fakeCanvas();
        const painter = new EditDiffPainter(canvas, fakeRegistry(['A']));
        painter.paint(EditColorResolver.resolve([{ ids: ['A'], diffType: DiffType.ADD }]));
        painter.paint(EditColorResolver.resolve([{ ids: ['A'], diffType: DiffType.CHANGE }]));
        assert.deepEqual([...canvas.markers.get('A')], ['edit-diff-changed']);
    });

    it('clears everything when painting an empty map (the toggle went off)', () => {
        const canvas = fakeCanvas();
        const painter = new EditDiffPainter(canvas, fakeRegistry(['A']));
        painter.paint(EditColorResolver.resolve([{ ids: ['A'], diffType: DiffType.ADD }]));
        painter.paint(new Map());
        assert.equal(canvas.markers.get('A').size, 0);
    });

    it('skips ids that are no longer in the registry', () => {
        // An element deleted between the recompute and the paint.
        const canvas = fakeCanvas();
        const painter = new EditDiffPainter(canvas, fakeRegistry([]));
        painter.paint(EditColorResolver.resolve([{ ids: ['Gone'], diffType: DiffType.ADD }]));
        assert.equal(canvas.markers.size, 0);
    });
});
