// Semantic comparison of two DMN decision table XML documents.
// Produces a diff model that is painted by DmnDiffPainter.
class DmnXmlComparator {
    // The diff of a decision the other version has no table for: nothing of it to compare.
    static emptyDiff() {
        return { headerDiffSelectors: [], missingInputIds: [], changedInputIds: [], missingOutputLabels: [],
            changedOutputLabels: [], missingOutputIds: [], changedOutputIds: [], outputIds: [], missingRuleIds: [],
            changedRuleIdToDiffsMap: new Map(), changedOtherDecisionIds: [], changes: [], counterpartId: null,
            pairedIds: new Map() };
    }

    // decisionId: the decision the viewer shows; defaults to the first one that has a table
    compare(myXml, otherXml, decisionId) {
        const myDoc = parseXml(myXml);
        const otherDoc = parseXml(otherXml);

        const myDecisionNode = (decisionId && myDoc.getElementById(decisionId)) || this.#tableDecisions(myDoc)[0];
        const myDecisionTableNode = myDecisionNode.getElementsByTagName('decisionTable')[0];
        const otherDecisionNode = this.#counterpartDecision(myDecisionNode, myDoc, otherDoc);
        const otherDecisionTableNode = otherDecisionNode?.getElementsByTagName('decisionTable')[0] ?? null;

        const changes = [];
        const changedOtherDecisionIds = this.#changedOtherDecisionIds(myDoc, otherDoc, myDecisionNode, otherDecisionNode);
        return {
            ...(otherDecisionNode
                ? this.#compareHeader(myDecisionNode, myDecisionTableNode, otherDecisionNode, otherDecisionTableNode, changes)
                : { headerDiffSelectors: [] }),
            ...this.#compareInputs(myDecisionTableNode, otherDecisionTableNode, changes),
            ...this.#compareOutputs(myDecisionTableNode, otherDecisionTableNode, changes),
            ...this.#compareRules(myDecisionTableNode, otherDecisionTableNode, changes),
            changedOtherDecisionIds,
            // the decision compared on the other side, if any: the reverse comparison starts from it
            counterpartId: otherDecisionNode?.getAttribute('id') ?? null,
            pairedIds: this.#pairedIds(myDecisionNode, myDecisionTableNode, otherDecisionNode, otherDecisionTableNode),
            changes: [...changes, ...changedOtherDecisionIds.map(id => ({
                elementId: id, elementType: 'decision', ownerType: 'decision', field: null, key: null, group: null,
                op: !otherDoc.getElementById(id) ? 'added' : !myDoc.getElementById(id) ? 'removed' : 'changed',
                mine: null, other: null
            }))]
        };
    }

    // The decision and its table paired under another id (renamed): my id -> the other version's
    #pairedIds(myDecisionNode, myTableNode, otherDecisionNode, otherTableNode) {
        if (!otherDecisionNode) {
            return new Map();
        }
        return new Map([
            [myDecisionNode.getAttribute('id'), otherDecisionNode.getAttribute('id')],
            [this.#tableId(myDecisionNode, myTableNode), this.#tableId(otherDecisionNode, otherTableNode)]
        ].filter(([mine, other]) => mine !== other));
    }

    #tableDecisions(doc) {
        return Array.from(doc.getElementsByTagName('decision'))
            .filter(decision => decision.getElementsByTagName('decisionTable').length > 0);
    }

    // Same id; else, when each side has a single decision table and neither id is a decision on the
    // opposite side, that one (a renamed decision stays compared, and both directions pair the same way)
    #counterpartDecision(myDecisionNode, myDoc, otherDoc) {
        const isDecision = (doc, node) => doc.getElementById(node.getAttribute('id'))?.tagName === 'decision';
        if (isDecision(otherDoc, myDecisionNode)) {
            const sameId = otherDoc.getElementById(myDecisionNode.getAttribute('id'));
            return sameId.getElementsByTagName('decisionTable').length > 0 ? sameId : null;
        }
        const mine = this.#tableDecisions(myDoc);
        const others = this.#tableDecisions(otherDoc);
        return mine.length === 1 && others.length === 1 && !isDecision(myDoc, others[0]) ? others[0] : null;
    }

    // The viewer shows one decision, so changes in the others can only be reported
    #changedOtherDecisionIds(myDoc, otherDoc, myDecisionNode, otherDecisionNode) {
        const shown = new Set([myDecisionNode, otherDecisionNode].filter(Boolean).map(node => node.getAttribute('id')));
        const decisionsById = doc => new Map(Array.from(doc.getElementsByTagName('decision'), node => [node.getAttribute('id'), node]));
        const mine = decisionsById(myDoc);
        const others = decisionsById(otherDoc);
        return [...new Set([...mine.keys(), ...others.keys()])]
            .filter(id => !shown.has(id))
            .filter(id => !mine.has(id) || !others.has(id) || markupOf(mine.get(id)) !== markupOf(others.get(id)));
    }

    #compareHeader(myDecisionNode, myDecisionTableNode, otherDecisionNode, otherDecisionTableNode, changes) {
        const headerDiffSelectors = []; // will contains html-elem class name
        const record = (elementId, node, field, mine, other, op, context) => changes.push({
            elementId, elementType: node.localName, ownerType: node.localName, field, key: null, group: null,
            op: op ?? (mine === null ? 'removed' : other === null ? 'added' : 'changed'), mine, other,
            ...(context && { context })
        });
        if (myDecisionNode.getAttribute('name') !== otherDecisionNode.getAttribute('name')) {
            headerDiffSelectors.push("div.decision-table-name");
            record(myDecisionNode.getAttribute('id'), myDecisionNode, 'name',
                myDecisionNode.getAttribute('name'), otherDecisionNode.getAttribute('name'));
        }
        const ruleIds = table => Array.from(table.getElementsByTagName('rule'), rule => rule.getAttribute('id'));
        const tableId = this.#tableId(myDecisionNode, myDecisionTableNode);
        const hitPolicy = [myDecisionTableNode, otherDecisionTableNode].map(table => table.getAttribute('hitPolicy') ?? 'UNIQUE');
        const tableFields = [['hitPolicy', hitPolicy],
            ['aggregation', [myDecisionTableNode.getAttribute('aggregation'), otherDecisionTableNode.getAttribute('aggregation')]]];
        // dmn-js shows the hit policy and the aggregation in that one cell, and a rule reorder is a change of the table
        let tableChanged = false;
        for (const [field, [mine, other]] of tableFields) {
            if (mine !== other) {
                tableChanged = true;
                record(tableId, myDecisionTableNode, field, mine, other, undefined, { hitPolicy });
            }
        }
        const myRuleIds = ruleIds(myDecisionTableNode);
        const otherRuleIds = ruleIds(otherDecisionTableNode);
        if (isRelativeOrderChanged(myRuleIds, otherRuleIds)) {
            tableChanged = true;
            record(tableId, myDecisionTableNode, 'ruleOrder', myRuleIds.join(', '), otherRuleIds.join(', '),
                'reordered', { hitPolicy });
        }
        if (tableChanged) {
            headerDiffSelectors.push("span.hit-policy-value");
        }
        return { headerDiffSelectors };
    }

    // A table without an id is addressed through its decision
    #tableId(decisionNode, tableNode) {
        return tableNode.getAttribute('id') || `${decisionNode.getAttribute('id')}/decisionTable`;
    }

    // Typed changes between two nodes of one column or entry: attributes except the id, the direct
    // text, then the child elements by tag. A node only one side has is recorded whole.
    #nodeChanges(elementId, elementType, myNode, otherNode, key = null) {
        const node = myNode ?? otherNode;
        const changes = [];
        const push = (field, mine, other, evidence) => changes.push({
            elementId, elementType, ownerType: node.localName, field, key, group: null,
            op: mine === null && other === null ? (myNode ? 'added' : 'removed')
                : mine === null ? 'removed' : other === null ? 'added' : 'changed',
            mine, other, ...(evidence && { evidence })
        });
        const attributeNames = new Set([myNode, otherNode].flatMap(n => Array.from(n?.attributes ?? [], a => a.name)));
        attributeNames.delete('id');
        for (const name of attributeNames) {
            const mine = myNode?.getAttribute(name) ?? null;
            const other = otherNode?.getAttribute(name) ?? null;
            if (mine !== other) {
                push(name, mine, other);
            }
        }
        // dmn:text elements are the value of the node holding them
        const textOf = n => {
            const holder = Array.from(n?.children ?? []).find(c => c.localName === 'text') ?? n;
            const text = Array.from(holder?.childNodes ?? []).filter(c => c.nodeType === Node.TEXT_NODE || c.nodeType === Node.CDATA_SECTION_NODE)
                .map(c => c.nodeValue).join('');
            return text.trim() === '' ? null : text;
        };
        if (textOf(myNode) !== textOf(otherNode)) {
            push('text', textOf(myNode), textOf(otherNode));
        }
        const childrenOf = (n, tag) => Array.from(n?.children ?? []).filter(c => c.localName === tag);
        const tags = new Set([myNode, otherNode].flatMap(n => Array.from(n?.children ?? [], c => c.localName)));
        tags.delete('text');
        for (const tag of tags) {
            const mine = childrenOf(myNode, tag);
            const other = childrenOf(otherNode, tag);
            for (let i = 0; i < Math.max(mine.length, other.length); i++) {
                changes.push(...this.#nodeChanges(elementId, elementType, mine[i] ?? null, other[i] ?? null, key));
            }
        }
        if (changes.length === 0 && (!myNode || !otherNode)) {
            push(null, null, null, markupOf(node));
        }
        return changes;
    }

    // Same decisions as the checks around it; an id-only or whitespace-only difference still names itself
    #recordNodeChanges(changes, elementId, elementType, myNode, otherNode, key = null) {
        const found = this.#nodeChanges(elementId, elementType, myNode, otherNode, key);
        if (found.length === 0) {
            found.push({ elementId, elementType, ownerType: (myNode ?? otherNode).localName, field: null, key,
                group: null, op: 'changed', mine: null, other: null, evidence: 'formatting' });
        }
        changes.push(...found);
    }

    #compareInputs(myDecisionTableNode, otherTable, changes) {
        const missingInputIds = [];
        const changedInputIds = [];
        const myInputNodes = myDecisionTableNode.getElementsByTagName('input');
        for (const myInputNode of myInputNodes) {
            const id = myInputNode.getAttribute('id');
            const otherInputNode = otherTable?.querySelector(`[id="${id}"]`) ?? null;

            if (!otherInputNode) {
                missingInputIds.push(id);
                changes.push({ elementId: id, elementType: 'input', ownerType: 'input', field: null, key: null, group: null,
                    op: 'added', mine: null, other: null });
            }
            else {
                if (markupOf(myInputNode) !== markupOf(otherInputNode)) {
                    changedInputIds.push(id);
                    this.#recordNodeChanges(changes, id, 'input', myInputNode, otherInputNode);
                }
            }
        }
        return { missingInputIds, changedInputIds };
    }

    #compareOutputs(myDecisionTableNode, otherTable, changes) {
        const missingOutputLabels = [];
        const changedOutputLabels = [];
        const missingOutputIds = [];
        const changedOutputIds = [];
        const myOutputNodes = myDecisionTableNode.getElementsByTagName('output');
        for (const myOutputNode of myOutputNodes) {
            const id = myOutputNode.getAttribute('id');
            const label = myOutputNode.getAttribute('label');
            const otherOutputNode = otherTable?.querySelector(`[id="${id}"]`) ?? null;

            if (!otherOutputNode) {
                missingOutputLabels.push(label);
                missingOutputIds.push(id);
                changes.push({ elementId: id, elementType: 'output', ownerType: 'output', field: null, key: null, group: null,
                    op: 'added', mine: null, other: null });
            }
            else {
                if (markupOf(myOutputNode) !== markupOf(otherOutputNode)) {
                    changedOutputLabels.push(label);
                    changedOutputIds.push(id);
                    this.#recordNodeChanges(changes, id, 'output', myOutputNode, otherOutputNode);
                }
            }
        }
        // dmn-js gives an output's header cell no id: the painter finds it by position
        const outputIds = Array.from(myOutputNodes, node => node.getAttribute('id'));
        return { missingOutputLabels, changedOutputLabels, missingOutputIds, changedOutputIds, outputIds };
    }

    #compareRules(myDecisionTableNode, otherTable, changes) {
        const missingRuleIds = [];
        const changedRuleIdToDiffsMap = new Map();
        const myRuleNodes = myDecisionTableNode.getElementsByTagName('rule');

        for (const myRuleNode of myRuleNodes) {
            const id = myRuleNode.getAttribute('id');
            const otherRuleNode = otherTable?.querySelector(`[id="${id}"]`) ?? null;

            if (!otherRuleNode) {
                missingRuleIds.push(id);
                changes.push({ elementId: id, elementType: 'rule', ownerType: 'rule', field: null, key: null,
                    group: null, op: 'added', mine: null, other: null });
            }
            else {
                const diffs = this.#compareRuleNodes(myRuleNode, otherRuleNode, changes);
                if (diffs) {
                    // console.debug(`rule nodes with id '${id}' have diffs: `, diffs);
                    changedRuleIdToDiffsMap.set(id, diffs);
                }
            }
        }
        return { missingRuleIds, changedRuleIdToDiffsMap };
    }

    #compareRuleNodes(ruleNodeA, ruleNodeB, changes) {
        const diffs = [];
        const ruleId = ruleNodeA.getAttribute('id');
        const childOf = (rule, tag) => Array.from(rule.children).find(child => child.tagName === tag) ?? null;

        if (this.#descriptionOf(ruleNodeA) !== this.#descriptionOf(ruleNodeB)) {
            diffs.push('description');
            const [mine, other] = [ruleNodeA, ruleNodeB].map(rule => childOf(rule, 'description'));
            this.#recordNodeChanges(changes, ruleId, 'rule', mine, other, 'description');
        }
        for (const entryA of ruleNodeA.children) {
            if (entryA.tagName !== 'inputEntry' && entryA.tagName !== 'outputEntry') {
                continue;
            }
            const entryB = this.#counterpartEntry(entryA, ruleNodeB);
            if (entryB !== undefined && (entryB === null || this.#entryMarkup(entryA) !== this.#entryMarkup(entryB))) {
                diffs.push(entryA.getAttribute('id'));
                this.#recordNodeChanges(changes, ruleId, 'rule', entryA, entryB, entryA.getAttribute('id'));
            }
        }
        // an entry only the other rule has under a column both share: recorded, nothing of mine to paint
        for (const entryB of ruleNodeB.children) {
            if ((entryB.tagName === 'inputEntry' || entryB.tagName === 'outputEntry')
                    && this.#counterpartEntry(entryB, ruleNodeA) === null) {
                this.#recordNodeChanges(changes, ruleId, 'rule', null, entryB, entryB.getAttribute('id'));
            }
        }
        const annotations = rule => Array.from(rule.children)
            .filter(child => child.tagName === 'annotationEntry')
            .map(child => this.#entryMarkup(child))
            .join('');
        if (annotations(ruleNodeA) !== annotations(ruleNodeB)) {
            diffs.push('annotationEntry');
            const [mine, other] = [ruleNodeA, ruleNodeB].map(rule =>
                Array.from(rule.children).filter(child => child.tagName === 'annotationEntry'));
            for (let i = 0; i < Math.max(mine.length, other.length); i++) {
                this.#recordNodeChanges(changes, ruleId, 'rule', mine[i] ?? null, other[i] ?? null, 'annotationEntry');
            }
        }

        return diffs.length > 0 ? diffs : null;
    }

    // Not querySelector: an entry may carry its own description
    #descriptionOf(rule) {
        const description = Array.from(rule.children).find(child => child.tagName === 'description');
        return description ? description.textContent : '';
    }

    // The entry of the same column in the other rule; undefined when the column is absent there
    // (the column reports it, the rows stay quiet), null when the column is there but the rule lacks the entry
    #counterpartEntry(entry, otherRule) {
        const columnTag = entry.tagName.replace('Entry', '');
        const columnIds = rule => Array.from(rule.parentNode.children)
            .filter(child => child.tagName === columnTag).map(column => column.getAttribute('id'));
        const entries = rule => Array.from(rule.children).filter(child => child.tagName === entry.tagName);
        const index = entries(entry.parentNode).indexOf(entry);
        const otherIndex = columnIds(otherRule).indexOf(columnIds(entry.parentNode)[index]);
        return otherIndex < 0 ? undefined : entries(otherRule)[otherIndex] ?? null;
    }

    // A regenerated id with the same content is no change
    #entryMarkup(entry) {
        const clone = entry.cloneNode(true);
        for (const node of [clone, ...clone.querySelectorAll('[id]')]) {
            node.removeAttribute('id');
        }
        return markupOf(clone);
    }
}
