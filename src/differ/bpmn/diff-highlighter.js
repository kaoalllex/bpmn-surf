// Paints diff colors on the diagram and manages highlight markers of diff elements
class DiffHighlighter {
    static HIGHLIGHTING_MARKER = 'highlight-diff';
    static BIG_HIGHLIGHTING_MARKER = 'highlight-diff-big';
    // Attention phase of the Highlight button: a blinking outline (UX-0006).
    // Distinct from BIG_HIGHLIGHTING_MARKER, which the changes table still uses
    // for the steady thick outline of the selected row's element.
    static PULSE_HIGHLIGHTING_MARKER = 'highlight-diff-pulse';

    // Duration of the blink before settling to the steady thin highlight; must
    // match the highlight-diff-pulse animation length in styles.css (0.5s × 3).
    static PULSE_DURATION_MS = 1500;

    // A filled subprocess that also takes the container stroke keeps its label in the
    // fill's text colour: the stroke colour on a fill misses the contrast target.
    static FILLED_LABEL_MARKERS = { changed: 'diff-label-changed', minor: 'diff-label-minor' };

    #canvas;
    #elementRegistry;
    #modeling;
    #enabled = false;
    #timeoutId = null;
    #diffElementIds = [];

    #colors;

    constructor(canvas, elementRegistry, modeling, colors) {
        this.#colors = colors;
        this.#canvas = canvas;
        this.#elementRegistry = elementRegistry;
        this.#modeling = modeling;
    }

    get enabled() {
        return this.#enabled;
    }

    setDiffElementIds(elementIds) {
        this.#diffElementIds = elementIds;
    }

    paint(diffType, shapeIdList, rowIdList) {
        const { fill, stroke } = this.#colors.categories[diffType.name];
        const strokedShapes = [];
        if (shapeIdList.length > 0) {
            const shapes = [];
            for (const shape of shapeIdList.map(id => this.#elementRegistry.get(id)).filter(item => item)) {
                (DiffType.STROKED_SHAPE_TYPES.includes(shape.type) ? strokedShapes : shapes).push(shape);
            }
            this.#modeling.setColor(shapes, { fill });

            // Paint the TextAnnotation elements because setColor() does not work for them
            for (const shape of shapes) {
                try {
                    if (shape.type === 'bpmn:TextAnnotation') {
                        document
                            .querySelector(`[data-element-id="${shape.id}"]`)
                            .querySelector('.djs-visual')
                            .querySelector('rect')
                            .style.fill = fill;
                    }
                } catch (error) {
                    // Maybe the shape does not have the type property
                    // or the element to set the style cannot be found
                    // so, ignore it
                }
            }
        }
        if (rowIdList.length > 0 || strokedShapes.length > 0) {
            const rows = rowIdList
                .map(id => this.#elementRegistry.get(id))
                .filter(item => item);
            this.#modeling.setColor([...rows, ...strokedShapes], { stroke });
        }
        strokedShapes.forEach(shape => this.addMarker(shape, DiffType.STROKED_SHAPE_MARKER));
    }

    // Paints a diff by level (FEAT-0040) and makes exactly what was painted the ☼ set:
    // missing ids keep their direction colour, shown changes take Changed or Minor, a
    // subprocess that contains a shown change gets the Changed stroke.
    paintDiff(diff, diffTypeForMissing, review, { hideMinor = false } = {}) {
        const shapes = review.partitionChanged(diff.changedShapeIds, hideMinor);
        const rows = review.partitionChanged(diff.changedRowIds, hideMinor);
        const painted = new Set([...shapes.changed, ...shapes.minor, ...rows.changed, ...rows.minor]);
        const shownSubProcesses = review.shownSubProcessIds(diff.subProcessChangedIds, hideMinor);
        const containers = shownSubProcesses.filter(id => !painted.has(id));
        this.setDiffElementIds([...diff.missingShapeIds, ...diff.missingRowIds, ...painted, ...containers]);
        this.paint(diffTypeForMissing, diff.missingShapeIds, diff.missingRowIds);
        this.paint(DiffType.CHANGE, shapes.changed, rows.changed);
        this.paint(DiffType.MINOR, shapes.minor, rows.minor);
        // Stroke only: containing a change is not a change of the subprocess itself.
        this.paint(DiffType.CHANGE, [], shownSubProcesses);
        for (const id of shownSubProcesses.filter(each => painted.has(each))) {
            Object.values(DiffHighlighter.FILLED_LABEL_MARKERS).forEach(marker => this.removeMarker(id, marker));
            this.addMarker(id, DiffHighlighter.FILLED_LABEL_MARKERS[shapes.minor.includes(id) ? 'minor' : 'changed']);
        }
    }

    setEnabled(enabled) {
        this.#enabled = enabled;
        // console.debug('highlighting enabled = ' + enabled);
        const elems = this.#getElementsForHighlighting();

        if (this.#enabled) {
            elems.forEach(elem => {
                // If elem is selected, highlighting does not work
                // so remove 'selected' marker
                this.removeMarker(elem, 'selected');
                this.addMarker(elem, DiffHighlighter.PULSE_HIGHLIGHTING_MARKER);
            });
            this.#timeoutId = setTimeout(() => {
                elems.forEach(elem => {
                    this.removeMarker(elem, DiffHighlighter.PULSE_HIGHLIGHTING_MARKER);
                    this.addMarker(elem, DiffHighlighter.HIGHLIGHTING_MARKER);
                });
            }, DiffHighlighter.PULSE_DURATION_MS);
        } else {
            if (this.#timeoutId) {
                clearTimeout(this.#timeoutId);
            }
            elems.forEach(elem => {
                this.removeMarker(elem, DiffHighlighter.PULSE_HIGHLIGHTING_MARKER);
                this.removeMarker(elem, DiffHighlighter.HIGHLIGHTING_MARKER);
            });
        }
    }

    applyIfEnabled() {
        if (!this.#enabled) {
            return;
        }

        const elems = this.#getElementsForHighlighting();
        elems.forEach(elem => this.addMarker(elem, DiffHighlighter.HIGHLIGHTING_MARKER));
    }

    addMarker(element, marker) {
        try {
            this.#canvas.addMarker(element, marker);
        } catch (error) {
            // Some elements do not have property `id`, so addMarker() throws error
        }
    }

    removeMarker(element, marker) {
        try {
            this.#canvas.removeMarker(element, marker);
        } catch (error) {
            // Some elements do not have property `id`, so removeMarker() throws error
        }
    }

    #getElementsForHighlighting() {
        return this.#diffElementIds
            .map(id => this.#elementRegistry.get(id))
            .filter(elem => elem && elem.type !== 'bpmn:Association');
    }
}
