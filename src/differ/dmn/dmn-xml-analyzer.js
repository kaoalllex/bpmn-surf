// The DMN twin of BpmnXmlAnalyzer: the same base -> head mapping over the decision table's rows,
// columns and header; a table has no diagram section, so every id of the shown decision is displayed.
class DmnXmlAnalyzer {
    static ID = 'xml';

    #comparator;

    constructor(comparator) {
        this.#comparator = comparator;
    }

    run({ baseXml, headXml, decisionId, headDiff, baseDiff }) {
        headDiff ??= this.#comparator.compare(headXml, baseXml, decisionId);
        baseDiff ??= headDiff.counterpartId
            ? this.#comparator.compare(baseXml, headXml, headDiff.counterpartId) : DmnXmlComparator.emptyDiff();
        const removedIds = new Set([...baseDiff.missingInputIds, ...baseDiff.missingOutputIds, ...baseDiff.missingRuleIds]);
        const addedIds = new Set([...headDiff.missingInputIds, ...headDiff.missingOutputIds, ...headDiff.missingRuleIds]);
        const dialects = { base: detectCamundaDialect(baseXml).id, head: detectCamundaDialect(headXml).id };
        const order = BpmnXmlAnalyzer.mergedOrder(parseXml(baseXml), parseXml(headXml));

        // The other decisions of the file are not on screen: their changes are only logged (FEAT-0045).
        const notShownIds = new Set([...headDiff.changedOtherDecisionIds, ...baseDiff.changedOtherDecisionIds]);
        const records = [
            ...headDiff.changes.map(change => ({ change, flipped: false })),
            ...baseDiff.changes.filter(change => removedIds.has(change.elementId)).map(change => ({ change, flipped: true }))
        ].filter(({ change }) => !notShownIds.has(change.elementId));
        const claims = records.map(({ change, flipped }) => {
            const side = removedIds.has(change.elementId) ? 'base' : addedIds.has(change.elementId) ? 'head' : 'both';
            const reviewChange = BpmnXmlAnalyzer.toReviewChange(change, flipped, side, dialects);
            return { change: reviewChange, ruleIds: matchingReviewRuleIds(reviewChange, DmnXmlAnalyzer.ID),
                order: order.get(change.elementId) ?? order.get(change.elementId.split('/')[0]) ?? Number.MAX_SAFE_INTEGER };
        });
        return { claims, layoutChanged: false, order, aliases: BpmnXmlAnalyzer.aliasesOf(headDiff) };
    }
}
