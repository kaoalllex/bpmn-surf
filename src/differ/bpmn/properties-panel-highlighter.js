// Highlights changed property groups in the bpmn-js properties panel
// and renders the formatted condition expression of a selected sequence flow
class PropertiesPanelHighlighter {
    static #CONDITION_DIV_ID = 'bpmnPropsCondition_12345bf3d4e842caa0d88194431197c0';

    #conditionFormatter;
    #isBaseSideShownFunc;
    #colors;
    #elementRegistry = null;
    #nodeIdToDiffsMap = new Map();
    // Map: element id -> [current branch condition, other branch condition]
    #nodeIdToConditions = new Map();
    // Map: element id -> Map(list group name -> [{label, changed}])
    #nodeIdToMappingChanges = new Map();
    #typeChangedIds = [];
    // Map: element id -> Map(panel group -> level); null paints every group as changed.
    #groupLevels = null;
    #highlightedElems = null;
    // Bumped by every new highlight run and every reset. A run awaits the panel's
    // async render, and the selection or the shown side can change meanwhile; an
    // outdated run must stop instead of painting the old diff into the new panel.
    #run = 0;

    // isBaseSideShownFunc: true when what the panel shows is the OLDER of the two
    // versions, so an entry that exists only here was removed rather than added.
    constructor(conditionFormatter, isBaseSideShownFunc, colors) {
        this.#colors = colors;
        this.#conditionFormatter = conditionFormatter;
        this.#isBaseSideShownFunc = isBaseSideShownFunc;
    }

    init(elementRegistry) {
        this.#elementRegistry = elementRegistry;
    }

    setDiffData(nodeIdToDiffsMap, nodeIdToConditions, nodeIdToMappingChanges = new Map(),
                typeChangedIds = [], groupLevels = null) {
        this.#nodeIdToDiffsMap = nodeIdToDiffsMap;
        this.#nodeIdToConditions = nodeIdToConditions;
        this.#nodeIdToMappingChanges = nodeIdToMappingChanges;
        this.#typeChangedIds = typeChangedIds;
        this.#groupLevels = groupLevels;
    }

    // The fill of a group at a level; null = not painted (every change in it is hidden). An
    // element with no findings paints Changed, as levelOf reads it as Normal.
    #fillFor(elementId, group) {
        if (!this.#groupLevels) {
            return this.#colors.categories.changed.fill;
        }
        const levels = this.#groupLevels.get(elementId);
        if (!levels) {
            return this.#colors.categories.changed.fill;
        }
        const shown = [...levels.values()].filter(each => each !== 'hidden');
        const level = levels.get(group)
            ?? shown.reduce((top, each) => (reviewLevelRank(each) > reviewLevelRank(top) ? each : top), 'hidden');
        if (level === 'hidden') {
            return null;
        }
        return (level === 'minor' ? this.#colors.categories.minor : this.#colors.categories.changed).fill;
    }

    async highlightDiffPropGroups(elementId) {
        this.#resetHighlightedPropGroups();
        this.#highlightedElems = [];
        const run = this.#run;

        if (this.#typeChangedIds.includes(elementId)) {
            await this.#highlightElementType(elementId, this.#fillFor(elementId, null));
            if (run !== this.#run) {
                return;
            }
        }

        const diffPropGroups = this.#nodeIdToDiffsMap.get(elementId);
        if (!diffPropGroups) {
            return;
        }
        const mappingChanges = this.#nodeIdToMappingChanges.get(elementId);

        // Looked up side by side: a group this panel does not render (a C7 change on
        // the C8 side of a migration, a group the panel hides) retries for ~1.35 s,
        // and the groups that are there must not wait for it.
        await Promise.all([...new Set(diffPropGroups)].map(async (diffPropGroup) => {
            const groupFill = this.#fillFor(elementId, diffPropGroup);
            if (!groupFill) {
                return;
            }
            const groupHeader = await findPropertiesGroupHeader(diffPropGroup);
            if (run !== this.#run) {
                return;
            }
            if (!groupHeader) {
                console.warn(`property group header not found in panel, cannot highlight: "${diffPropGroup}" (element ${elementId})`);
                return;
            }
            // Always highlight the group header (the user's entry point in the group list)
            this.#paint(groupHeader, groupFill);

            // Additionally highlight the individual changed entries inside list groups
            const descriptors = mappingChanges && mappingChanges.get(diffPropGroup);
            if (descriptors) {
                await this.#highlightListItems(groupHeader.parentElement, descriptors, elementId, diffPropGroup, run, groupFill);
            }
        }));
    }

    // A replaced element type (or an attribute with no property group of its own but
    // whose header text does change, e.g. cancelActivity) has nothing else to point
    // to: the panel shows it in the header, so that is what gets the 'changed' colour.
    async #highlightElementType(elementId, fill) {
        if (!fill) {
            return;
        }
        const typeElem = await doWithAttempts(() =>
            document.querySelector('.bio-properties-panel-header-type'));
        if (!typeElem) {
            console.warn(`properties panel header not found, cannot highlight the element type (element ${elementId})`);
            return;
        }
        this.#paint(typeElem, fill);
    }

    async #highlightListItems(groupContainer, descriptors, elementId, groupName, run, changedFill) {
        // The list entries render asynchronously (preact) a tick after the group
        // header, so an immediate lookup can miss them. Wait until the list has
        // populated before matching descriptors. The list renders all its current
        // items in one pass, so once any entry is present a descriptor still
        // missing is genuinely absent (graceful warn, no further wait).
        await doWithAttempts(() =>
            groupContainer.querySelector('.bio-properties-panel-collapsible-entry-header-title'));
        // A run started right after a Switch branch can find the group in the panel
        // still showing the previous side; if the re-render dropped the group, its
        // entries are not missing — there is no group to colour.
        if (run !== this.#run || !groupContainer.isConnected) {
            return;
        }

        for (const descriptor of descriptors) {
            const itemHeaders = this.#findListItemHeaders(groupContainer, descriptor.label);
            if (itemHeaders.length === 0) {
                console.warn(`list item "${descriptor.label}" not found in group "${groupName}" (element ${elementId})`);
                continue;
            }
            const color = descriptor.changed
                ? changedFill
                : (this.#isBaseSideShownFunc()
                    ? this.#colors.categories.removed.fill
                    : this.#colors.categories.added.fill);
            for (const itemHeader of itemHeaders) {
                this.#paint(itemHeader, color);
            }
        }
    }

    #findListItemHeaders(groupContainer, label) {
        const headers = [];
        const titles = groupContainer.querySelectorAll('.bio-properties-panel-collapsible-entry-header-title');
        for (const title of titles) {
            if (title.textContent.trim() === label) {
                headers.push(title.parentElement);
            }
        }
        return headers;
    }

    #paint(elem, color) {
        this.#highlightedElems.push(elem);
        elem.style.backgroundColor = color;
    }

    async showConditionExpression(elementId) {
        const elem = this.#elementRegistry.get(elementId);
        if (elem.type !== 'bpmn:SequenceFlow') {
            return;
        }
        // Unlike the group/list-item highlighting (which recolors panel nodes that
        // preact owns, so the color survives a re-render), here we INJECT a sibling
        // node next to the native condition input. The panel re-renders
        // asynchronously on selection (preact) and strips any foreign node during
        // reconciliation — so injecting once, too early, loses it (BUG-0011: the
        // removed delay(100) used to hide this; switching between sequence flows
        // re-exposed it). Inject and confirm the block survived a poll interval,
        // re-injecting until the panel settles. Re-query the input each attempt —
        // preact may swap the node when the selection changes.
        await doWithAttempts(() => {
            const existing = document.getElementById(PropertiesPanelHighlighter.#CONDITION_DIV_ID);
            if (existing && existing.dataset.conditionFor === elementId) {
                return existing; // survived the re-render → done
            }
            const conditionExpressionElem = document.querySelector('#bio-properties-panel-conditionExpression');
            if (!conditionExpressionElem) {
                return null; // not rendered yet
            }
            // Hide the native expression container and (re)draw the formatted one.
            // The Zeebe panel renders the condition in a FEEL editor (contenteditable,
            // inside a container); the C7 one is a plain textarea.
            const field = conditionExpressionElem.closest('.bio-properties-panel-feel-container')
                || conditionExpressionElem;
            field.style.display = 'none';
            removeElement(PropertiesPanelHighlighter.#CONDITION_DIV_ID);

            const div = document.createElement('div');
            div.id = PropertiesPanelHighlighter.#CONDITION_DIV_ID;
            div.dataset.conditionFor = elementId;
            div.className = 'properties-condition';
            field.parentElement.appendChild(div);
            this.#drawFormattedCondition(div, conditionExpressionElem, elementId);
            return null; // wait one interval to confirm the block survived
        }, 30, 50);
    }

    #drawFormattedCondition(parentElem, conditionExpressionElem, elementId) {
        // A condition change the profile hides is drawn as an unchanged one.
        const conditions = this.#fillFor(elementId, 'Condition') === null ? null : this.#nodeIdToConditions.get(elementId);
        if (conditions) { // When comparing target branch and mr branches
            const myCondParts = this.#conditionFormatter.format(conditions[0]);
            const otherCondParts = this.#conditionFormatter.format(conditions[1]);
            const feel = ConditionFormatter.isFeel(conditions[0]);

            for (const part of myCondParts) {
                const exists = otherCondParts.includes(part);
                this.#drawConditionPart(parentElem, part, exists, feel);
            }
        } else { // When viewing target branch only
            // A FEEL editor has no .value; the model holds the same text.
            const condition = conditionExpressionElem.value
                ?? this.#elementRegistry.get(elementId).businessObject.conditionExpression?.body ?? '';
            const myCondParts = this.#conditionFormatter.format(condition);
            const feel = ConditionFormatter.isFeel(condition);
            for (const part of myCondParts) {
                this.#drawConditionPart(parentElem, part, true, feel);
            }
        }
    }

    // The diff colour is the line's background; the syntax colour is on the text.
    #drawConditionPart(parentElem, part, exists, feel) {
        const elem = document.createElement('div');
        elem.style.whiteSpace = 'pre';
        for (const { text, kind } of this.#conditionFormatter.tokenize(part, feel)) {
            if (kind) {
                const span = document.createElement('span');
                span.className = `cond-${kind}`;
                span.textContent = text;
                elem.appendChild(span);
            } else {
                elem.appendChild(document.createTextNode(text));
            }
        }
        if (!exists) {
            elem.style.backgroundColor = this.#isBaseSideShownFunc()
                ? this.#colors.categories.removed.fill
                : this.#colors.categories.added.fill;
        }
        parentElem.appendChild(elem);
    }

    // The panel switched to an element we have no diff data for (a deselect shows the
    // root): drop the paint, since nothing else will repaint over it. The panel reuses
    // its group-header nodes across elements, so a leftover colour would show up on
    // the next element's panel.
    resetHighlighting() {
        this.#resetHighlightedPropGroups();
    }

    #resetHighlightedPropGroups() {
        this.#run++;
        if (this.#highlightedElems) {
            for (const elem of this.#highlightedElems) {
                elem.style.backgroundColor = null;
            }
            this.#highlightedElems = null;
        }
    }
}
