// Semantic comparison of two DMN decision table XML documents.
// Produces a diff model that is painted by DmnDiffPainter.
class DmnXmlComparator {
    compare(myXml, otherXml) {
        const myDoc = parseXml(myXml);
        const otherDoc = parseXml(otherXml);

        const myDecisionNode = myDoc.getElementsByTagName('decision')[0];
        const myDecisionTableNode = myDecisionNode.getElementsByTagName('decisionTable')[0];

        const otherDecisionNode = otherDoc.getElementsByTagName('decision')[0];
        const otherDecisionTableNode = otherDecisionNode.getElementsByTagName('decisionTable')[0];

        return {
            ...this.#compareHeader(myDecisionNode, myDecisionTableNode, otherDecisionNode, otherDecisionTableNode),
            ...this.#compareInputs(myDecisionTableNode, otherDoc),
            ...this.#compareOutputs(myDecisionTableNode, otherDoc),
            ...this.#compareRules(myDecisionTableNode, otherDoc)
        };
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

    #compareInputs(myDecisionTableNode, otherDoc) {
        const missingInputIds = [];
        const changedInputIds = [];
        const myInputNodes = myDecisionTableNode.getElementsByTagName('input');
        for (const myInputNode of myInputNodes) {
            const id = myInputNode.getAttribute('id');
            const otherInputNode = otherDoc.getElementById(id);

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

    #compareOutputs(myDecisionTableNode, otherDoc) {
        const missingOutputLabels = [];
        const changedOutputLabels = [];
        const myOutputNodes = myDecisionTableNode.getElementsByTagName('output');
        for (const myOutputNode of myOutputNodes) {
            const id = myOutputNode.getAttribute('id');
            const label = myOutputNode.getAttribute('label');
            const otherOutputNode = otherDoc.getElementById(id);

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

    #compareRules(myDecisionTableNode, otherDoc) {
        const missingRuleIds = [];
        const changedRuleIdToDiffsMap = new Map();
        const myRuleNodes = myDecisionTableNode.getElementsByTagName('rule');

        for (const myRuleNode of myRuleNodes) {
            const id = myRuleNode.getAttribute('id');
            const otherRuleNode = otherDoc.getElementById(id);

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
        return markupOf(entry).replace(/ id="[^"]*"/g, '');
    }
}
