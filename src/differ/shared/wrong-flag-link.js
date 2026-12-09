// FEAT-0040: "Wrong flag?" after a built-in finding's reason opens a prefilled GitHub issue.
// The issue carries the rule id, a standard element type, the Camunda dialect and the
// extension version, each from an allowlist: nothing else of the diagram. The link sends
// no Referer (noreferrer).
class WrongFlagLink {
    static TEXT = 'Wrong flag?';
    static TITLE = 'Report this flag on GitHub. Only the rule id, the element type, the Camunda dialect and the extension version are sent.';

    static #BPMN_TYPES = new Set([...BPMN_FLOW_NODE_TYPES, 'bpmn:sequenceFlow', 'bpmn:messageFlow', 'bpmn:association',
        'bpmn:participant', 'bpmn:lane', 'bpmn:process', 'bpmn:textAnnotation', 'bpmn:group',
        'bpmn:dataObjectReference', 'bpmn:dataStoreReference']);
    static #DMN_TYPES = new Set(['decision', 'decisionTable', 'input', 'output', 'rule']);
    static #DIALECTS = ['c7', 'c8'];
    static #VERSION = /^\d+(\.\d+){0,3}$/;

    // Never for a user-defined rule: its id is the user's own text.
    static isOffered(finding) {
        return finding.ruleId !== OTHER_CHANGE_RULE_ID && REVIEW_RULES.some(rule => rule.id === finding.ruleId);
    }

    // dialects: [base, head] dialect ids of the comparison.
    static fields(finding, { extensionVersion, dialects = [] } = {}) {
        const [base, head] = [dialects[0], dialects[1]]
            .map(id => (WrongFlagLink.#DIALECTS.includes(id) ? id : 'unknown'));
        return {
            rule: finding.ruleId,
            elementType: WrongFlagLink.#elementType(finding.elementType),
            camunda: base === head ? base : `${base} → ${head}`,
            extension: typeof extensionVersion === 'string' && WrongFlagLink.#VERSION.test(extensionVersion)
                ? extensionVersion : 'unknown'
        };
    }

    static #elementType(type) {
        if (WrongFlagLink.#BPMN_TYPES.has(type)) {
            return type;
        }
        return WrongFlagLink.#DMN_TYPES.has(type) ? `dmn:${type}` : 'unknown';
    }

    static urlFor(finding, context) {
        if (!WrongFlagLink.isOffered(finding)) {
            return null;
        }
        const { rule, elementType, camunda, extension } = WrongFlagLink.fields(finding, context);
        const body = [
            `Rule: ${rule}`,
            `Element type: ${elementType}`,
            `Camunda: ${camunda}`,
            `Extension: ${extension}`,
            '',
            '<!-- What did you expect instead? Nothing else from your diagram is included. -->'
        ].join('\n');
        return `${FEEDBACK_URL}/new?title=${encodeURIComponent(`Wrong flag: ${rule}`)}&body=${encodeURIComponent(body)}`;
    }

    static createElement(finding, context) {
        const url = WrongFlagLink.urlFor(finding, context);
        if (!url) {
            return null;
        }
        const link = document.createElement('a');
        link.className = 'wrong-flag-link';
        link.textContent = WrongFlagLink.TEXT;
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = WrongFlagLink.TITLE;
        return link;
    }
}
