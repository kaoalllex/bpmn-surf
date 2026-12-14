// The handler review analyzer (FEAT-0040): claims every element of either version whose handler
// key (implementation or listener) names a handler changed in the compared changes. Runs in the
// background: the changed-handler scan needs the network, the XML analyzer does not.
class HandlerAnalyzer {
    static ID = 'handlers';

    // Every process, its flow elements and those of nested sub-processes, each with its handler
    // keys. Elements without keys are kept, so an element's side does not depend on its keys.
    static elementsOf(definitions, dialect) {
        const rootElements = definitions?.rootElements ?? [];
        const participants = rootElements.filter(root => root.$type === 'bpmn:Collaboration')
            .flatMap(collaboration => collaboration.participants ?? []);
        const entry = (owner, bo) => ({ id: owner.id, type: HandlerAnalyzer.#tagType(owner.$type),
            keys: [...new Set([dialect.handlerKey(bo), ...dialect.listenerKeys(bo).map(listener => listener.key)]
                .filter(Boolean))] });
        const walk = flowElements => (flowElements ?? []).flatMap(bo => [entry(bo, bo), ...walk(bo.flowElements)]);
        return rootElements.filter(root => root.$type === 'bpmn:Process').flatMap(process => [
            // a process's own listeners sit on the pool that shows it, if any
            entry(participants.find(pool => pool.processRef?.id === process.id) ?? process, process),
            ...walk(process.flowElements)
        ]);
    }

    static claims(changedHandlers, elements, dialects, order) {
        const byId = new Map();
        for (const side of ['base', 'head']) {
            for (const { id, type, keys } of elements[side] ?? []) {
                const known = byId.get(id);
                byId.set(id, { type, sides: [...(known?.sides ?? []), side],
                    changed: known?.changed || keys.some(key => changedHandlers.has(key)) });
            }
        }
        return [...byId].filter(([, element]) => element.changed).map(([elementId, { type, sides }]) => {
            const change = { elementId, elementType: type, ownerType: type, field: 'handler', op: 'changed',
                before: null, after: null, side: sides.length === 2 ? 'both' : sides[0], group: null,
                dialects: [...new Set(sides.map(side => dialects[side]))].sort(), context: {} };
            return { change, ruleIds: matchingReviewRuleIds(change, HandlerAnalyzer.ID),
                order: order.get(elementId) ?? Number.MAX_SAFE_INTEGER };
        });
    }

    static async run({ moddle, baseXml, headXml, changedHandlers, dialect }) {
        // A parse error can quote the document, and this rejection is logged: keep only what is safe.
        const parse = xml => moddle.fromXML(xml).catch(error => {
            throw new Error(ConsoleLog.describeImportError(error));
        });
        const elementsOf = async xml =>
            (xml ? HandlerAnalyzer.elementsOf((await parse(xml)).rootElement, dialect) : []);
        const [base, head] = await Promise.all([elementsOf(baseXml), elementsOf(headXml)]);
        const dialects = { base: detectCamundaDialect(baseXml).id, head: detectCamundaDialect(headXml).id };
        const order = BpmnXmlAnalyzer.mergedOrder(parseXml(baseXml), parseXml(headXml));
        return { claims: HandlerAnalyzer.claims(changedHandlers, { base, head }, dialects, order) };
    }

    // moddle names types like 'bpmn:ServiceTask'; the review vocabulary uses the XML tag 'bpmn:serviceTask'
    static #tagType(type) {
        return type.replace(/:(.)/, (_, first) => `:${first.toLowerCase()}`);
    }
}
