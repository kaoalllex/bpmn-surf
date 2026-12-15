// Semantic comparison of two BPMN XML documents.
// Produces a diff result object without touching the page DOM or bpmn-js.
class BpmnXmlComparator {
    static #PROCESS_TAG_NAME = 'bpmn:process';
    static #SUBPROCESS_TAG_NAME = 'bpmn:subProcess';
    static #PARTICIPANT_TAG_NAME = 'bpmn:participant';
    static #COLLABORATION_TAG_NAME = 'bpmn:collaboration';
    static #MESSAGE_TAG_NAME = 'bpmn:message';
    static #ESCALATION_TAG_NAME = 'bpmn:escalation';
    static #ERROR_TAG_NAME = 'bpmn:error';
    // Children that describe the subprocess itself, not the flow inside it
    static #SUBPROCESS_OWN_CHILD_TAG_NAMES = [
        'bpmn:documentation',
        'bpmn:multiInstanceLoopCharacteristics',
        'bpmn:extensionElements'
    ];
    // Children that describe the process itself, not the flow inside it
    static #PROCESS_OWN_CHILD_TAG_NAMES = [
        'bpmn:documentation',
        'bpmn:extensionElements'
    ];

    static #ROW_TAG_NAMES = [
        'bpmn:sequenceFlow',
        'bpmn:messageFlow',
        'bpmn:association'
    ];

    static #CONNECTOR_TAG_NAMES = [
        'bpmn:incoming',
        'bpmn:outgoing'
    ];

    // Tags whose text is an expression: whitespace outside string literals is insignificant
    static #EXPRESSION_TAG_NAMES = [
        'bpmn:conditionExpression'
    ];

    static #WORD_CHAR = /[\p{L}\p{N}_$]/u;
    static #WHITESPACE_CHAR = /\s/;

    // An absent attribute means its schema default, so stating the default is no change
    static #ATTRIBUTE_DEFAULTS = new Map([
        ['isInterrupting', 'true'],
        ['cancelActivity', 'true'],
        ['camunda:isStartableInTasklist', 'true'],
        ['isSequential', 'false'],
        // camunda-bpmn-moddle AsyncCapable
        ['camunda:asyncBefore', 'false'],
        ['camunda:asyncAfter', 'false'],
        ['camunda:exclusive', 'true'],
        // zeebe-bpmn-moddle (bare attributes on zeebe: elements); retries has no
        // moddle default, but 3 is the engine's and Camunda Modeler always writes it
        ['propagateAllParentVariables', 'true'],
        ['bindingType', 'latest'],
        ['retries', '3']
    ]);

    // Extension containers whose entries are diffed one by one
    static #CONTAINER_TAG_NAMES = [
        'bpmn:extensionElements',
        'camunda:inputOutput',
        'zeebe:ioMapping',
        'zeebe:taskHeaders',
        'zeebe:properties',
        'zeebe:executionListeners',
        'zeebe:taskListeners'
    ];

    static #SCOPE_TAG_NAMES = [BpmnXmlComparator.#PROCESS_TAG_NAME, BpmnXmlComparator.#SUBPROCESS_TAG_NAME];
    static #IGNORED_DIFF_PROPERTY_GROUP = '_ignored_';
    // No property group to highlight, but the panel's header text does change
    // (e.g. "Timer boundary event" -> "Timer boundary event (non interrupting)"),
    // so the header itself gets the 'changed' colour, the same way a type change does.
    static #HEADER_DIFF_PROPERTY_GROUP = '_header_';


    /**
     * List-based property groups whose changed entries are highlighted
     * individually in the panel (not only as a whole group). For each group:
     * how to extract its entries from a node and which attribute is the entry's
     * panel label (the value shown in the list item header).
     *   tag       — entry element tag
     *   keyAttr   — attribute used as the list item label / match key
     *   parentTag — wrapping element inside extensionElements (Inputs/Outputs)
     *   skip      — entries handled by other panel groups (not in this list)
     */
    static #LIST_GROUP_CONFIG = new Map([
        ['In mappings', {
            tag: 'camunda:in', keyAttr: 'target',
            skip: (e) => e.hasAttribute('businessKey') || e.getAttribute('variables') === 'all'
        }],
        ['Out mappings', {
            tag: 'camunda:out', keyAttr: 'target',
            skip: (e) => e.getAttribute('variables') === 'all'
        }],
        ['Inputs', {
            tag: 'camunda:inputParameter', keyAttr: 'name', parentTag: 'camunda:inputOutput'
        }],
        ['Outputs', {
            tag: 'camunda:outputParameter', keyAttr: 'name', parentTag: 'camunda:inputOutput'
        }],
        ['Extension properties', {
            tag: ['camunda:property', 'zeebe:property'], keyAttr: 'name',
            parentTag: ['camunda:properties', 'zeebe:properties']
        }],
        ['Input mapping', {
            tag: 'zeebe:input', keyAttr: 'target', parentTag: 'zeebe:ioMapping'
        }],
        ['Output mapping', {
            tag: 'zeebe:output', keyAttr: 'target', parentTag: 'zeebe:ioMapping'
        }],
        ['Headers', {
            tag: 'zeebe:header', keyAttr: 'key', parentTag: 'zeebe:taskHeaders'
        }]
    ]);

    /**
     * key: diff name mask
     * value: property group name
     */
    static #DIFF_TO_PROPERTY_GROUP_MAP = new Map([
        ['name', 'General'],

        // the textAnnotation's child elem
        ['bpmn:text', 'General'],

        ['camunda:exclusive', 'Asynchronous continuations'],
        ['camunda:asyncBefore', 'Asynchronous continuations'],
        ['camunda:asyncAfter', 'Asynchronous continuations'],

        // the whole element added/removed (the multi-instance marker toggled)
        ['bpmn:multiInstanceLoopCharacteristics', 'Multi-instance'],
        ['camunda:collection', 'Multi-instance'],
        ['camunda:elementVariable', 'Multi-instance'],
        ['bpmn:loopCardinality', 'Multi-instance'],
        ['bpmn:completionCondition', 'Multi-instance'],
        ['bpmn:multiInstanceLoopCharacteristics/camunda:failedJobRetryTimeCycle', 'Multi-instance'],
        // the multi-instance body's own async flags, not the activity's
        ['bpmn:multiInstanceLoopCharacteristics/camunda:asyncBefore', 'Multi-instance'],
        ['bpmn:multiInstanceLoopCharacteristics/camunda:asyncAfter', 'Multi-instance'],
        ['bpmn:multiInstanceLoopCharacteristics/camunda:exclusive', 'Multi-instance'],

        ['camunda:class', 'Implementation'],
        ['camunda:delegateExpression', 'Implementation'],
        ['camunda:expression', 'Implementation'],
        ['camunda:type', 'Implementation'],
        ['camunda:topic', 'Implementation'],
        ['camunda:taskPriority', 'External task'],

        ['bpmn:conditionExpression', 'Condition'],
        ['camunda:variableName', 'Condition'],
        ['bpmn:condition', 'Condition'],
        ['bpmn:conditionalEventDefinition', 'Condition'],

        ['camunda:in', 'In mappings'],
        ['camunda:in/source', 'In mappings'],
        ['camunda:in/target', 'In mappings'],
        ['camunda:in/sourceExpression', 'In mappings'],

        ['camunda:in/variables', 'In mapping propagation'],

        ['camunda:out', 'Out mappings'],
        ['camunda:out/variables', 'Out mapping propagation'],
        ['camunda:out/source', 'Out mappings'],
        ['camunda:out/target', 'Out mappings'],
        ['camunda:out/sourceExpression', 'Out mappings'],

        ['camunda:inputParameter', 'Inputs'],
        ['camunda:inputParameter/name', 'Inputs'],
        ['camunda:outputParameter', 'Outputs'],
        ['camunda:outputParameter/name', 'Outputs'],

        ['bpmn:escalationEventDefinition', 'Escalation'],
        ['bpmn:escalationEventDefinition/camunda:escalationCodeVariable', 'Escalation'],
        ['escalationRef', 'Escalation'],

        ['bpmn:error', 'Error'],
        ['bpmn:errorEventDefinition', 'Error'],
        ['errorRef', 'Error'],
        ['bpmn:errorEventDefinition/camunda:errorCodeVariable', 'Error'],
        ['bpmn:errorEventDefinition/camunda:errorMessageVariable', 'Error'],
        // an external task's error definitions, listed in their own panel group
        ['camunda:errorEventDefinition', 'Errors'],
        ['camunda:errorEventDefinition/errorRef', 'Errors'],
        ['camunda:errorEventDefinition/expression', 'Errors'],

        ['camunda:executionListener', 'Execution listeners'],
        ['camunda:executionListener/class', 'Execution listeners'],
        ['camunda:executionListener/delegateExpression', 'Execution listeners'],
        ['camunda:executionListener/expression', 'Execution listeners'],
        ['camunda:executionListener/event', 'Execution listeners'],

        ['camunda:taskListener', 'Task listeners'],
        ['camunda:taskListener/class', 'Task listeners'],
        ['camunda:taskListener/delegateExpression', 'Task listeners'],
        ['camunda:taskListener/expression', 'Task listeners'],
        ['camunda:taskListener/event', 'Task listeners'],

        ['camunda:field', 'Field injections'],
        ['camunda:field/name', 'Field injections'],
        ['camunda:field/stringValue', 'Field injections'],
        ['camunda:field/expression', 'Field injections'],
        // a field's value as a child element (see #diffNameOf)
        ['camunda:field/camunda:string', 'Field injections'],
        ['camunda:field/camunda:expression', 'Field injections'],

        ['bpmn:timerEventDefinition', 'Timer'],
        ['bpmn:timeDuration', 'Timer'],
        ['bpmn:timeCycle', 'Timer'],
        ['bpmn:timeDate', 'Timer'],

        ['calledElement', 'Called element'],
        ['businessKey', 'Called element'],
        ['bpmn:callActivity/camunda:calledElementBinding', 'Called element'],

        ['camunda:assignee', 'User assignment'],
        ['camunda:candidateGroups', 'User assignment'],
        ['camunda:candidateUsers', 'User assignment'],
        ['camunda:dueDate', 'User assignment'],
        ['camunda:followUpDate', 'User assignment'],
        ['camunda:priority', 'User assignment'],

        ['camunda:jobPriority', 'Job execution'],
        ['camunda:failedJobRetryTimeCycle', 'Job execution'],

        ['camunda:properties', 'Extension properties'],
        ['camunda:property', 'Extension properties'],
        ['camunda:property/name', 'Extension properties'],
        ['camunda:property/value', 'Extension properties'],

        ['camunda:formKey', 'Forms'],
        ['camunda:formRef', 'Forms'],
        ['camunda:formRefBinding', 'Forms'],
        ['camunda:formRefVersion', 'Forms'],

        ['camunda:formField', 'Form fields'],
        ['camunda:formField/label', 'Form fields'],

        ['messageRef', 'Message'],
        ['bpmn:messageEventDefinition', 'Message'],

        ['bpmn:documentation', 'Documentation'],

        // The process itself: its own panel when it has no pool, the pool's otherwise
        ['bpmn:process/id', 'General'],
        ['bpmn:participant/processRef', 'General'],
        ['isExecutable', 'General'],
        ['camunda:versionTag', 'General'],
        ['camunda:historyTimeToLive', 'History cleanup'],
        ['camunda:candidateStarterGroups', 'Candidate starter'],
        ['camunda:candidateStarterUsers', 'Candidate starter'],
        ['camunda:isStartableInTasklist', 'Tasklist'],

        // Camunda 8 (zeebe-bpmn-moddle). A zeebe: element keeps its attributes
        // unprefixed, so they fall back to the element's own row
        // (see #findDiffPropertyGroup) unless a row names the attribute.
        ['zeebe:versionTag', 'General'],
        ['zeebe:taskDefinition', 'Task definition'],
        ['zeebe:jobPriorityDefinition', 'Job priority'],
        ['zeebe:ioMapping', 'Input mapping'],
        ['zeebe:input', 'Input mapping'],
        ['zeebe:output', 'Output mapping'],
        ['zeebe:taskHeaders', 'Headers'],
        ['zeebe:header', 'Headers'],
        ['zeebe:properties', 'Extension properties'],
        ['zeebe:property', 'Extension properties'],
        ['zeebe:calledElement', 'Called element'],
        ['zeebe:calledElement/propagateAllParentVariables', 'Input propagation'],
        ['zeebe:calledElement/propagateAllChildVariables', 'Output propagation'],
        ['zeebe:calledDecision', 'Called decision'],
        ['zeebe:script', 'Script'],
        ['zeebe:loopCharacteristics', 'Multi-instance'],
        ['zeebe:userTask', 'Implementation'],
        ['zeebe:assignmentDefinition', 'Assignment'],
        ['zeebe:taskSchedule', 'Assignment'],
        ['zeebe:priorityDefinition', 'Assignment'],
        ['zeebe:formDefinition', 'Form'],
        ['zeebe:userTaskForm', 'Form'],
        ['zeebe:executionListeners', 'Execution listeners'],
        ['zeebe:executionListener', 'Execution listeners'],
        ['zeebe:taskListeners', 'Task listeners'],
        ['zeebe:taskListener', 'Task listeners'],

        // Properties to be ignored because there is no property group to highlight
        ['bpmn:terminateEventDefinition', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['bpmn:multiInstanceLoopCharacteristics/isSequential', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['bpmn:standardLoopCharacteristics', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['bpmn:boundaryEvent/attachedToRef', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        // No panel field for these, the element is still coloured and listed
        ['sourceRef', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['targetRef', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['default', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['categoryValueRef', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['signalRef', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['outgoingOrder', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['parent', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['bpmn:outputSet', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],
        ['bpmn:inputSet', BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP],

        // No dedicated field in the panel, but it does change the header text
        ['bpmn:boundaryEvent/cancelActivity', BpmnXmlComparator.#HEADER_DIFF_PROPERTY_GROUP],
        ['bpmn:startEvent/isInterrupting', BpmnXmlComparator.#HEADER_DIFF_PROPERTY_GROUP],
        // element template attributes: the template module is not loaded, so no group
        ['zeebe:modelerTemplate', BpmnXmlComparator.#HEADER_DIFF_PROPERTY_GROUP],
        ['zeebe:modelerTemplateVersion', BpmnXmlComparator.#HEADER_DIFF_PROPERTY_GROUP],
        ['zeebe:modelerTemplateIcon', BpmnXmlComparator.#HEADER_DIFF_PROPERTY_GROUP]
    ]);

    // attribute -> the tag of the definition it points at
    static #REFERENCED_DEFINITIONS = new Map([
        ['messageRef', 'bpmn:message'], ['escalationRef', 'bpmn:escalation'], ['errorRef', 'bpmn:error'],
        ['categoryValueRef', 'bpmn:categoryValue'], ['signalRef', 'bpmn:signal']
    ]);
    static #REFERENCE_ATTRIBUTES = new Set(['sourceRef', 'targetRef', 'default', 'attachedToRef',
        'messageRef', 'escalationRef', 'errorRef', 'signalRef', 'categoryValueRef', 'processRef']);
    static #DI_NAMESPACE = 'http://www.omg.org/spec/BPMN/20100524/DI';

    #pending = null; // typed changes of the element being compared
    #keyEntries = false; // inside a paired container: each entry's records take the entry's whole-node key
    #referencedChanges = new Map(); // changed definition id -> { type, records }
    #flowsBySource = new WeakMap(); // scope node -> source id -> its outgoing flows (#outgoingFlows)

    // Runs a comparison and gathers the typed changes it records
    #collect(compareFn) {
        const outer = this.#pending;
        this.#pending = [];
        let diffs;
        let records;
        try {
            diffs = compareFn();
        } finally {
            records = this.#pending;
            this.#pending = outer;
        }
        if (diffs && records.length === 0) {
            // nothing is lost: a change no emitter named
            records.push({ ownerType: null, field: null, key: null, op: 'changed', mine: null, other: null,
                evidence: 'unclassified' });
        }
        return { diffs, records };
    }

    #record(change) {
        this.#pending?.push(change);
    }

    static #opOf(field, mine, other) {
        if (mine !== null && other !== null) {
            return BpmnXmlComparator.#REFERENCE_ATTRIBUTES.has(field) ? 'retargeted' : 'changed';
        }
        return mine !== null ? 'added' : 'removed';
    }

    #stamp(record, elementId, elementType, myNode, otherNode) {
        const group = record.key ? this.#findDiffPropertyGroup(record.key) : null;
        const stamped = {
            elementId, elementType, ...record,
            group: group && group !== BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP
                && group !== BpmnXmlComparator.#HEADER_DIFF_PROPERTY_GROUP ? group : null
        };
        if (elementType === 'bpmn:sequenceFlow') {
            const source = myNode.ownerDocument.getElementById(myNode.getAttribute('sourceRef'));
            stamped.context = { ...record.context, conditionEvaluated: !['bpmn:parallelGateway', 'bpmn:eventBasedGateway'].includes(source?.tagName)
                && source?.getAttribute('default') !== elementId };
        } else if (elementType === 'bpmn:association') {
            const isAnnotation = (node, ref) => node.ownerDocument.getElementById(node.getAttribute(ref))
                ?.tagName === 'bpmn:textAnnotation';
            // every version present must link a note: a compensation link turned into a note link is not minor
            stamped.context = { ...record.context, annotationLink: [myNode, otherNode].filter(Boolean)
                .every(node => isAnnotation(node, 'sourceRef') || isAnnotation(node, 'targetRef')) };
        } else if ((elementType === 'bpmn:boundaryEvent' || elementType === 'bpmn:startEvent')
            && [myNode, otherNode].some(node => node && BpmnXmlComparator.#isInterruptible(node))) {
            stamped.context = { ...record.context, interruptible: true };
        }
        const loops = [myNode, otherNode].map(node => node && BpmnXmlComparator.#loopOf(node));
        if (loops.some(Boolean)) {
            stamped.context = { ...stamped.context, loopOnBothSides: loops.every(Boolean) };
        }
        if ([myNode, otherNode].some((node, index) => node && BpmnXmlComparator.#isAsynchronous(node, loops[index]))) {
            stamped.context = { ...stamped.context, asynchronous: true };
        }
        return stamped;
    }

    static #loopOf(node) {
        return Array.from(node.children).find(child => child.tagName === 'bpmn:multiInstanceLoopCharacteristics') ?? null;
    }

    // The element or its multi-instance body continues asynchronously
    static #isAsynchronous(node, loop) {
        return [node, loop].some(holder => holder
            && ['camunda:asyncBefore', 'camunda:asyncAfter', 'camunda:async'].some(name => holder.getAttribute(name) === 'true'));
    }

    // A boundary event or an event-subprocess start event whose trigger can be interrupting or not
    static #isInterruptible(node) {
        const definitions = Array.from(node.children).map(child => child.tagName);
        const has = names => names.some(name => definitions.includes(`bpmn:${name}EventDefinition`));
        if (node.tagName === 'bpmn:boundaryEvent') {
            return !has(['error', 'compensate', 'cancel']);
        }
        return node.parentNode?.tagName === 'bpmn:subProcess' && node.parentNode.getAttribute('triggeredByEvent') === 'true'
            && !has(['error', 'compensate']);
    }

    // A CDATA section is text; comments and processing instructions carry no value
    #isText(node) {
        return node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE;
    }

    // One record per attribute, text and node of a node only one side has
    #recordWholeNode(node, isMine) {
        if (BpmnXmlComparator.#CONTAINER_TAG_NAMES.includes(node.tagName)) {
            Array.from(node.children).filter(child => !this.#isEmptyExtension(child))
                .forEach(child => this.#recordWholeNode(child, isMine));
            return;
        }
        this.#recordNodeContent(node, isMine, this.#nodeToDiffs(node)[0]);
    }

    #recordNodeContent(node, isMine, key) {
        const before = this.#pending?.length;
        const add = (field, value) => this.#record({ ownerType: node.tagName, field, key,
            op: isMine ? 'added' : 'removed', mine: isMine ? value : null, other: isMine ? null : value });
        for (const attr of node.attributes) {
            if (attr.name !== 'id') {
                add(attr.name, attr.value);
            }
        }
        const text = Array.from(node.childNodes).filter(child => this.#isText(child))
            .map(child => child.nodeValue).join('');
        if (text.trim() !== '') {
            add('text', text);
        }
        for (const child of Array.from(node.children).filter(c => !this.#isEmptyExtension(c))) {
            if (BpmnXmlComparator.#CONTAINER_TAG_NAMES.includes(child.tagName)) {
                this.#recordWholeNode(child, isMine);
            } else {
                this.#recordNodeContent(child, isMine, key);
            }
        }
        if (this.#pending && this.#pending.length === before) {
            this.#record({ ownerType: node.tagName, field: null, key, op: isMine ? 'added' : 'removed',
                mine: null, other: null, evidence: markupOf(node) });
        }
    }

    // Pairs a mine node with an other node of the same tag: by the list key attribute when
    // #LIST_GROUP_CONFIG names one for the tag, otherwise only when the tag is unique among the
    // unmatched nodes of both sides. A pair is compared for its records (the returned keys stay
    // the whole-node ones); everything else is recorded whole.
    #recordSetChanges(parentNode, mineNodes, otherNodes) {
        if (!this.#pending) {
            return;
        }
        const unpaired = new Set(otherNodes);
        for (const mine of mineNodes) {
            const candidates = otherNodes.filter(other => unpaired.has(other) && other.tagName === mine.tagName);
            const config = Array.from(BpmnXmlComparator.#LIST_GROUP_CONFIG.values())
                .find(c => [].concat(c.tag).includes(mine.tagName));
            let paired = null;
            if (config) {
                const keyValue = mine.getAttribute(config.keyAttr);
                paired = keyValue === null ? null
                    : candidates.find(other => other.getAttribute(config.keyAttr) === keyValue) ?? null;
            } else if (candidates.length === 1 && mineNodes.filter(n => n.tagName === mine.tagName).length === 1) {
                paired = candidates[0];
            }
            if (!paired) {
                this.#recordWholeNode(mine, true);
                continue;
            }
            unpaired.delete(paired);
            const from = this.#pending.length;
            const outerEntryKeys = this.#keyEntries;
            this.#keyEntries = true;
            try {
                this.#compareNodes(parentNode, mine, paired);
            } finally {
                this.#keyEntries = outerEntryKeys;
            }
            const container = BpmnXmlComparator.#CONTAINER_TAG_NAMES.includes(mine.tagName);
            if (!container) {
                this.#keyByEntry(this.#pending.slice(from), mine);
            }
            if (this.#pending.length === from) {
                this.#record({ ownerType: mine.tagName, field: null, key: this.#nodeToDiffs(mine)[0], op: 'changed',
                    mine: null, other: null, evidence: 'formatting' });
            }
        }
        otherNodes.filter(other => unpaired.has(other)).forEach(other => this.#recordWholeNode(other, false));
    }

    // An entry's records take its whole-node key, except an attribute of the entry itself that the
    // panel shows in a group of its own (a called element's variable propagation).
    #keyByEntry(records, entry) {
        const entryKey = this.#nodeToDiffs(entry)[0];
        const entryGroup = this.#findDiffPropertyGroup(entryKey);
        for (const record of records) {
            const own = record.key === `${entry.tagName}/${record.field}`
                && BpmnXmlComparator.#DIFF_TO_PROPERTY_GROUP_MAP.has(record.key)
                && this.#findDiffPropertyGroup(record.key) !== entryGroup;
            if (!own) {
                record.key = entryKey;
            }
        }
    }

    #holdsChangedRef(node) {
        return [node, ...node.querySelectorAll('*')].some(each => Array.from(each.attributes).some(attr => this.#isChangedRef(attr)));
    }

    #isChangedRef(attr) {
        const type = BpmnXmlComparator.#REFERENCED_DEFINITIONS.get(attr.name);
        return type !== undefined && this.#referencedChanges.get(attr.value)?.type === type;
    }

    // The differing drawing: ids of the diagram elements are not part of the signature
    #layoutSignature(doc) {
        const sign = node => {
            const attrs = Array.from(node.attributes).filter(a => a.name !== 'id')
                .map(a => `${a.name}=${a.value}`).sort().join(' ');
            const children = Array.from(node.children).map(sign).join('');
            return `<${node.localName} ${attrs}>${children}</>`;
        };
        return Array.from(doc.getElementsByTagNameNS(BpmnXmlComparator.#DI_NAMESPACE, 'BPMNDiagram'))
            .map(sign).join('');
    }

    /**
     * Compare two BPMN XML documents
     * @returns diff result: {
     *   processNode,
     *   missingShapeIds, missingRowIds,
     *   changedShapeIds, changedRowIds,
     *   changedProcessIds (a pool-less process whose own attributes or extensions changed:
     *     no shape to paint, only the root panel to show it),
     *   nodeIdToDiffsMap (id -> [property group names]),
     *   nodeIdToConditions (id -> [my condition, other condition]),
     *   nodeIdToMappingChanges (id -> Map(list group name -> [{label, changed}])),
     *   typeChangedIds (ids whose element type differs between the versions,
     *     or whose panel header text changes for another reason, e.g. cancelActivity
     *     or isInterrupting),
     *   subProcessWithChangesIds (subprocesses that are not changed themselves
     *     but contain an added, removed or changed element at any depth),
     *   pairedIds (my process id -> the other version's, for a process paired under another id)
     * }
     */
    compare(myXml, otherXml) {
        const myDoc = parseXml(myXml);
        const otherDoc = parseXml(otherXml);

        this.#referencedChanges = new Map();
        for (const tagName of BpmnXmlComparator.#REFERENCED_DEFINITIONS.values()) {
            this.#findChangedReferencedElements(myDoc, otherDoc, tagName);
        }

        // isExecutable only picks the main process (result.processNode) and the fallback
        // pairing of the main process; it says nothing about what is worth comparing.
        // A file whose only process is not executable (the properties panel can clear
        // the flag) still has to be diffed, and a file with no process at all yields an
        // empty diff instead of throwing.
        const myProcessNode = this.#findMainProcessNode(myDoc);
        const myProcessNodes = Array.from(myDoc.getElementsByTagName(BpmnXmlComparator.#PROCESS_TAG_NAME));
        const processPairs = new Map(myProcessNodes.map(process =>
            [process, this.#pairedProcessNode(myDoc, otherDoc, process, process === myProcessNode, myProcessNodes)]));
        // Pools, message flows and the artifacts drawn outside any pool live in the
        // collaboration, outside the process
        const myNodesWithIdAttr = [
            ...myProcessNodes.flatMap(process => Array.from(process.querySelectorAll('[id]'))),
            ...Array.from(myDoc.getElementsByTagName(BpmnXmlComparator.#COLLABORATION_TAG_NAME))
                .flatMap(collaboration => Array.from(collaboration.querySelectorAll('[id]')))
        ];

        const result = {
            processNode: myProcessNode,
            missingShapeIds: [],
            missingRowIds: [],
            changedShapeIds: [],
            changedRowIds: [],
            changedProcessIds: [],
            nodeIdToDiffsMap: new Map(),
            nodeIdToConditions: new Map(),
            nodeIdToMappingChanges: new Map(),
            typeChangedIds: [],
            subProcessWithChangesIds: [],
            subProcessChangedIds: new Map(),
            changes: [],
            layoutChanged: this.#layoutSignature(myDoc) !== this.#layoutSignature(otherDoc)
        };

        for (const myNode of myNodesWithIdAttr) {
            if (this.#isFormFieldProperty(myNode)) {
                // Will compare form-field-properties as parts of bpmn:userTask nodes
                continue;
            }

            const id = myNode.getAttribute('id');
            const otherNode = otherDoc.getElementById(id);
            if (!otherNode) {
                result.changes.push(this.#stamp({ ownerType: myNode.tagName, field: null, key: null, op: 'added',
                    mine: null, other: null }, id, myNode.tagName, myNode, null));
                if (this.#isNodeRow(myNode)) {
                    result.missingRowIds.push(id);
                } else {
                    result.missingShapeIds.push(id);
                }
            } else {
                if (myNode.tagName !== otherNode.tagName) {
                    // The element was replaced by another type. #compareNodes stops at
                    // the tag mismatch and names no properties, so the element would go
                    // blue with nothing in the panel saying what changed.
                    result.typeChangedIds.push(id);
                }
                const { diffs, records } = this.#collect(() => {
                    let diffs = this.#compareNodes(null, myNode, otherNode);
                    if (myNode.tagName !== otherNode.tagName) {
                        this.#record({ ownerType: myNode.tagName, field: 'type', key: null, op: 'typeChanged',
                            mine: myNode.tagName, other: otherNode.tagName });
                    }
                    if (myNode.tagName === 'bpmn:exclusiveGateway' && otherNode.tagName === 'bpmn:exclusiveGateway') {
                        const ids = flows => flows.map(flow => flow.getAttribute('id'));
                        const mineFlows = this.#outgoingFlows(myNode);
                        const otherFlows = this.#outgoingFlows(otherNode);
                        if (isRelativeOrderChanged(ids(mineFlows), ids(otherFlows))) {
                            diffs = this.#concatDiffs(diffs, ['bpmn:exclusiveGateway/outgoingOrder']);
                            // Only flows with a condition are evaluated; the default flow is taken last
                            const evaluated = (flows, gateway) => ids(flows.filter(flow =>
                                this.#findChildNodeByTagName(flow, 'bpmn:conditionExpression')
                                && flow.getAttribute('id') !== gateway.getAttribute('default')));
                            this.#record({ ownerType: myNode.tagName, field: 'outgoingOrder',
                                key: 'bpmn:exclusiveGateway/outgoingOrder', op: 'reordered',
                                mine: ids(mineFlows).join(', '), other: ids(otherFlows).join(', '),
                                context: { evaluationOrderChanged: isRelativeOrderChanged(
                                    evaluated(mineFlows, myNode), evaluated(otherFlows, otherNode)) } });
                        }
                    }
                    if (this.#isMovedToAnotherScope(myNode, otherNode, processPairs)) {
                        diffs = this.#concatDiffs(diffs, [myNode.tagName + '/parent']);
                        this.#record({ ownerType: myNode.tagName, field: 'parent', key: myNode.tagName + '/parent',
                            op: 'moved', mine: myNode.parentNode.getAttribute('id'),
                            other: otherNode.parentNode.getAttribute('id') });
                    }
                    return diffs;
                });
                if (diffs) {
                    records.forEach(record => result.changes.push(
                        this.#stamp(record, id, myNode.tagName, myNode, otherNode)));
                    // console.debug(`nodes with id '${id}' have diffs: `, diffs);
                    this.#addDiffPropertyGroups(id, diffs, result);
                    this.#collectListGroupChanges(id, myNode, otherNode, result);

                    if (this.#isNodeRow(myNode)) {
                        result.changedRowIds.push(id);

                        if (myNode.tagName === 'bpmn:sequenceFlow') {
                            const myCondition = this.#findChildNodeByTagName(myNode, 'bpmn:conditionExpression');
                            const otherCondition = this.#findChildNodeByTagName(otherNode, 'bpmn:conditionExpression');
                            if (myCondition && otherCondition) {
                                result.nodeIdToConditions.set(
                                    id,
                                    [myCondition.textContent, otherCondition.textContent]
                                );
                            }
                        }
                    } else {
                        result.changedShapeIds.push(id);
                    }
                }
            }
        }

        for (const [myProcess, otherProcess] of processPairs) {
            if (otherProcess) {
                this.#compareProcessLevel(myDoc, myProcess, otherProcess, result);
            }
        }

        // a process paired under another id (renamed): my id -> the other version's
        result.pairedIds = new Map([...processPairs]
            .filter(([mine, other]) => other && other.getAttribute('id') !== mine.getAttribute('id'))
            .map(([mine, other]) => [mine.getAttribute('id'), other.getAttribute('id')]));
        result.subProcessChangedIds = this.#findSubProcessesWithChanges(myDoc, otherDoc, result);
        result.subProcessWithChangesIds = Array.from(result.subProcessChangedIds.keys());

        return result;
    }

    // Both engines evaluate an exclusive gateway's conditions in the document order of
    // its flows, not in <bpmn:outgoing> order
    // In document order; each scope's flows are indexed by source once, not once per gateway
    #outgoingFlows(gatewayNode) {
        const scope = gatewayNode.parentNode;
        let bySource = this.#flowsBySource.get(scope);
        if (!bySource) {
            bySource = new Map();
            for (const child of scope.children) {
                if (child.tagName === 'bpmn:sequenceFlow') {
                    const source = child.getAttribute('sourceRef');
                    if (!bySource.has(source)) {
                        bySource.set(source, []);
                    }
                    bySource.get(source).push(child);
                }
            }
            this.#flowsBySource.set(scope, bySource);
        }
        return bySource.get(gatewayNode.getAttribute('id')) ?? [];
    }

    // Lanes are not parents: only the process / subprocess an element sits in counts.
    // A process parent is unchanged when it is the paired process, so a renamed process
    // or a pool wrapped around it moves nothing.
    #isMovedToAnotherScope(myNode, otherNode, processPairs) {
        const myParent = myNode.parentNode;
        const otherParent = otherNode.parentNode;
        if (!BpmnXmlComparator.#SCOPE_TAG_NAMES.includes(myParent?.tagName)
            || !BpmnXmlComparator.#SCOPE_TAG_NAMES.includes(otherParent?.tagName)) {
            return false;
        }
        if (myParent.tagName === BpmnXmlComparator.#PROCESS_TAG_NAME) {
            return otherParent !== processPairs.get(myParent);
        }
        const myParentId = myParent.getAttribute('id');
        const otherParentId = otherParent.getAttribute('id');
        // A renamed subprocess is added/removed as a whole; its children did not move
        const isRenamed = !otherNode.ownerDocument.getElementById(myParentId)
            && !myNode.ownerDocument.getElementById(otherParentId);
        return myParentId !== otherParentId && !isRenamed;
    }

    #addDiffPropertyGroups(id, diffs, result) {
        for (const diff of diffs) {
            const diffPropGroup = this.#findDiffPropertyGroup(diff);
            if (diffPropGroup) {
                if (diffPropGroup === BpmnXmlComparator.#IGNORED_DIFF_PROPERTY_GROUP) {
                    continue;
                }
                if (diffPropGroup === BpmnXmlComparator.#HEADER_DIFF_PROPERTY_GROUP) {
                    if (!result.typeChangedIds.includes(id)) {
                        result.typeChangedIds.push(id);
                    }
                    continue;
                }
                const diffsInMap = result.nodeIdToDiffsMap.get(id);
                if (!diffsInMap) {
                    result.nodeIdToDiffsMap.set(id, [diffPropGroup]);
                } else if (!diffsInMap.includes(diffPropGroup)) {
                    diffsInMap.push(diffPropGroup);
                }
            } else {
                console.warn(`nodes with id '${id}': property group not found for diff: ${diff}`);
            }
        }
    }

    // The process element is not among its own [id] descendants, so the walk in
    // compare() never reaches it. The panel shows a process's groups on the pool that
    // holds it, so its own changes go to that pool; a pool-less process is the canvas
    // root and has no shape to paint.
    #compareProcessLevel(myDoc, myProcessNode, otherProcessNode, result) {
        const processId = myProcessNode.getAttribute('id');
        const { diffs, records } = this.#collect(() => this.#compareProcessNodes(myProcessNode, otherProcessNode));
        if (!diffs) {
            return;
        }

        const pool = this.#poolOf(myDoc, processId);
        const holderId = pool ? pool.getAttribute('id') : processId;
        records.forEach(record => result.changes.push(
            this.#stamp(record, holderId, (pool ?? myProcessNode).tagName, pool ?? myProcessNode, null)));
        this.#addDiffPropertyGroups(holderId, diffs, result);
        this.#collectListGroupChanges(holderId, myProcessNode, otherProcessNode, result);
        if (!pool) {
            result.changedProcessIds.push(processId);
        } else if (!result.changedShapeIds.includes(holderId) && !result.missingShapeIds.includes(holderId)) {
            // A pool added around the process stays added: its groups still show in the panel
            result.changedShapeIds.push(holderId);
        }
    }

    // Like a subprocess (see #compareNodes): its own attributes and children, not the flow
    #compareProcessNodes(myProcessNode, otherProcessNode) {
        let diffs = this.#compareNodesAttributes(myProcessNode, otherProcessNode);
        if (myProcessNode.getAttribute('id') !== otherProcessNode.getAttribute('id')) {
            diffs = this.#concatDiffs(diffs, ['bpmn:process/id']);
            this.#record({ ownerType: BpmnXmlComparator.#PROCESS_TAG_NAME, field: 'id', key: 'bpmn:process/id',
                op: 'changed', mine: myProcessNode.getAttribute('id'), other: otherProcessNode.getAttribute('id') });
        }
        for (const tagName of BpmnXmlComparator.#PROCESS_OWN_CHILD_TAG_NAMES) {
            diffs = this.#concatDiffs(diffs,
                this.#compareChildNodesWithTagName(myProcessNode, otherProcessNode, tagName));
        }
        return diffs;
    }

    #poolOf(doc, processId) {
        return Array.from(doc.getElementsByTagName(BpmnXmlComparator.#PARTICIPANT_TAG_NAME))
            .find(node => node.getAttribute('processRef') === processId);
    }

    // By id first (isExecutable may have moved to another process); then through the
    // pool of the same id (the process id was renamed); only the main process falls back
    // to the other file's main process
    #pairedProcessNode(myDoc, otherDoc, myProcessNode, isMain, myProcessNodes) {
        const paired = this.#pairedByIdOrPool(myDoc, otherDoc, myProcessNode);
        if (paired || !isMain) {
            return paired;
        }
        // Not a process another of mine already pairs
        const fallback = this.#findMainProcessNode(otherDoc);
        return myProcessNodes.some(other => this.#pairedByIdOrPool(myDoc, otherDoc, other) === fallback)
            ? null : fallback ?? null;
    }

    #pairedByIdOrPool(myDoc, otherDoc, myProcessNode) {
        const processById = otherDoc.getElementById(myProcessNode.getAttribute('id'));
        if (processById?.tagName === BpmnXmlComparator.#PROCESS_TAG_NAME) {
            return processById;
        }
        const myPool = this.#poolOf(myDoc, myProcessNode.getAttribute('id'));
        const otherPool = myPool && otherDoc.getElementById(myPool.getAttribute('id'));
        const processByPool = otherPool?.tagName === BpmnXmlComparator.#PARTICIPANT_TAG_NAME
            && otherDoc.getElementById(otherPool.getAttribute('processRef'));
        if (processByPool?.tagName === BpmnXmlComparator.#PROCESS_TAG_NAME) {
            return processByPool;
        }
        return null;
    }

    #findMainProcessNode(doc) {
        const processNodes = Array.from(doc.getElementsByTagName(BpmnXmlComparator.#PROCESS_TAG_NAME));
        return processNodes.find(elem => elem.getAttribute('isExecutable') === 'true') ?? processNodes[0];
    }

    // Subprocess children are compared on their own (see #compareNodes), so a change
    // inside never flags the subprocess itself, and a collapsed one would give no sign
    // of it. Collects the enclosing subprocesses of every differing element instead:
    // the shown side's added/changed ones and the elements only the other side has.
    #findSubProcessesWithChanges(myDoc, otherDoc, result) {
        const ids = new Map();
        const differingIds = [
            ...result.missingShapeIds, ...result.missingRowIds,
            ...result.changedShapeIds, ...result.changedRowIds
        ];
        for (const id of differingIds) {
            this.#addSubProcessAncestorIds(myDoc.getElementById(id), ids, id);
        }
        const otherNodes = Array.from(otherDoc.getElementsByTagName(BpmnXmlComparator.#PROCESS_TAG_NAME))
            .flatMap(process => Array.from(process.querySelectorAll('[id]')));
        for (const otherNode of otherNodes) {
            if (!this.#isFormFieldProperty(otherNode) && !myDoc.getElementById(otherNode.getAttribute('id'))) {
                this.#addSubProcessAncestorIds(otherNode, ids, otherNode.getAttribute('id'));
            }
        }
        // An added/removed subprocess already carries its own colour, and an ancestor
        // only the other side has is not on the shown diagram.
        return new Map(Array.from(ids).filter(([id]) =>
            myDoc.getElementById(id) && !result.missingShapeIds.includes(id)));
    }

    #addSubProcessAncestorIds(node, ids, differingId) {
        for (let child = node, parent = node.parentNode; parent; child = parent, parent = parent.parentNode) {
            if (parent.nodeType === Node.ELEMENT_NODE && this.#isSubProcess(parent)
                && !BpmnXmlComparator.#SUBPROCESS_OWN_CHILD_TAG_NAMES.includes(child.tagName)) {
                const parentId = parent.getAttribute('id');
                if (!ids.has(parentId)) {
                    ids.set(parentId, new Set());
                }
                ids.get(parentId).add(differingId);
            }
        }
    }

    #findDiffPropertyGroup(diff) {
        const res = BpmnXmlComparator.#DIFF_TO_PROPERTY_GROUP_MAP.get(diff);
        if (res) {
            return res;
        }

        // A zeebe: element keeps its attributes unprefixed, so its own row decides
        // before a bare attribute row (`name` is General) could claim the diff.
        if (diff.startsWith('zeebe:')) {
            return BpmnXmlComparator.#DIFF_TO_PROPERTY_GROUP_MAP.get(diff.split('/')[0]);
        }
        const diffShort = diff.slice(diff.indexOf('/') + 1);
        return BpmnXmlComparator.#DIFF_TO_PROPERTY_GROUP_MAP.get(diffShort);
    }

    // For each changed list-based group on this node (In/Out mappings, Inputs/Outputs),
    // records which individual entries differ so the panel can highlight them, not just
    // the whole group. An entry is keyed by its panel label; changed=true when it exists
    // in both versions but differs, changed=false when it exists only in the shown version
    // (added/removed, colored by which branch is shown).
    #collectListGroupChanges(id, myNode, otherNode, result) {
        const groups = result.nodeIdToDiffsMap.get(id);
        if (!groups) {
            return;
        }

        let changesForNode = null;
        for (const groupName of new Set(groups)) {
            const config = BpmnXmlComparator.#LIST_GROUP_CONFIG.get(groupName);
            if (!config) {
                continue;
            }
            const descriptors = this.#computeListGroupChanges(myNode, otherNode, config);
            if (descriptors.length === 0) {
                continue;
            }
            if (!changesForNode) {
                changesForNode = new Map();
            }
            changesForNode.set(groupName, descriptors);
        }

        if (changesForNode) {
            result.nodeIdToMappingChanges.set(id, changesForNode);
        }
    }

    #computeListGroupChanges(myNode, otherNode, config) {
        const myEntries = this.#extractListEntries(myNode, config);
        const otherEntries = this.#extractListEntries(otherNode, config);
        const descriptors = [];

        for (const myEntry of myEntries) {
            const label = myEntry.getAttribute(config.keyAttr);
            if (!label) {
                // No panel label to match the list item by; the whole-group highlight covers it
                continue;
            }
            const sameKey = otherEntries.filter(e => e.getAttribute(config.keyAttr) === label);
            if (sameKey.length === 0) {
                descriptors.push({ label, changed: false });
            } else if (!sameKey.some(e => markupOf(e) === markupOf(myEntry))) {
                descriptors.push({ label, changed: true });
            }
        }

        return descriptors;
    }

    #extractListEntries(node, config) {
        const ext = this.#findChildNodeByTagName(node, 'bpmn:extensionElements');
        if (!ext) {
            return [];
        }
        const containers = config.parentTag
            ? Array.from(ext.childNodes).filter(c => [].concat(config.parentTag).includes(c.tagName))
            : [ext];

        const entries = [];
        for (const container of containers) {
            for (const child of container.childNodes) {
                if (![].concat(config.tag).includes(child.tagName)) {
                    continue;
                }
                if (config.skip && config.skip(child)) {
                    continue;
                }
                entries.push(child);
            }
        }
        return entries;
    }

    #isNodeRow(node) {
        return BpmnXmlComparator.#ROW_TAG_NAMES.includes(node.tagName);
    }

    #isNodeConnector(node) {
        return BpmnXmlComparator.#CONNECTOR_TAG_NAMES.includes(node.tagName);
    }

    #isSubProcess(node) {
        return node.tagName === BpmnXmlComparator.#SUBPROCESS_TAG_NAME;
    }

    #isFormFieldProperty(node) {
        return node.tagName === 'camunda:property';
    }

    // Finds changed elements defined outside the process (messages, escalations, errors)
    // that diagram elements point to via reference attributes
    #findChangedReferencedElements(myDoc, otherDoc, tagName) {
        const myNodes = Array.from(myDoc.getElementsByTagName(tagName));

        for (const myNode of myNodes) {
            const id = myNode.getAttribute('id');
            const otherNode = otherDoc.getElementById(id);
            if (!otherNode) {
                continue;
            }
            const { diffs, records } = this.#collect(() => this.#compareNodes(null, myNode, otherNode));
            if (diffs) {
                this.#referencedChanges.set(id, { type: tagName, records });
            }
        }
    }

    /**
     * Compare nodes A and B
     * @returns null if the nodes are equal,
     * otherwise an array of property names that differ
     * or empty array if nodes are not equal but different properties are not defined
     */
    #compareNodes(parentNode, nodeA, nodeB) {
        // console.debug('compare nodes...', parentNode, nodeA, nodeB);

        if (this.#isText(nodeA)) {
            if (this.#isText(nodeB)) {
                if (this.#isTextContentEqual(parentNode, nodeA.textContent, nodeB.textContent)) {
                    return null;
                } else {
                    const key = this.#diffNameOf(parentNode);
                    this.#record({ ownerType: parentNode.tagName, field: 'text', key, op: 'changed',
                        mine: nodeA.textContent, other: nodeB.textContent });
                    return [key];
                }
            }
            this.#recordStructure(parentNode, nodeA);
            return []; // A is text but B is not text
        } else if (this.#isText(nodeB)) {
            this.#recordStructure(parentNode, nodeA);
            return []; // A is not text but B is text
        }

        if (nodeA.tagName !== nodeB.tagName) {
            this.#recordStructure(parentNode, nodeA);
            return []; // nodes have different type
        }

        if (this.#isNodeConnector(nodeA)) {
            // Do not compare connectors
            return null;
        }

        let diffs = this.#compareNodesAttributes(nodeA, nodeB);

        if (this.#isSubProcess(nodeA)) {
            // Do not compare children of subprocesses (they will be compared separately)
            // except the subprocess's own nodes
            for (const tagName of BpmnXmlComparator.#SUBPROCESS_OWN_CHILD_TAG_NAMES) {
                diffs = this.#concatDiffs(diffs, this.#compareChildNodesWithTagName(nodeA, nodeB, tagName));
            }
            return diffs;
        }

        if (this.#hasPositionalTagMismatch(nodeA, nodeB)) {
            // Children are logically an unordered set (e.g. a modeler re-saving the
            // file reorders them, or an extensionElements entry gets replaced with
            // child count unchanged): positional comparison would pair unrelated
            // nodes and yield nameless diffs, losing property groups for panel
            // highlighting (and, with no real content change, a false positive).
            const childrenDiffs = this.#findChildrenDiffs(nodeA, nodeB);
            return this.#concatDiffs(diffs, childrenDiffs);
        }

        const childrenA = this.#significantChildren(nodeA);
        const childrenB = this.#significantChildren(nodeB);
        if ((childrenA.length !== 1 || childrenB.length !== 1) && childrenA.length + childrenB.length > 0
                && [...childrenA, ...childrenB].every(child => this.#isText(child))) {
            // Text split by CDATA or a comment, or present on one side only, is one value: the
            // positional walk would compare the pieces, and the set match below skips text.
            const [textA, textB] = [nodeA, nodeB].map(node => Array.from(node.childNodes)
                .filter(child => this.#isText(child)).map(child => child.nodeValue).join(''));
            if (this.#isTextContentEqual(nodeA, textA, textB)) {
                return diffs;
            }
            const key = this.#diffNameOf(nodeA);
            this.#record({ ownerType: nodeA.tagName, field: 'text', key, op: 'changed', mine: textA, other: textB });
            return this.#concatDiffs(diffs, [key]);
        }
        if (childrenA.length !== childrenB.length) {
            const childrenDiffs = this.#findChildrenDiffs(nodeA, nodeB);
            diffs = this.#concatDiffs(diffs, childrenDiffs);
        } else {
            for (let i = 0; i < childrenA.length; i++) {
                const from = this.#pending?.length;
                const nodeDiffs = this.#compareNodes(nodeA, childrenA[i], childrenB[i]);
                diffs = this.#concatDiffs(diffs, nodeDiffs);
                if (this.#keyEntries && this.#pending && BpmnXmlComparator.#CONTAINER_TAG_NAMES.includes(nodeA.tagName)
                    && childrenA[i].nodeType === Node.ELEMENT_NODE
                    && !BpmnXmlComparator.#CONTAINER_TAG_NAMES.includes(childrenA[i].tagName)) {
                    this.#keyByEntry(this.#pending.slice(from), childrenA[i]);
                }
            }
        }

        return diffs;
    }

    // The top-level tag mismatch is recorded by compare() as a type change
    #recordStructure(parentNode, nodeA) {
        if (parentNode !== null) {
            this.#record({ ownerType: nodeA.tagName ?? parentNode.tagName, field: null, key: null, op: 'changed',
                mine: null, other: null, evidence: 'structure' });
        }
    }

    // True when nodes have the same number of children but the tags
    // at some position differ, so positional comparison would pair unrelated nodes
    #hasPositionalTagMismatch(nodeA, nodeB) {
        const childrenA = this.#significantChildren(nodeA);
        const childrenB = this.#significantChildren(nodeB);
        if (childrenA.length !== childrenB.length) {
            return false;
        }
        for (let i = 0; i < childrenA.length; i++) {
            if (childrenA[i].tagName !== childrenB[i].tagName) {
                return true;
            }
        }
        return false;
    }

    // Indentation is not a change: the walk pairs children by position and the
    // set-based fallback matches subtrees by their markup, so a document that is
    // only formatted differently would otherwise read as changed on every element
    // that has children (bpmn-js writes both forms — saveXML() with and without
    // `format`). Text that is not pure whitespace is left alone.
    #significantChildren(node) {
        return Array.from(node.childNodes).filter(child => this.#isText(child)
            ? child.nodeValue.trim() !== ''
            : child.nodeType === Node.ELEMENT_NODE && !this.#isEmptyExtension(child));
    }

    // An extension element with no attributes, no text and no significant children
    // carries no value, and the properties panel leaves exactly those behind: the
    // container of a list group survives the deletion of its last entry, and a field's
    // element survives its value being cleared. Restricted to the camunda and zeebe
    // namespaces (plus the extensionElements wrapper) because in the bpmn namespace bare
    // presence IS the value — bpmn:terminateEventDefinition and the other event
    // definitions — and so it is for zeebe:userTask (a Camunda user task, not a job
    // worker). Recurses through #significantChildren, so a container holding nothing
    // but empty extensions is empty too.
    #isEmptyExtension(node) {
        return (node.tagName.startsWith('camunda:') || node.tagName.startsWith('zeebe:')
                || node.tagName === 'bpmn:extensionElements')
            && node.tagName !== 'zeebe:userTask'
            && node.attributes.length === 0
            && this.#significantChildren(node).length === 0;
    }

    #isTextContentEqual(parentNode, textA, textB) {
        if (textA === textB) {
            return true;
        }
        // Script conditions (language="groovy", "python", ...) keep whitespace significant
        if (parentNode && !parentNode.hasAttribute('language') &&
            BpmnXmlComparator.#EXPRESSION_TAG_NAMES.includes(parentNode.tagName)) {
            return this.#normalizeExpression(textA) === this.#normalizeExpression(textB);
        }
        return false;
    }

    /**
     * Removes insignificant whitespace from an expression:
     * collapses it outside string literals, keeping a single space
     * only between word characters (to not merge keyword operators like 'a ne b')
     */
    #normalizeExpression(text) {
        let result = '';
        let quote = null;
        let escaped = false;
        let pendingSpace = false;

        for (const symbol of text) {
            if (quote) {
                result += symbol;
                if (escaped) {
                    escaped = false;
                } else if (symbol === '\\') {
                    escaped = true;
                } else if (symbol === quote) {
                    quote = null;
                }
                continue;
            }

            if (BpmnXmlComparator.#WHITESPACE_CHAR.test(symbol)) {
                pendingSpace = true;
                continue;
            }

            if (pendingSpace) {
                const lastSymbol = result[result.length - 1];
                if (lastSymbol &&
                    BpmnXmlComparator.#WORD_CHAR.test(lastSymbol) &&
                    BpmnXmlComparator.#WORD_CHAR.test(symbol)) {
                    result += ' ';
                }
                pendingSpace = false;
            }

            if (symbol === '"' || symbol === '\'') {
                quote = symbol;
            }
            result += symbol;
        }

        return result;
    }

    #concatDiffs(diffs, newDiffs) {
        if (!newDiffs) {
            return diffs;
        }
        if (diffs) {
            return diffs.concat(newDiffs);
        }
        return newDiffs;
    }

    #compareChildNodesWithTagName(nodeA, nodeB, tagName) {
        const childA = this.#findChildNodeByTagName(nodeA, tagName);
        const childB = this.#findChildNodeByTagName(nodeB, tagName);
        if (childA && childB) {
            return this.#compareNodes(nodeA, childA, childB);
        }
        if (childA) {
            this.#recordWholeNode(childA, true);
            return this.#nodeToDiffs(childA);
        }
        if (childB) {
            this.#recordWholeNode(childB, false);
            return this.#nodeToDiffs(childB);
        }
        return null;
    }

    #findChildNodeByTagName(node, tagName) {
        for (const child of node.childNodes) {
            if (child.tagName === tagName) {
                return child;
            }
        }
        return null;
    }

    #findChildrenDiffs(nodeA, nodeB) {
        const diffChildren = this.#findDifferentChilder(
            this.#significantChildren(nodeA), this.#significantChildren(nodeB));
        if (!diffChildren) {
            return null;
        }

        let diffs = [];
        for (let diffChild of [...diffChildren.mine, ...diffChildren.other]) {
            diffs = diffs.concat(this.#nodeToDiffs(diffChild));
        }
        this.#recordSetChanges(nodeA, diffChildren.mine, diffChildren.other);

        return diffs;
    }

    #nodeToDiffs(node) {
        // console.debug('nodeToDiffs', node);
        if (BpmnXmlComparator.#CONTAINER_TAG_NAMES.includes(node.tagName)) {
            const children = this.#getAllNotTextChildren(node);
            // console.debug('getAllNotTextChildren res', children);
            let res = [];
            for (const child of children) {
                res = res.concat(this.#nodeToDiffs(child));
            }
            return res;
        }
        // camunda:in/out is a variable mapping only when it is neither the business key
        // nor the "all variables" propagation — the panel shows those in their own
        // groups, which is also why #LIST_GROUP_CONFIG skips them as list entries.
        if (node.tagName === 'camunda:in' && node.hasAttribute('businessKey')) {
            return ['camunda:in/businessKey'];
        }
        if ((node.tagName === 'camunda:in' || node.tagName === 'camunda:out')
                && node.getAttribute('variables') === 'all') {
            return [node.tagName + '/variables'];
        }
        return [this.#diffNameOf(node)];
    }

    // The same tag can belong to different panel groups depending on where it sits
    #diffNameOf(node) {
        if (node.tagName === 'camunda:failedJobRetryTimeCycle'
                && node.parentNode?.parentNode?.tagName === 'bpmn:multiInstanceLoopCharacteristics') {
            // the multi-instance body's own retries, not the activity's (Job execution)
            return 'bpmn:multiInstanceLoopCharacteristics/' + node.tagName;
        }
        const listener = BpmnXmlComparator.#listenerOfField(node);
        if (listener) {
            return listener.tagName;
        }
        const entry = BpmnXmlComparator.#entryOfNestedValue(node);
        if (entry) {
            return entry.tagName;
        }
        if (node.parentNode?.tagName === 'camunda:field') {
            // a field's value, not the Implementation's camunda:expression
            return 'camunda:field/' + node.tagName;
        }
        return node.tagName;
    }

    // The listener a camunda:field (or its value) belongs to, if any: the panel lists
    // a listener's fields inside its listener entry, not under Field injections.
    static #listenerOfField(node) {
        const field = node.tagName === 'camunda:field' ? node
            : node.parentNode?.tagName === 'camunda:field' ? node.parentNode : null;
        const owner = field?.parentNode;
        return owner && ['camunda:executionListener', 'camunda:taskListener'].includes(owner.tagName) ? owner : null;
    }

    // The parameter or listener a value nested in it (script, list, map, entry, value at any
    // depth) belongs to: the panel paints the entry's group, not a group of the value's tag.
    static #entryOfNestedValue(node) {
        if (node.tagName === 'camunda:script' && ['camunda:executionListener', 'camunda:taskListener'].includes(node.parentNode?.tagName)) {
            return node.parentNode;
        }
        for (let ancestor = node.parentNode; ancestor; ancestor = ancestor.parentNode) {
            if (['camunda:inputParameter', 'camunda:outputParameter'].includes(ancestor.tagName)) {
                return ancestor;
            }
        }
        return null;
    }

    #getAllNotTextChildren(node) {
        const res = this.#significantChildren(node).filter(child => !this.#isText(child));
        if (res.length > 0) {
            return res;
        }
        console.warn('not text child not found');
        return [];
    }

    #findDifferentChilder(childrenA, childrenB) {
        const mine = [];
        const other = [];
        this.#pushOuterDiff(mine, childrenA, childrenB);
        this.#pushOuterDiff(other, childrenB, childrenA);

        if (mine.length + other.length > 0) {
            return { mine, other };
        }
        return null;
    }

    #pushOuterDiff(diffNodes, findForNodes, findWhereNodes) {
        // each counterpart matches once: a second identical listener is an addition, not a match
        const matched = new Set();
        for (const findForNode of findForNodes) {
            if (this.#isText(findForNode) || this.#isNodeConnector(findForNode)) {
                continue;
            }
            const findForNodeText = this.#markupIgnoringId(findForNode);
            let found = false;
            for (const findWhereNode of findWhereNodes) {
                if (this.#isText(findWhereNode) || matched.has(findWhereNode)) {
                    continue; // text has no markup to match against
                }
                const findWhereNodeText = this.#markupIgnoringId(findWhereNode);
                // the same markup can still point at a definition that changed: compare such a pair
                if (findForNodeText === findWhereNodeText && !this.#holdsChangedRef(findForNode)) {
                    matched.add(findWhereNode);
                    found = true;
                    break;
                }
            }
            if (!found && !diffNodes.includes(findForNode)) {
                diffNodes.push(findForNode);
            }
        }
    }

    // Same idea as #getAttributesDiffs skipping 'id': a modeler can regenerate an
    // element's own auto id (moving it, or just re-saving with a newer version)
    // without changing anything semantic. markupOf() is otherwise exact, so a
    // reordered child that is byte-for-byte identical except for its own id (or a
    // descendant's) would still be reported as "different", losing its property
    // group for panel highlighting (it maps to no group, since nothing about it
    // actually changed).
    #markupIgnoringId(node) {
        const clone = node.cloneNode(true);
        for (const el of [clone, ...clone.querySelectorAll('[id]')]) {
            el.removeAttribute('id');
        }
        return markupOf(clone);
    }

    #compareNodesAttributes(nodeA, nodeB) {
        const nodeAAttrs = Array.from(nodeA.attributes);
        const nodeBAttrs = Array.from(nodeB.attributes);
        const diffs = [];
        const from = this.#pending?.length;

        this.#getAttributesDiffs(diffs, nodeA.tagName, nodeAAttrs, nodeBAttrs, true);
        this.#getAttributesDiffs(diffs, nodeB.tagName, nodeBAttrs, nodeAAttrs, false);

        const entry = BpmnXmlComparator.#listenerOfField(nodeA) || BpmnXmlComparator.#entryOfNestedValue(nodeA);
        if (entry && diffs.length > 0) {
            // the panel paints a listener's fields and a parameter's nested values inside their entry
            this.#pending?.slice(from).forEach(record => { record.key = entry.tagName; });
            return [entry.tagName];
        }
        if (diffs.length > 0) {
            return diffs;
        } else {
            return null;
        }
    }

    #getAttributesDiffs(diffs, nodeATagName, nodeAAttrs, nodeBAttrs, aIsMine) {
        // checks that all attributes of nodeA exist in nodeB and have the same value
        for (const attrA of nodeAAttrs) {
            const attName = attrA.name;
            // Skip the 'id' att (it can belong to the messageEventDefinition elem)
            if (attName === 'id') {
                continue;
            }

            // node.getAttribute(attName) not working and returns null, so uses method 'find'
            const attrB = nodeBAttrs.find(a => a.name === attName);
            const valueB = attrB ? attrB.value : BpmnXmlComparator.#ATTRIBUTE_DEFAULTS.get(attName);
            if (valueB === undefined || attrA.value !== valueB || this.#isChangedRef(attrA)) {
                const diff = nodeATagName + '/' + attName;
                if (!diffs.includes(diff)) {
                    diffs.push(diff);
                    if (this.#isChangedRef(attrA) && attrA.value === valueB) {
                        const { type, records } = this.#referencedChanges.get(attrA.value);
                        records.forEach(r => this.#record({ ...r, key: diff, ref: { type, id: attrA.value } }));
                    } else {
                        const [mine, other] = aIsMine ? [attrA.value, valueB ?? null] : [valueB ?? null, attrA.value];
                        this.#record({ ownerType: nodeATagName, field: attName, key: diff,
                            op: BpmnXmlComparator.#opOf(attName, mine, other), mine, other });
                    }
                }
            }
        }
    }
}
