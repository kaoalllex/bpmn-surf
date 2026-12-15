// The XML review analyzer (FEAT-0040): maps the comparator's typed changes (oriented other -> mine)
// to base -> head over both sides and attaches the rule ids that claim each change.
// Pure: it neither paints nor resolves levels (ReviewFindings does).
class BpmnXmlAnalyzer {
    static ID = 'xml';

    #comparator;

    constructor(comparator) {
        this.#comparator = comparator;
    }

    // headDiff = compare(headXml, baseXml), baseDiff = compare(baseXml, headXml); each is computed
    // here only when not passed, so a caller that keeps both never compares again.
    run({ baseXml, headXml, headDiff, baseDiff }) {
        headDiff ??= this.#comparator.compare(headXml, baseXml);
        baseDiff ??= this.#comparator.compare(baseXml, headXml);
        const baseDoc = parseXml(baseXml);
        const headDoc = parseXml(headXml);
        const removedIds = new Set([...baseDiff.missingShapeIds, ...baseDiff.missingRowIds]);
        const addedIds = new Set([...headDiff.missingShapeIds, ...headDiff.missingRowIds]);
        const dialects = { base: detectCamundaDialect(baseXml).id, head: detectCamundaDialect(headXml).id };
        const order = BpmnXmlAnalyzer.mergedOrder(baseDoc, headDoc);
        const displayable = [baseDoc, headDoc].map(doc => BpmnXmlAnalyzer.displayedIds(doc));

        const records = [
            ...headDiff.changes.map(change => ({ change, flipped: false, doc: headDoc, displayed: displayable[1] })),
            ...baseDiff.changes.filter(change => removedIds.has(change.elementId))
                .map(change => ({ change, flipped: true, doc: baseDoc, displayed: displayable[0] }))
        ];
        const seen = new Set();
        const baseWaits = new Map();
        // counted on the first joining gateway, then reused: one scan of the flows per comparison
        let incoming = null;
        const incomingOf = id => {
            incoming ??= BpmnXmlAnalyzer.#incomingCounts(baseDoc);
            return incoming.get(id) ?? 0;
        };
        const claims = [];
        // an element drawn on no plane: its id -> the owner its findings sit on
        const owners = new Map();
        // a head owner the base draws elsewhere (a plane only one version has) -> the base's owner
        const baseIds = new Map();
        for (const { change, flipped, doc, displayed } of records) {
            const elementId = BpmnXmlAnalyzer.displayedOwner(doc, displayed, change.elementId);
            if (elementId !== change.elementId) {
                owners.set(change.elementId, elementId);
            }
            const baseId = flipped ? elementId : BpmnXmlAnalyzer.displayedOwner(baseDoc, displayable[0], elementId);
            if (baseId !== elementId) {
                baseIds.set(elementId, baseId);
            }
            const side = removedIds.has(elementId) ? 'base' : addedIds.has(elementId) ? 'head' : 'both';
            const elementType = elementId === change.elementId ? change.elementType
                : doc.getElementById(elementId)?.tagName ?? change.elementType;
            const reviewChange = BpmnXmlAnalyzer.toReviewChange({ ...change, elementId, elementType }, flipped, side, dialects);
            if (!baseWaits.has(change.elementId)) {
                baseWaits.set(change.elementId, BpmnXmlAnalyzer.baseWaitOf(baseDoc, change.elementId, dialects.base, incomingOf));
            }
            const baseWait = baseWaits.get(change.elementId);
            if (baseWait) {
                reviewChange.context = { ...reviewChange.context, baseWait };
            }
            const ruleIds = matchingReviewRuleIds(reviewChange, BpmnXmlAnalyzer.ID);
            const key = JSON.stringify([elementId, reviewChange.ownerType, reviewChange.field, reviewChange.op,
                reviewChange.before, reviewChange.after, reviewChange.ref?.id, ruleIds]);
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            claims.push({ change: reviewChange, ruleIds,
                order: order.get(elementId) ?? Number.MAX_SAFE_INTEGER });
        }
        return { claims, layoutChanged: headDiff.layoutChanged, order, aliases: BpmnXmlAnalyzer.aliasesOf(headDiff),
            owners, baseIds };
    }

    // base id -> head id of the elements the head diff paired under another id
    static aliasesOf(headDiff) {
        return new Map([...(headDiff.pairedIds ?? [])].map(([headId, baseId]) => [baseId, headId]));
    }

    // flipped: the record is oriented base -> mine, so before = mine and added <-> removed
    static toReviewChange(change, flipped, side, dialects) {
        const { mine, other, ...rest } = change;
        const [before, after] = flipped ? [mine, other] : [other, mine];
        const op = flipped ? { added: 'removed', removed: 'added' }[change.op] ?? change.op : change.op;
        const carrying = [before !== null && 'base', after !== null && 'head'].filter(Boolean);
        const sides = carrying.length > 0 ? carrying : side === 'both' ? ['base', 'head'] : [side];
        return { ...rest, op, before, after, side,
            dialects: [...new Set(sides.map(each => dialects[each]))].sort() };
    }

    // Where instances wait on this element of the base document: 'state' (they sit on it),
    // 'subscription' (an event subscription they hold) or null.
    // incomingOf(id): the number of sequence flows into id.
    static baseWaitOf(doc, id, dialect, incomingOf = each => BpmnXmlAnalyzer.#incomingCounts(doc).get(each) ?? 0) {
        const node = doc.getElementById(id);
        let process = node;
        while (process && process.tagName !== 'bpmn:process') {
            process = process.parentNode;
        }
        if (!node || process?.getAttribute('isExecutable') !== 'true') {
            return null;
        }
        const tag = node.tagName;
        const child = name => Array.from(node.children).find(each => each.tagName === name);
        if (tag === 'bpmn:boundaryEvent'
            || (tag === 'bpmn:startEvent' && node.parentNode.tagName === 'bpmn:subProcess'
                && node.parentNode.getAttribute('triggeredByEvent') === 'true')) {
            return 'subscription';
        }
        if (['bpmn:userTask', 'bpmn:receiveTask', 'bpmn:intermediateCatchEvent', 'bpmn:eventBasedGateway',
            'bpmn:callActivity'].includes(tag)) {
            return 'state';
        }
        if (tag === 'bpmn:parallelGateway') {
            return incomingOf(id) >= 2 ? 'state' : null;
        }
        if (dialect === 'c7') {
            const isAsync = each => ['asyncBefore', 'asyncAfter', 'async'].some(name => each?.getAttribute(`camunda:${name}`) === 'true');
            const external = [node, child('bpmn:messageEventDefinition')].some(each => each?.getAttribute('camunda:type') === 'external');
            return isAsync(node) || isAsync(child('bpmn:multiInstanceLoopCharacteristics')) || external ? 'state' : null;
        }
        return dialect === 'c8' && Array.from(child('bpmn:extensionElements')?.children ?? [])
            .some(each => each.tagName === 'zeebe:taskDefinition') ? 'state' : null;
    }

    static #incomingCounts(doc) {
        const counts = new Map();
        for (const flow of doc.getElementsByTagName('bpmn:sequenceFlow')) {
            const target = flow.getAttribute('targetRef');
            counts.set(target, (counts.get(target) ?? 0) + 1);
        }
        return counts;
    }

    // One merged document order of every id: the head ids in head order; an id only the base has
    // sits right after the nearest preceding base id the head also has.
    static mergedOrder(baseDoc, headDoc) {
        const idsOf = doc => Array.from(doc.querySelectorAll('[id]'), node => node.getAttribute('id'));
        const headIds = idsOf(headDoc);
        const headSet = new Set(headIds);
        const after = new Map();
        let anchor = null;
        for (const id of idsOf(baseDoc)) {
            if (headSet.has(id)) {
                anchor = id;
            } else {
                after.set(anchor, [...(after.get(anchor) ?? []), id]);
            }
        }
        const merged = [...(after.get(null) ?? [])];
        headIds.forEach(id => merged.push(id, ...(after.get(id) ?? [])));
        const order = new Map();
        merged.forEach(id => order.has(id) || order.set(id, order.size));
        return order;
    }

    // null: the document has no diagram section, every id counts as displayed
    static displayedIds(doc) {
        const shapes = Array.from(doc.querySelectorAll('BPMNShape, BPMNEdge'));
        return shapes.length === 0 ? null
            : new Set(shapes.map(shape => shape.getAttribute('bpmnElement')));
    }

    // The nearest displayed element with an id; a process stands for the pool that holds it
    static displayedOwner(doc, displayed, id) {
        const isProcess = node => node.tagName === 'bpmn:process';
        for (let node = doc.getElementById(id); node && node.nodeType === Node.ELEMENT_NODE; node = node.parentNode) {
            const nodeId = node.getAttribute('id');
            if (!nodeId) {
                continue;
            }
            if (!displayed || displayed.has(nodeId)) {
                return nodeId;
            }
            if (isProcess(node)) {
                const holder = Array.from(doc.getElementsByTagName('bpmn:participant'))
                    .find(pool => pool.getAttribute('processRef') === nodeId);
                return holder?.getAttribute('id') ?? nodeId;
            }
        }
        return id;
    }
}
