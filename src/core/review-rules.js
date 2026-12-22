// The review rule catalogue and the review profile (FEAT-0040): which changes the
// differ flags, at which level, and why. Loaded in the content scope and on the differ
// page (resolving findings there), and kept free of chrome.* and DOM so any other
// scope can load it later.
//
// A rule row: { id, group, analyzer, title, defaultLevel, reason, match }. `match` is a
// matcher object or an array of them (any). Matcher keys, all optional, all must hold:
//   elementType[]  (for op 'typeChanged' also tested against `before`)
//   ownerType[], field[] (may contain null), op[]
//   group[]        the change's panel group (a nested value that has no owner of its own)
//   dialect        'c7' | 'c8', must be in change.dialects
//   literal        true: neither value is an expression
//   context        { key: allowed[] } (the change's fact may be a scalar or an array)
//   unless         a matcher that must NOT hold
// Every matcher that names a `field` also names an `ownerType` or `elementType`.
const REVIEW_LEVELS = Object.freeze(['hidden', 'minor', 'normal', 'warning', 'critical']);

const OTHER_CHANGE_RULE_ID = 'other.change';

const REVIEW_ANALYZER_TITLES = Object.freeze({ xml: 'Change review', handlers: 'Handler analysis' });

const BPMN_TASK_TYPES = Object.freeze(['bpmn:task', 'bpmn:userTask', 'bpmn:serviceTask', 'bpmn:scriptTask',
    'bpmn:sendTask', 'bpmn:receiveTask', 'bpmn:manualTask', 'bpmn:businessRuleTask']);
const BPMN_ACTIVITY_TYPES = Object.freeze([...BPMN_TASK_TYPES, 'bpmn:subProcess', 'bpmn:callActivity',
    'bpmn:transaction', 'bpmn:adHocSubProcess']);
const BPMN_EVENT_TYPES = Object.freeze(['bpmn:startEvent', 'bpmn:endEvent', 'bpmn:intermediateCatchEvent',
    'bpmn:intermediateThrowEvent', 'bpmn:boundaryEvent']);
const BPMN_GATEWAY_TYPES = Object.freeze(['bpmn:exclusiveGateway', 'bpmn:inclusiveGateway',
    'bpmn:parallelGateway', 'bpmn:eventBasedGateway', 'bpmn:complexGateway']);
const BPMN_FLOW_NODE_TYPES = Object.freeze([...BPMN_ACTIVITY_TYPES, ...BPMN_EVENT_TYPES, ...BPMN_GATEWAY_TYPES]);
const BPMN_MULTI_INSTANCE = 'bpmn:multiInstanceLoopCharacteristics';
const BPMN_DEFAULT_FLOW_OWNERS = Object.freeze(['bpmn:exclusiveGateway', 'bpmn:inclusiveGateway',
    'bpmn:complexGateway', ...BPMN_ACTIVITY_TYPES]);
const BPMN_MESSAGE_SITE_TYPES = Object.freeze([...BPMN_EVENT_TYPES, 'bpmn:receiveTask', 'bpmn:sendTask']);

function freezeDeep(value) {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(freezeDeep);
        Object.freeze(value);
    }
    return value;
}

// Order matters: it is the display order of the groups.
const REVIEW_RULE_GROUPS = freezeDeep([
    { id: 'labels', title: 'Labels & documentation' },
    { id: 'routing', title: 'Routing' },
    { id: 'integrations', title: 'Integrations' },
    { id: 'events', title: 'Events' },
    { id: 'execution', title: 'Execution' },
    { id: 'migration', title: 'Migration of running instances' },
    { id: 'dmn', title: 'DMN' },
    { id: 'handlers', title: 'Handler code' },
    { id: 'other', title: 'Other' }
]);

// Order matters: among equal levels the earlier row wins.
const REVIEW_RULES = freezeDeep([
    { id: 'labels.name', group: 'labels', analyzer: 'xml', title: 'Names', defaultLevel: 'minor',
        reason: 'Label text: shown to people, not evaluated by the engine',
        match: { ownerType: [...BPMN_ACTIVITY_TYPES, ...BPMN_EVENT_TYPES, ...BPMN_GATEWAY_TYPES,
            'bpmn:sequenceFlow', 'bpmn:participant', 'bpmn:lane'], field: ['name'], literal: true } },
    { id: 'labels.documentation', group: 'labels', analyzer: 'xml', title: 'Documentation', defaultLevel: 'minor',
        reason: 'Documentation: shown to people, not evaluated by the engine',
        match: { ownerType: ['bpmn:documentation'], unless: { elementType: ['bpmn:userTask'], dialect: 'c7' } } },
    { id: 'labels.artifact', group: 'labels', analyzer: 'xml', title: 'Text annotations and groups',
        defaultLevel: 'minor', reason: 'Text annotation or group: drawn for people, not executed',
        match: { elementType: ['bpmn:textAnnotation', 'bpmn:group'] } },
    { id: 'labels.annotation-link', group: 'labels', analyzer: 'xml', title: 'Text annotation links',
        defaultLevel: 'minor', reason: 'Links a text annotation: drawn for people, not executed',
        match: { elementType: ['bpmn:association'], context: { annotationLink: [true] } } },
    { id: 'labels.definition-name', group: 'labels', analyzer: 'xml', title: 'Error and escalation names',
        defaultLevel: 'minor', reason: 'Display name only: the engine matches the code, not the name',
        match: { ownerType: ['bpmn:error', 'bpmn:escalation'], field: ['name'] } },
    { id: 'labels.dmn-text', group: 'labels', analyzer: 'xml', title: 'DMN labels and descriptions',
        defaultLevel: 'minor', reason: 'Label or description: shown to people, not evaluated by the engine',
        match: [{ ownerType: ['decision'], field: ['name'] }, { ownerType: ['input', 'output'], field: ['label'] },
            { ownerType: ['description', 'annotationEntry'] }] },
    { id: 'routing.condition', group: 'routing', analyzer: 'xml', title: 'Flow conditions', defaultLevel: 'critical',
        reason: 'May change which path instances take: the condition of this flow changed',
        match: { elementType: ['bpmn:sequenceFlow'], ownerType: ['bpmn:conditionExpression'],
            context: { conditionEvaluated: [true] } } },
    { id: 'routing.gateway-type', group: 'routing', analyzer: 'xml', title: 'Gateway types', defaultLevel: 'critical',
        reason: 'May change how instances split or merge here: the gateway type changed',
        match: { op: ['typeChanged'], elementType: BPMN_GATEWAY_TYPES } },
    { id: 'routing.default-flow', group: 'routing', analyzer: 'xml', title: 'Default flows', defaultLevel: 'critical',
        reason: 'May change the path instances take when no condition matches: the default flow changed',
        match: { ownerType: BPMN_DEFAULT_FLOW_OWNERS, field: ['default'] } },
    { id: 'routing.endpoint', group: 'routing', analyzer: 'xml', title: 'Flow endpoints', defaultLevel: 'critical',
        reason: 'May send instances somewhere else: the flow now starts or ends at another element',
        match: { elementType: ['bpmn:sequenceFlow'], field: ['sourceRef', 'targetRef'] } },
    { id: 'routing.flow-added', group: 'routing', analyzer: 'xml', title: 'Added or removed flows', defaultLevel: 'warning',
        reason: 'May change the paths instances can take: a sequence flow was added or removed',
        match: { elementType: ['bpmn:sequenceFlow'], ownerType: ['bpmn:sequenceFlow'], field: [null], op: ['added', 'removed'] } },
    { id: 'routing.evaluation-order', group: 'routing', analyzer: 'xml', title: 'Condition order', defaultLevel: 'warning',
        reason: 'May pick another path when more than one condition holds: the conditions are evaluated in document order, and that order changed',
        match: { elementType: ['bpmn:exclusiveGateway'], ownerType: ['bpmn:exclusiveGateway'], field: ['outgoingOrder'],
            context: { evaluationOrderChanged: [true] } } },
    { id: 'integrations.implementation', group: 'integrations', analyzer: 'xml', title: 'Implementation and job type',
        defaultLevel: 'critical', reason: 'May run different code: the implementation or job type changed',
        match: [{ ownerType: ['bpmn:serviceTask', 'bpmn:sendTask', 'bpmn:businessRuleTask', 'bpmn:messageEventDefinition'],
            field: ['camunda:class', 'camunda:delegateExpression', 'camunda:expression', 'camunda:type', 'camunda:topic'] },
        { ownerType: ['zeebe:taskDefinition'], field: ['type'] }] },
    { id: 'integrations.called-element', group: 'integrations', analyzer: 'xml', title: 'Called process',
        defaultLevel: 'critical',
        reason: 'May start a different process or version: the called element or its version selection changed',
        match: [{ ownerType: ['bpmn:callActivity'], field: ['calledElement', 'camunda:calledElementBinding',
            'camunda:calledElementVersion', 'camunda:calledElementVersionTag', 'camunda:calledElementTenantId'] },
        { ownerType: ['zeebe:calledElement'], field: ['processId', 'bindingType', 'versionTag'] }] },
    { id: 'integrations.called-decision', group: 'integrations', analyzer: 'xml', title: 'Called decision',
        defaultLevel: 'critical',
        reason: 'May evaluate a different decision or version: the called decision or its version selection changed',
        match: [{ ownerType: ['bpmn:businessRuleTask'], field: ['camunda:decisionRef', 'camunda:decisionRefBinding',
            'camunda:decisionRefVersion', 'camunda:decisionRefVersionTag', 'camunda:decisionRefTenantId'] },
        { ownerType: ['zeebe:calledDecision'], field: ['decisionId', 'bindingType', 'versionTag'] }] },
    { id: 'integrations.mappings', group: 'integrations', analyzer: 'xml', title: 'Variable mappings and result variables',
        defaultLevel: 'warning',
        reason: 'May pass different data in or out: a variable mapping, the business key or a result variable changed',
        match: [{ group: ['Inputs', 'Outputs', 'In mappings', 'Out mappings', 'In mapping propagation', 'Out mapping propagation',
            'Input mapping', 'Output mapping', 'Input propagation', 'Output propagation'] },
        { ownerType: ['camunda:in'], field: ['businessKey'] },
        { ownerType: ['bpmn:serviceTask', 'bpmn:sendTask', 'bpmn:scriptTask', 'bpmn:businessRuleTask'],
            field: ['camunda:resultVariable', 'camunda:mapDecisionResult'] },
        { ownerType: ['zeebe:calledDecision'], field: ['resultVariable'] }] },
    { id: 'integrations.listeners', group: 'integrations', analyzer: 'xml', title: 'Listeners', defaultLevel: 'warning',
        reason: 'May run different code, or run it at another point: a listener changed',
        match: { group: ['Execution listeners', 'Task listeners'] } },
    { id: 'integrations.job-headers', group: 'integrations', analyzer: 'xml', title: 'Job headers', defaultLevel: 'warning',
        reason: 'May change what the job worker reads: a task header changed',
        match: { ownerType: ['zeebe:header'] } },
    { id: 'events.message', group: 'events', analyzer: 'xml', title: 'Message correlation', defaultLevel: 'critical',
        reason: 'Message correlation: may stop matching the messages it used to, because the message name or correlation key changed',
        match: [{ ownerType: ['bpmn:message'], field: ['name'] }, { ownerType: ['zeebe:subscription'], field: ['correlationKey'] },
            { ownerType: ['bpmn:messageEventDefinition', 'bpmn:receiveTask', 'bpmn:sendTask'], field: ['messageRef'] }]
            .map(matcher => ({ ...matcher, elementType: BPMN_MESSAGE_SITE_TYPES })) },
    { id: 'events.signal', group: 'events', analyzer: 'xml', title: 'Signal broadcast', defaultLevel: 'critical',
        reason: 'Signal broadcast: throws and catches may stop meeting, because the signal changed',
        match: [{ ownerType: ['bpmn:signal'], field: ['name'] }, { ownerType: ['bpmn:signalEventDefinition'], field: ['signalRef'] }]
            .map(matcher => ({ ...matcher, elementType: BPMN_EVENT_TYPES })) },
    { id: 'events.error', group: 'events', analyzer: 'xml', title: 'Error matching', defaultLevel: 'critical',
        reason: 'Error matching: may throw or catch a different error, because the error code or the referenced error changed',
        match: [{ ownerType: ['bpmn:error'], field: ['errorCode'] },
            { ownerType: ['bpmn:errorEventDefinition', 'camunda:errorEventDefinition'], field: ['errorRef'] }]
            .map(matcher => ({ ...matcher, elementType: [...BPMN_EVENT_TYPES, ...BPMN_TASK_TYPES] })) },
    { id: 'events.escalation', group: 'events', analyzer: 'xml', title: 'Escalation matching', defaultLevel: 'critical',
        reason: 'Escalation matching: may throw or catch a different escalation, because the escalation code or the referenced escalation changed',
        match: [{ ownerType: ['bpmn:escalation'], field: ['escalationCode'] },
            { ownerType: ['bpmn:escalationEventDefinition'], field: ['escalationRef'] }]
            .map(matcher => ({ ...matcher, elementType: BPMN_EVENT_TYPES })) },
    { id: 'events.interrupting', group: 'events', analyzer: 'xml', title: 'Interrupting and non-interrupting events',
        defaultLevel: 'critical',
        reason: 'May cancel work it used to leave running, or the reverse: the event switched between interrupting and non-interrupting',
        match: [{ ownerType: ['bpmn:boundaryEvent'], field: ['cancelActivity'], context: { interruptible: [true] } },
            { ownerType: ['bpmn:startEvent'], field: ['isInterrupting'], context: { interruptible: [true] } }] },
    { id: 'events.timer-date', group: 'events', analyzer: 'xml', title: 'Timer dates', defaultLevel: 'warning',
        reason: 'May fire at another time: the timer date changed',
        match: { elementType: BPMN_EVENT_TYPES, ownerType: ['bpmn:timeDate'] } },
    { id: 'events.timer-duration', group: 'events', analyzer: 'xml', title: 'Timer durations', defaultLevel: 'warning',
        reason: 'May fire at another time: the timer duration changed',
        match: { elementType: BPMN_EVENT_TYPES, ownerType: ['bpmn:timeDuration'] } },
    { id: 'events.timer-cycle', group: 'events', analyzer: 'xml', title: 'Timer cycles', defaultLevel: 'warning',
        reason: 'May fire at other times: the timer cycle changed',
        match: { elementType: BPMN_EVENT_TYPES, ownerType: ['bpmn:timeCycle'] } },
    { id: 'events.attached-to', group: 'events', analyzer: 'xml', title: 'Boundary event attachment',
        defaultLevel: 'critical',
        reason: 'May catch events of another activity instead of this one: the boundary event is attached elsewhere',
        match: { ownerType: ['bpmn:boundaryEvent'], field: ['attachedToRef'] } },
    { id: 'execution.multi-instance', group: 'execution', analyzer: 'xml', title: 'Multi-instance loop',
        defaultLevel: 'critical',
        reason: 'May change how many times this activity runs, in which order or when it stops: the multi-instance loop, its mode or its completion condition changed',
        match: [{ group: ['Multi-instance'], context: { loopOnBothSides: [false] } },
            { ownerType: [BPMN_MULTI_INSTANCE], field: ['isSequential'] }, { ownerType: ['bpmn:completionCondition'] }] },
    { id: 'execution.multi-instance-data', group: 'execution', analyzer: 'xml', title: 'Multi-instance data',
        defaultLevel: 'warning',
        reason: 'May iterate over other items or collect other results: the multi-instance collection, cardinality or element variables changed',
        match: [{ ownerType: [BPMN_MULTI_INSTANCE], field: ['camunda:collection', 'camunda:elementVariable'] },
            { ownerType: ['bpmn:loopCardinality'] }, { ownerType: ['zeebe:loopCharacteristics'] }] },
    { id: 'execution.script', group: 'execution', analyzer: 'xml', title: 'Scripts', defaultLevel: 'warning',
        reason: 'May compute something else: the script, its language or its result variable changed',
        match: [{ ownerType: ['bpmn:scriptTask'], field: ['scriptFormat', 'camunda:resource'] }, { ownerType: ['bpmn:script'] },
            { ownerType: ['zeebe:script'], field: ['expression', 'resultVariable'] }] },
    { id: 'execution.async', group: 'execution', analyzer: 'xml', title: 'Asynchronous continuations and retries',
        defaultLevel: 'warning',
        reason: 'May change where instances wait, how they retry or whether their jobs run in parallel: an asynchronous continuation, job exclusivity or retry setting changed',
        match: [{ ownerType: [...BPMN_FLOW_NODE_TYPES, BPMN_MULTI_INSTANCE],
            field: ['camunda:asyncBefore', 'camunda:asyncAfter', 'camunda:async'] },
        { ownerType: [...BPMN_FLOW_NODE_TYPES, BPMN_MULTI_INSTANCE], field: ['camunda:exclusive'],
            context: { asynchronous: [true] } },
        { ownerType: ['camunda:failedJobRetryTimeCycle'] }, { ownerType: ['zeebe:taskDefinition'], field: ['retries'] }] },
    { id: 'migration.wait-state', group: 'migration', analyzer: 'xml', title: 'Removed or retyped wait states',
        defaultLevel: 'warning',
        reason: 'If you migrate running instances, those waiting here need an explicit mapping or cannot be migrated: an element where instances can wait was removed or changed type',
        match: [{ ownerType: BPMN_FLOW_NODE_TYPES, field: [null], op: ['removed'], context: { baseWait: ['state'] } },
            { elementType: BPMN_FLOW_NODE_TYPES, op: ['typeChanged'], context: { baseWait: ['state'] } }] },
    { id: 'migration.subscription', group: 'migration', analyzer: 'xml', title: 'Removed event subscriptions',
        defaultLevel: 'warning',
        reason: 'If you migrate running instances, the event subscriptions they hold here may be lost unless you map them: a boundary or event-subprocess start event was removed',
        match: { ownerType: ['bpmn:boundaryEvent', 'bpmn:startEvent'], field: [null], op: ['removed'],
            context: { baseWait: ['subscription'] } } },
    { id: 'dmn.hit-policy', group: 'dmn', analyzer: 'xml', title: 'Hit policy', defaultLevel: 'critical',
        reason: 'May return different results: the hit policy or its aggregation changed',
        match: [{ ownerType: ['decisionTable'], field: ['hitPolicy'] },
            { ownerType: ['decisionTable'], field: ['aggregation'], context: { hitPolicy: ['COLLECT'] } }] },
    { id: 'dmn.rule-order', group: 'dmn', analyzer: 'xml', title: 'Rule order', defaultLevel: 'critical',
        reason: 'Rule order matters here: under FIRST another rule may win, under RULE ORDER the matches come back in another order',
        match: { ownerType: ['decisionTable'], field: ['ruleOrder'], context: { hitPolicy: ['FIRST', 'RULE ORDER'] } } },
    { id: 'dmn.rule-added', group: 'dmn', analyzer: 'xml', title: 'Added or removed rules', defaultLevel: 'warning',
        reason: 'May return different results: a rule was added or removed',
        match: { elementType: ['rule'], ownerType: ['rule'], field: [null], op: ['added', 'removed'] } },
    { id: 'dmn.column-definition', group: 'dmn', analyzer: 'xml', title: 'Input expressions and output names',
        defaultLevel: 'critical',
        reason: 'May evaluate differently, or break callers that read the result by name: an input expression or type, or an output name or type changed',
        match: [{ ownerType: ['inputExpression'], field: ['text', 'typeRef', 'expressionLanguage'] },
            { ownerType: ['input'], field: ['camunda:inputVariable'] },
            { ownerType: ['output'], field: ['name', 'typeRef'] }] },
    { id: 'dmn.entry', group: 'dmn', analyzer: 'xml', title: 'Rule entries', defaultLevel: 'warning',
        reason: 'May match other inputs or return other values: an entry of this rule changed',
        match: { elementType: ['rule'], ownerType: ['inputEntry', 'outputEntry'] } },
    { id: 'dmn.column-added', group: 'dmn', analyzer: 'xml', title: 'Added or removed columns', defaultLevel: 'critical',
        reason: 'May evaluate differently, or break callers that read the result: a column was added or removed',
        match: { elementType: ['input', 'output'], ownerType: ['input', 'output'], field: [null], op: ['added', 'removed'] } },
    { id: 'handlers.changed', group: 'handlers', analyzer: 'handlers', title: 'Changed handlers',
        defaultLevel: 'warning', reason: 'Handler code changed in the compared changes',
        match: { op: ['changed'] } },
    { id: OTHER_CHANGE_RULE_ID, group: 'other', analyzer: 'xml', title: 'Other change',
        defaultLevel: 'normal', reason: 'Other change' }
]);

function reviewLevelRank(level) {
    return REVIEW_LEVELS.indexOf(level);
}

// An expression is evaluated by the engine, so a change to it is never a plain text edit.
function isReviewExpression(value) {
    return typeof value === 'string' && (value.includes('${') || value.includes('#{') || value.startsWith('='));
}

// The profile entry of the one switch over the whole review (FEAT-0047): { enabled: false } turns it
// off and leaves the overrides of the rules as they are. Not a group or rule id.
const REVIEW_SWITCH_ID = 'all';

// profile: a normalized one.
function isReviewOn(profile) {
    return profile[REVIEW_SWITCH_ID]?.enabled ?? true;
}

const REVIEW_PROFILE_ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)?$/;
const REVIEW_PROFILE_MAX_ID_LENGTH = 64;
const REVIEW_PROFILE_MAX_ENTRIES = 500;

// A profile from storage, an import or the wire reads as overrides only: what it
// cannot read is dropped, never thrown on.
function normalizeReviewProfile(raw) {
    const profile = {};
    try {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            return profile;
        }
        let count = 0;
        for (const [id, entry] of Object.entries(raw)) {
            if (count >= REVIEW_PROFILE_MAX_ENTRIES) {
                break;
            }
            if (id.length > REVIEW_PROFILE_MAX_ID_LENGTH || !REVIEW_PROFILE_ID.test(id) || !entry || typeof entry !== 'object' || Array.isArray(entry)) {
                continue;
            }
            const override = {};
            if (typeof entry.enabled === 'boolean') {
                override.enabled = entry.enabled;
            }
            if (typeof entry.level === 'string' && REVIEW_LEVELS.includes(entry.level)) {
                override.level = entry.level;
            }
            if (Object.keys(override).length > 0) {
                profile[id] = override;
                count++;
            }
        }
    } catch {
        return {};
    }
    return profile;
}

function contextMatches(context = {}, change) {
    return Object.entries(context).every(([key, allowed]) =>
        [].concat(change.context?.[key]).some(value => allowed.includes(value)));
}

function matchesReviewRule(match, change) {
    if (Array.isArray(match)) {
        return match.some(each => matchesReviewRule(each, change));
    }
    const allows = (list, value) => list === undefined || list.includes(value);
    const typeMatches = allows(match.elementType, change.elementType)
        || (change.op === 'typeChanged' && allows(match.elementType, change.before));
    return typeMatches
        && allows(match.ownerType, change.ownerType)
        && allows(match.field, change.field)
        && allows(match.op, change.op)
        && allows(match.group, change.group)
        && (!match.dialect || change.dialects.includes(match.dialect))
        && (!match.literal || ![change.before, change.after].some(isReviewExpression))
        && contextMatches(match.context, change)
        && !(match.unless && matchesReviewRule(match.unless, change));
}

// Ids of the rules of one analyzer that match the change, in catalogue order. The
// fallback row has no matcher and is never listed.
function matchingReviewRuleIds(change, analyzerId, rules = REVIEW_RULES) {
    return rules
        .filter(rule => rule.analyzer === analyzerId && rule.match && matchesReviewRule(rule.match, change))
        .map(rule => rule.id);
}
