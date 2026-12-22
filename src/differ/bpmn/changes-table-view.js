// List of changed/added/removed elements in the footer of the differ page
class ChangesTableView {
    static #CHANGE_GLYPHS = new Map([
        [DiffType.ADD.name, '+'],
        [DiffType.CHANGE.name, '~'],
        [DiffType.REMOVE.name, '−']
    ]);

    // Types whose bpmn-font icon name is not the kebab-cased type
    static #TYPE_ICON_NAMES = new Map([
        ['ExclusiveGateway', 'gateway-xor'],
        ['InclusiveGateway', 'gateway-or'],
        ['ParallelGateway', 'gateway-parallel'],
        ['EventBasedGateway', 'gateway-eventbased'],
        ['ComplexGateway', 'gateway-complex'],
        ['AdHocSubProcess', 'ad-hoc-subprocess'],
        ['SequenceFlow', 'connection'],
        ['MessageFlow', 'connection'],
        ['DataObjectReference', 'data-object'],
        ['DataStoreReference', 'data-store'],
        ['Process', 'participant']
    ]);

    // Event definitions whose bpmn-font name is not the lower-cased definition name
    static #EVENT_ICON_NAMES = new Map([
        ['Conditional', 'condition'],
        ['Compensate', 'compensation']
    ]);

    static #LEVEL_LABELS = new Map([
        ['critical', '⚠ Critical'],
        ['warning', '⚠ Warning'],
        ['normal', 'Normal'],
        ['minor', 'Minor']
    ]);

    #changedTextElement;
    #addedRemovedLabelElement;
    #addedRemovedTextElement;
    #table;
    #levelControls;
    #review = null;
    #hideMinor = false;
    #wrongFlagLink = () => null;
    #elementRegistry = null;
    #colors = null;
    #highlighter = null;
    #canvas = null;
    #selection = null;
    #diff = null;
    // [element, DiffType] of every change in the diagram, whichever plane it is on
    #elems = [];
    #selectedRow = null;
    #selectedElem = null;

    // levelControls: { levelCountsElement, hideMinorCountElement (text nodes), flaggedFirstInput (checkbox) };
    // null when the review is off: no Level column, and the rows keep the document order
    constructor(changedTextElement, addedRemovedLabelElement, addedRemovedTextElement, table, levelControls) {
        this.#changedTextElement = changedTextElement;
        this.#addedRemovedLabelElement = addedRemovedLabelElement;
        this.#addedRemovedTextElement = addedRemovedTextElement;
        this.#table = table;
        this.#levelControls = levelControls;
        this.#levelControls?.flaggedFirstInput.addEventListener('change', () => this.#render());
    }

    // Rows per level, an element counted once at its highest level (entry.level)
    static levelCounts(entries) {
        const counts = { critical: 0, warning: 0, normal: 0, minor: 0 };
        for (const { level } of entries) {
            counts[level]++;
        }
        return counts;
    }

    init(elementRegistry, highlighter, canvas, selection, eventBus, colors) {
        this.#colors = colors;
        this.#elementRegistry = elementRegistry;
        this.#highlighter = highlighter;
        this.#canvas = canvas;
        this.#selection = selection;
        // The list follows the plane on screen: drilling into a collapsed subprocess
        // or back out of it
        eventBus.on('root.set', () => this.#render());
    }

    // wrongFlagLink(finding) → an element to append to a reason line, or null.
    fill(diff, diffTypeForMissing, review, { hideMinor = false, wrongFlagLink = () => null } = {}) {
        const changedElems = this.#getElemsForTable(
            [...diff.changedShapeIds, ...diff.changedRowIds, ...diff.changedProcessIds], DiffType.CHANGE);
        const missingElems = this.#getElemsForTable(
            [...diff.missingShapeIds, ...diff.missingRowIds], diffTypeForMissing);

        if (diffTypeForMissing === DiffType.ADD) {
            this.#addedRemovedLabelElement.textContent = 'Added:';
        } else {
            this.#addedRemovedLabelElement.textContent = 'Removed:';
        }
        this.#diff = diff;
        this.#review = review;
        this.#hideMinor = hideMinor;
        this.#wrongFlagLink = wrongFlagLink;
        this.#elems = [...changedElems, ...missingElems];
        this.#render();
    }

    // Lists the changes on the shown plane; the changes inside a collapsed subprocess
    // on it, however deep, make one row of that subprocess
    #render() {
        this.resetSelection();
        this.#selectedRow = null;
        this.#selectedElem = null;
        this.#table.innerHTML = '';
        if (!this.#diff) {
            return;
        }

        const shownRoot = this.#canvas.getRootElement();
        const entries = this.#collect(shownRoot, this.#hideMinor);
        // The counters count the rows: a subprocess with changes inside is one
        // change of the plane, unless it was added or removed as a whole
        const changed = [...entries.values()]
            .filter(entry => entry.diffType === null || entry.diffType === DiffType.CHANGE).length;
        this.#changedTextElement.textContent = String(changed);
        this.#addedRemovedTextElement.textContent = String(entries.size - changed);
        if (this.#levelControls) {
            const counts = ChangesTableView.levelCounts(entries.values());
            this.#levelControls.levelCountsElement.textContent = [...ChangesTableView.#LEVEL_LABELS]
                .filter(([level]) => counts[level] > 0)
                .map(([level, label]) => `${label.replace('⚠ ', '')} ${counts[level]}`)
                .join(' · ');
            this.#levelControls.hideMinorCountElement.textContent =
                ` (${this.#collect(shownRoot, false).size - this.#collect(shownRoot, true).size})`;
        }
        if (entries.size === 0) {
            return;
        }

        this.#addHeader();
        const tbody = document.createElement('tbody');
        this.#table.appendChild(tbody);

        for (const entry of this.#sortEntries(this.#diff.processNode, [...entries.values()])) {
            this.#addRow(tbody, entry);
        }
    }

    // The rows of the plane: shown changes only, a change inside a collapsed subprocess
    // joining the row of that subprocess, which takes the highest level inside
    #collect(shownRoot, hideMinor) {
        const entries = new Map();
        for (const [elem, diffType] of this.#elems) {
            const place = this.#placeOnPlane(elem, shownRoot);
            if (!place || !this.#review.isShown(elem.id, hideMinor)) {
                continue;
            }
            const row = place.holder ?? elem;
            if (!entries.has(row.id)) {
                entries.set(row.id, { elem: row, diffType: null, inside: 0, level: null });
            }
            const entry = entries.get(row.id);
            if (place.holder) {
                entry.inside++;
            } else {
                entry.diffType = diffType;
            }
            const level = this.#review.levelOf(elem.id);
            if (entry.level === null || reviewLevelRank(level) > reviewLevelRank(entry.level)) {
                entry.level = level;
            }
        }
        return entries;
    }

    // Where elem shows on the given plane: { holder: null } when it lies on it,
    // { holder: <collapsed subprocess on it> } when it lies on a plane under that
    // subprocess, null when it is not under the plane at all
    #placeOnPlane(elem, planeRoot) {
        let plane = this.#canvas.findRoot(elem);
        let holder = null;
        while (plane && plane !== planeRoot) {
            // A collapsed subprocess's plane shares its business object with the
            // subprocess shape on the plane above; the top plane's resolves to itself
            holder = this.#elementRegistry.get(plane.businessObject.id);
            if (!holder || holder === plane) {
                return null;
            }
            plane = this.#canvas.findRoot(holder);
        }
        return plane ? { holder } : null;
    }

    // Empties the table and counters — used when the shown side has no diagram
    // to compare (switched to an absent version, UX-0003).
    clear() {
        this.resetSelection();
        this.#selectedRow = null;
        this.#selectedElem = null;
        this.#diff = null;
        this.#elems = [];
        this.#changedTextElement.textContent = '';
        if (this.#levelControls) {
            this.#levelControls.levelCountsElement.textContent = '';
            this.#levelControls.hideMinorCountElement.textContent = ' (0)';
        }
        this.#addedRemovedLabelElement.textContent = '';
        this.#addedRemovedTextElement.textContent = '';
        this.#table.innerHTML = '';
    }

    resetSelection() {
        if (this.#selectedRow) {
            this.#selectedRow.classList.remove('selected');
        }
        if (this.#selectedElem) {
            this.#highlighter.removeMarker(this.#selectedElem, DiffHighlighter.BIG_HIGHLIGHTING_MARKER);
        }
    }

    // The changed property groups of an element, as the properties panel names them
    static whatChanged(elemId, nodeIdToDiffsMap, typeChangedIds, hiddenGroups = []) {
        const items = new Set((nodeIdToDiffsMap.get(elemId) ?? []).filter(group => !hiddenGroups.includes(group)));
        const type = typeChangedIds.includes(elemId) && !hiddenGroups.includes(null);
        return [...(type ? ['Type'] : []), ...items].join(', ');
    }

    // bpmn-font class of the icon for a bpmn-js element; an unknown type yields a
    // class with no glyph, which leaves the title (the type) to name it
    static iconClass(elem) {
        const bo = elem.businessObject;
        const type = bo.$type.replace(/^bpmn:/, '');
        let name;
        if (type.endsWith('Event')) {
            name = ChangesTableView.#eventIconName(bo, type);
        } else if (type === 'SubProcess') {
            const kind = bo.triggeredByEvent ? 'event-subprocess' : 'subprocess';
            name = `${kind}-${elem.collapsed ? 'collapsed' : 'expanded'}`;
        } else if (type === 'SequenceFlow' && bo.sourceRef?.default === bo) {
            name = 'default-flow';
        } else if (type === 'SequenceFlow' && bo.conditionExpression) {
            name = 'conditional-flow';
        } else {
            name = ChangesTableView.#TYPE_ICON_NAMES.get(type)
                ?? type.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
        }
        return `bpmn-icon-${name}`;
    }

    static #eventIconName(bo, type) {
        const definitions = bo.eventDefinitions ?? [];
        let kind = 'none';
        if (definitions.length > 1) {
            kind = 'multiple';
        } else if (definitions.length === 1) {
            const definition = definitions[0].$type.replace(/^bpmn:|EventDefinition$/g, '');
            kind = ChangesTableView.#EVENT_ICON_NAMES.get(definition) ?? definition.toLowerCase();
        }
        switch (type) {
            case 'StartEvent':
                return `start-event-${bo.isInterrupting === false ? 'non-interrupting-' : ''}${kind}`;
            case 'EndEvent':
                return `end-event-${kind}`;
            case 'IntermediateThrowEvent':
                return kind === 'none' ? 'intermediate-event-none' : `intermediate-event-throw-${kind}`;
            default:
                // IntermediateCatchEvent, BoundaryEvent
                return `intermediate-event-catch-${bo.cancelActivity === false ? 'non-interrupting-' : ''}${kind}`;
        }
    }

    // The review order (flagged first, or the document order alone); ids the review does
    // not know (it failed) keep their index in the shown document, which also breaks ties.
    #sortEntries(rootBpmnNode, entries) {
        const idToIndexMap = new Map();
        Array.from(rootBpmnNode.ownerDocument.querySelectorAll('[id]'))
            .forEach((node, index) => idToIndexMap.set(node.getAttribute('id'), index));

        const indexOf = (entry) => idToIndexMap.get(entry.elem.id) ?? Number.MAX_SAFE_INTEGER;
        const flaggedFirst = this.#levelControls?.flaggedFirstInput.checked;
        const keyOf = (entry) => ({
            level: flaggedFirst ? entry.level : 'normal',
            order: this.#review.orderOf(entry.elem.id)
        });
        return entries.sort((entryA, entryB) =>
            ReviewFindings.compareReviewOrder(keyOf(entryA), keyOf(entryB)) || indexOf(entryA) - indexOf(entryB));
    }

    #getElemsForTable(elemIds, diffType) {
        return elemIds
            .map(id => this.#elementRegistry.get(id))
            .filter(elem => elem && elem.type !== 'bpmn:Association')
            .map(elem => [elem, diffType]);
    }

    #addHeader() {
        const thead = document.createElement('thead');
        this.#table.appendChild(thead);
        const row = document.createElement('tr');
        thead.appendChild(row);

        for (const [text, className] of [
            ['', 'changes-table-icons'], ['Element', 'changes-table-element'], ['What changed', ''],
            ...(this.#levelControls ? [['Level', 'changes-table-level-column']] : [])
        ]) {
            const cell = document.createElement('th');
            cell.className = className;
            cell.textContent = text;
            row.appendChild(cell);
        }
    }

    #addRow(tbody, { elem, diffType, inside, level }) {
        const bo = elem.businessObject;
        const type = bo.$type.replace(/^bpmn:/, '');

        const row = document.createElement('tr');
        row.dataset.elementId = elem.id;
        tbody.appendChild(row);

        const cellIcons = document.createElement('td');
        const badge = document.createElement('span');
        badge.className = 'changes-table-badge';
        if (diffType) {
            const category = diffType === DiffType.CHANGE && level === 'minor' ? DiffType.MINOR : diffType;
            badge.style.backgroundColor = this.#colors.categories[category.name].fill;
            badge.title = diffType.name;
            badge.textContent = ChangesTableView.#CHANGE_GLYPHS.get(diffType.name);
        } else {
            // Unchanged itself: outlined, as the canvas strokes such a subprocess
            badge.style.boxShadow = `inset 0 0 0 2px ${this.#colors.categories.changed.stroke}`;
            badge.title = 'changed inside';
            badge.textContent = ChangesTableView.#CHANGE_GLYPHS.get(DiffType.CHANGE.name);
        }
        const typeIcon = document.createElement('span');
        typeIcon.className = `changes-table-type ${ChangesTableView.iconClass(elem)}`;
        typeIcon.title = type;
        cellIcons.append(badge, typeIcon);
        row.appendChild(cellIcons);

        const cellElement = document.createElement('td');
        const label = ChangesTableView.#label(elem);
        cellElement.appendChild(document.createTextNode(label || elem.id));
        if (label && label !== elem.id) {
            const idSpan = document.createElement('span');
            idSpan.className = 'changes-table-id';
            idSpan.textContent = elem.id;
            cellElement.appendChild(idSpan);
        }
        row.appendChild(cellElement);

        const own = diffType === DiffType.CHANGE
            ? ChangesTableView.whatChanged(elem.id, this.#diff.nodeIdToDiffsMap, this.#diff.typeChangedIds,
                this.#review.hiddenGroupsOf(elem.id))
            : '';
        const cellChanged = document.createElement('td');
        cellChanged.textContent = [own, ChangesTableView.insideText(inside)].filter(Boolean).join(' · ');
        row.appendChild(cellChanged);

        if (this.#levelControls) {
            row.appendChild(this.#levelCell(elem, diffType, level));
        }

        row.addEventListener('click', () => this.#onRowSelected(row, elem.id));
    }

    // The level, then one line per reason: "reason (before → after)"
    #levelCell(elem, diffType, level) {
        const cell = document.createElement('td');
        const badge = document.createElement('span');
        badge.className = `changes-table-level changes-table-level-${level}`;
        badge.textContent = ChangesTableView.#LEVEL_LABELS.get(level);
        cell.appendChild(badge);
        const findings = diffType
            ? this.#review.findingsFor(elem.id).filter(finding => finding.ruleId !== OTHER_CHANGE_RULE_ID)
            : [];
        for (const finding of findings) {
            const line = document.createElement('div');
            line.className = 'changes-table-reason';
            line.textContent = ReviewFindings.describe(finding);
            const link = this.#wrongFlagLink(finding);
            if (link) {
                line.append(' ', link);
            }
            cell.appendChild(line);
        }
        return cell;
    }

    static insideText(count) {
        if (count === 0) {
            return '';
        }
        return `${count} ${count === 1 ? 'change' : 'changes'} inside`;
    }


    // A connection is told apart by its ends: "name (Source → Target)"
    static #label(elem) {
        const name = elem.businessObject.name ?? '';
        if (!elem.source || !elem.target) {
            return name;
        }
        const end = (shape) => shape.businessObject.name || shape.id;
        const ends = `${end(elem.source)} → ${end(elem.target)}`;
        return name ? `${name} (${ends})` : ends;
    }

    // Shows an element the way a click on its row does, on whichever plane holds it:
    // the canvas root switches to that plane first (the table follows it). Used by
    // the ⚠ navigation.
    revealElement(elemId) {
        const element = this.#elementRegistry.get(elemId);
        if (!element) {
            return;
        }
        const plane = this.#canvas.findRoot(element);
        if (plane && plane !== this.#canvas.getRootElement()) {
            this.#canvas.setRootElement(plane);
        }
        const row = [...this.#table.querySelectorAll('tr[data-element-id]')]
            .find(each => each.dataset.elementId === elemId) ?? null;
        this.#onRowSelected(row, elemId);
    }

    #onRowSelected(row, elemId) {
        this.resetSelection();

        this.#selectedRow = row;
        this.#selectedRow?.classList.add('selected');

        this.#selectedElem = this.#elementRegistry.get(elemId);
        if (!this.#selectedElem) {
            console.warn('onRowSelected: bpmn elem not found by id: ' + elemId);
            return;
        }
        if (this.#selectedElem === this.#canvas.getRootElement()) {
            // A pool-less process: the panel shows it when nothing is selected. No
            // marker: on the root it would outline every element of the diagram.
            this.#selectedElem = null;
            this.#selection.select(null);
            return;
        }
        this.#highlighter.addMarker(this.#selectedElem, DiffHighlighter.BIG_HIGHLIGHTING_MARKER);
        try {
            this.#canvas.scrollToElement(this.#selectedElem);
            this.#selection.select(this.#selectedElem);
        } catch (error) {
            // The root element (a process-level change) can be neither scrolled to nor selected
        }
    }
}
