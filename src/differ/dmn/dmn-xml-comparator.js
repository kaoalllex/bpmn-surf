// Semantic comparison of two DMN decision table XML documents.
// Produces a diff model that is painted by DmnDiffPainter.
class DmnXmlComparator {
    // decisionId: the decision the viewer shows; defaults to the first one that has a table
    compare(myXml, otherXml, decisionId) {
        const myDoc = parseXml(myXml);
        const otherDoc = parseXml(otherXml);

        const myDecisionNode = (decisionId && myDoc.getElementById(decisionId)) || this.#tableDecisions(myDoc)[0];
        const myDecisionTableNode = myDecisionNode.getElementsByTagName('decisionTable')[0];
        const otherDecisionNode = this.#counterpartDecision(myDecisionNode, myDoc, otherDoc);
        const otherDecisionTableNode = otherDecisionNode?.getElementsByTagName('decisionTable')[0] ?? null;

        return {
            ...(otherDecisionNode
                ? this.#compareHeader(myDecisionNode, myDecisionTableNode, otherDecisionNode, otherDecisionTableNode)
                : { headerDiffSelectors: [] }),
            ...this.#compareInputs(myDecisionTableNode, otherDecisionTableNode),
            ...this.#compareOutputs(myDecisionTableNode, otherDecisionTableNode),
            ...this.#compareRules(myDecisionTableNode, otherDecisionTableNode),
            changedOtherDecisionIds: this.#changedOtherDecisionIds(myDoc, otherDoc, myDecisionNode, otherDecisionNode)
        };
    }

    #tableDecisions(doc) {
        return Array.from(doc.getElementsByTagName('decision'))
            .filter(decision => decision.getElementsByTagName('decisionTable').length > 0);
    }

    // Same id; else, when each side has a single decision table, that one (a renamed decision stays compared)
    #counterpartDecision(myDecisionNode, myDoc, otherDoc) {
        const sameId = otherDoc.getElementById(myDecisionNode.getAttribute('id'));
        if (sameId?.tagName === 'decision' && sameId.getElementsByTagName('decisionTable').length > 0) {
            return sameId;
        }
        const mine = this.#tableDecisions(myDoc);
        const others = this.#tableDecisions(otherDoc);
        return mine.length === 1 && others.length === 1 ? others[0] : null;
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

    #compareHeader(myDecisionNode, myDecisionTableNode, otherDecisionNode, otherDecisionTableNode) {
        const headerDiffSelectors = []; // will contains html-elem class name
        if (myDecisionNode.getAttribute('name') !== otherDecisionNode.getAttribute('name')) {
            headerDiffSelectors.push("div.decision-table-name");
        }
        const ruleIds = table => Array.from(table.getElementsByTagName('rule'), rule => rule.getAttribute('id'));
        // dmn-js shows the hit policy and the aggregation in that one cell, and a rule reorder is a change of the table
        if (myDecisionTableNode.getAttribute('hitPolicy') !== otherDecisionTableNode.getAttribute('hitPolicy')
            || myDecisionTableNode.getAttribute('aggregation') !== otherDecisionTableNode.getAttribute('aggregation')
            || isRelativeOrderChanged(ruleIds(myDecisionTableNode), ruleIds(otherDecisionTableNode))) {
            headerDiffSelectors.push("span.hit-policy-value");
        }
        return { headerDiffSelectors };
    }

    #compareInputs(myDecisionTableNode, otherTable) {
        const missingInputIds = [];
        const changedInputIds = [];
        const myInputNodes = myDecisionTableNode.getElementsByTagName('input');
        for (const myInputNode of myInputNodes) {
            const id = myInputNode.getAttribute('id');
            const otherInputNode = otherTable?.querySelector(`[id="${id}"]`) ?? null;

            if (!otherInputNode) {
                missingInputIds.push(id);
            }
            else {
                if (markupOf(myInputNode) !== markupOf(otherInputNode)) {
                    changedInputIds.push(id);
                }
            }
        }
        return { missingInputIds, changedInputIds };
    }

    #compareOutputs(myDecisionTableNode, otherTable) {
        const missingOutputLabels = [];
        const changedOutputLabels = [];
        const myOutputNodes = myDecisionTableNode.getElementsByTagName('output');
        for (const myOutputNode of myOutputNodes) {
            const id = myOutputNode.getAttribute('id');
            const label = myOutputNode.getAttribute('label');
            const otherOutputNode = otherTable?.querySelector(`[id="${id}"]`) ?? null;

            if (!otherOutputNode) {
                missingOutputLabels.push(label);
            }
            else {
                if (markupOf(myOutputNode) !== markupOf(otherOutputNode)) {
                    changedOutputLabels.push(label);
                }
            }
        }
        return { missingOutputLabels, changedOutputLabels };
    }

    #compareRules(myDecisionTableNode, otherTable) {
        const missingRuleIds = [];
        const changedRuleIdToDiffsMap = new Map();
        const myRuleNodes = myDecisionTableNode.getElementsByTagName('rule');

        for (const myRuleNode of myRuleNodes) {
            const id = myRuleNode.getAttribute('id');
            const otherRuleNode = otherTable?.querySelector(`[id="${id}"]`) ?? null;

            if (!otherRuleNode) {
                missingRuleIds.push(id);
            }
            else {
                const diffs = this.#compareRuleNodes(myRuleNode, otherRuleNode);
                if (diffs) {
                    // console.debug(`rule nodes with id '${id}' have diffs: `, diffs);
                    changedRuleIdToDiffsMap.set(id, diffs);
                }
            }
        }
        return { missingRuleIds, changedRuleIdToDiffsMap };
    }

    #compareRuleNodes(ruleNodeA, ruleNodeB) {
        const diffs = [];

        if (this.#descriptionOf(ruleNodeA) !== this.#descriptionOf(ruleNodeB)) {
            diffs.push('description');
        }
        for (const entryA of ruleNodeA.children) {
            if (entryA.tagName !== 'inputEntry' && entryA.tagName !== 'outputEntry') {
                continue;
            }
            const entryB = this.#counterpartEntry(entryA, ruleNodeB);
            if (entryB && this.#entryMarkup(entryA) !== this.#entryMarkup(entryB)) {
                diffs.push(entryA.getAttribute('id'));
            }
        }
        const annotations = rule => Array.from(rule.children)
            .filter(child => child.tagName === 'annotationEntry')
            .map(child => this.#entryMarkup(child))
            .join('');
        if (annotations(ruleNodeA) !== annotations(ruleNodeB)) {
            diffs.push('annotationEntry');
        }

        return diffs.length > 0 ? diffs : null;
    }

    // Not querySelector: an entry may carry its own description
    #descriptionOf(rule) {
        const description = Array.from(rule.children).find(child => child.tagName === 'description');
        return description ? description.textContent : '';
    }

    // By id, else by position among the same-tag entries. Different counts mean a column
    // was added or removed: the column reports it, the rows stay quiet.
    #counterpartEntry(entry, otherRule) {
        const sameTag = rule => Array.from(rule.children).filter(child => child.tagName === entry.tagName);
        const mine = sameTag(entry.parentNode);
        const others = sameTag(otherRule);
        const id = entry.getAttribute('id');
        return others.find(other => id && other.getAttribute('id') === id)
            || (mine.length === others.length ? others[mine.indexOf(entry)] : null);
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
