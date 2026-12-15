// Turns the analyzers' claims into findings and answers every display question
// about them (FEAT-0040): the level of an element, of a panel group, the flagged
// list, the notice summary and the analyzer statuses. Pure — no DOM, no network;
// all state lives in the instance.
//
// A claim is { change, ruleIds, order }: the change (a ReviewChange), every rule that
// matches it, and its place in the document. A finding is one per (element, winning
// rule). The winner is the matching enabled rule of the highest effective level (the
// earlier catalogue row on a tie); with none, `other.change`.
class ReviewFindings {
    #profile;
    #rulesById;
    #claims = [];
    #orders = new Map();
    #layoutChanged = false;
    #showHidden = false;
    #statuses = new Map();
    #listeners = [];
    #findings = [];
    #byElement = new Map();
    // A paired element whose id differs between the versions (a renamed pool-less process,
    // DMN table or decision) has its findings under the head id: base id -> head id.
    #aliases = new Map();
    // A BPMN element drawn on no plane (a collapsed subprocess without its own) has its findings
    // on the displayed owner: element id -> owner id. A lookup by the element's id answers for it.
    #owners = new Map();
    // An owner the base version draws as another element (a plane only one version has): owner -> base id.
    #baseIds = new Map();

    constructor(profile = {}, rules = REVIEW_RULES) {
        this.#profile = normalizeReviewProfile(profile);
        this.#rulesById = new Map(rules.map(rule => [rule.id, rule]));
        if (!this.#rulesById.has(OTHER_CHANGE_RULE_ID)) {
            throw new Error(`the rules table has no ${OTHER_CHANGE_RULE_ID} row`);
        }
    }

    add(analyzerId, claims, { layoutChanged = false, order = new Map(), aliases = new Map(), owners = new Map(),
        baseIds = new Map() } = {}) {
        this.#ingest(analyzerId, claims, layoutChanged, order);
        aliases.forEach((headId, baseId) => this.#aliases.set(baseId, headId));
        owners.forEach((ownerId, id) => this.#owners.set(id, ownerId));
        baseIds.forEach((baseId, id) => this.#baseIds.set(id, baseId));
        this.#notify();
    }

    // The id an element has on a side ('base' | 'head'), given the id its findings carry.
    idOnSide(id, side) {
        if (side === 'base') {
            for (const [baseId, headId] of this.#aliases) {
                if (headId === id) {
                    return baseId;
                }
            }
            return this.#baseIds.get(id) ?? id;
        }
        return id;
    }

    #canonical(id) {
        return this.#aliases.get(id) ?? this.#owners.get(id) ?? id;
    }

    // All or nothing: a malformed result throws before any field is touched.
    #ingest(analyzerId, claims, layoutChanged, order) {
        const nextClaims = [...this.#claims, ...claims.map(claim => ({ ...claim, analyzer: analyzerId }))];
        const nextOrders = new Map(this.#orders);
        for (const [id, position] of order) {
            nextOrders.set(id, Math.min(position, nextOrders.get(id) ?? position));
        }
        const built = this.#build(nextClaims);
        this.#claims = nextClaims;
        this.#orders = nextOrders;
        this.#layoutChanged = this.#layoutChanged || layoutChanged;
        this.#findings = built.findings;
        this.#byElement = built.byElement;
    }

    orderOf(id) {
        return this.#orders.get(this.#canonical(id));
    }

    // Critical, then warning, then everything else; each band in document order.
    static compareReviewOrder(a, b) {
        const band = finding => (finding.level === 'critical' ? 0 : finding.level === 'warning' ? 1 : 2);
        const position = finding => finding.order ?? Infinity;
        return band(a) - band(b) || (position(a) < position(b) ? -1 : position(a) > position(b) ? 1 : 0);
    }

    setStatus(analyzerId, status) {
        this.#statuses.set(analyzerId, status);
        this.#notify();
    }

    // Marks the analyzer running, merges its result when the promise resolves and
    // marks it failed when it rejects, incomplete when it resolves with `incomplete`
    // (its findings are kept). Never rejects: a failure is a status.
    async track(analyzerId, promise) {
        this.#statuses.set(analyzerId, 'running');
        this.#notify();
        try {
            const { claims = [], layoutChanged = false, order = new Map(), incomplete = false } = await promise;
            this.#ingest(analyzerId, claims, layoutChanged, order);
            this.#statuses.set(analyzerId, incomplete ? 'incomplete' : 'done');
        } catch (error) {
            console.warn(`review analyzer ${analyzerId} failed`, error);
            this.#statuses.set(analyzerId, 'failed');
        }
        this.#notify();
    }

    onChange(listener) {
        this.#listeners.push(listener);
    }

    // A listener must not break the analyzers' bookkeeping.
    #notify() {
        for (const listener of this.#listeners) {
            try {
                listener();
            } catch (error) {
                console.warn('review listener failed', error);
            }
        }
    }

    // "Show all": hidden findings come back at the level the rule has by default.
    setShowHidden(showHidden) {
        this.#showHidden = showHidden;
        ({ findings: this.#findings, byElement: this.#byElement } = this.#build(this.#claims));
        this.#notify();
    }

    #effective(ruleId) {
        const rule = this.#rulesById.get(ruleId);
        const group = this.#profile[rule.group] ?? {};
        const own = this.#profile[ruleId] ?? {};
        const level = own.level ?? group.level ?? rule.defaultLevel;
        return {
            enabled: ruleId === OTHER_CHANGE_RULE_ID || (own.enabled ?? group.enabled ?? true),
            level: this.#showHidden && level === 'hidden'
                ? (rule.defaultLevel === 'hidden' ? 'normal' : rule.defaultLevel) : level
        };
    }

    // ruleIds are in catalogue order, so a strict > keeps the earlier row on a tie.
    #winner(ruleIds) {
        let best = null;
        for (const id of ruleIds.filter(id => this.#rulesById.has(id) && this.#effective(id).enabled)) {
            if (!best || reviewLevelRank(this.#effective(id).level) > reviewLevelRank(this.#effective(best).level)) {
                best = id;
            }
        }
        return best ?? OTHER_CHANGE_RULE_ID;
    }

    #build(claims) {
        const findings = new Map();
        for (const { analyzer, change, ruleIds, order } of claims) {
            const ruleId = this.#winner(ruleIds);
            const key = `${change.elementId}\n${ruleId}`;
            const finding = findings.get(key);
            if (finding) {
                finding.changes.push(change);
                finding.order = Math.min(finding.order, order);
            } else {
                const rule = this.#rulesById.get(ruleId);
                findings.set(key, {
                    analyzer, ruleId, level: this.#effective(ruleId).level, reason: rule.reason,
                    elementId: change.elementId, elementType: change.elementType, side: change.side,
                    order, changes: [change]
                });
            }
        }
        const byElement = new Map();
        for (const finding of findings.values()) {
            if (!byElement.has(finding.elementId)) {
                byElement.set(finding.elementId, []);
            }
            byElement.get(finding.elementId).push(finding);
        }
        return { findings: [...findings.values()], byElement };
    }

    #visible(findings) {
        return findings.filter(finding => finding.level !== 'hidden')
            .sort((a, b) => reviewLevelRank(b.level) - reviewLevelRank(a.level) || (a.order - b.order));
    }

    // Non-hidden findings of an element, highest level first.
    findingsFor(id) {
        return this.#visible(this.#byElement.get(this.#canonical(id)) ?? []);
    }

    findingsOnSide(side) {
        const result = new Map();
        for (const id of this.#byElement.keys()) {
            const findings = this.findingsFor(id).filter(finding => finding.side === 'both' || finding.side === side);
            if (findings.length > 0) {
                // two elements can show on one shape of a side: their findings share it
                const shownOn = this.idOnSide(id, side);
                result.set(shownOn, this.#visible([...(result.get(shownOn) ?? []), ...findings]));
            }
        }
        return result;
    }

    // The highest non-hidden level. An element whose findings are all hidden has none
    // (null) — unless it was added or removed: that always shows, at Normal.
    // key: only the findings with a change of that key (a DMN rule's cell), when any has one.
    levelOf(id, key) {
        let all = this.#byElement.get(this.#canonical(id)) ?? [];
        const touching = key === undefined ? [] : all.filter(finding => finding.changes.some(change => change.key === key));
        all = touching.length > 0 ? touching : all;
        const shown = this.#visible(all);
        if (shown.length > 0) {
            return shown[0].level;
        }
        return all.length > 0 && all[0].side === 'both' ? null : 'normal';
    }

    #survives(id) {
        return (this.#byElement.get(this.#canonical(id))?.[0].side ?? 'both') === 'both';
    }

    isShown(id, hideMinor) {
        const level = this.levelOf(id);
        return level !== null && !(hideMinor && level === 'minor' && this.#survives(id));
    }

    // Splits the ids that are shown by how they are painted: Minor fill vs Changed.
    partitionChanged(ids, hideMinor) {
        const changed = [];
        const minor = [];
        for (const id of ids.filter(id => this.isShown(id, hideMinor))) {
            (this.levelOf(id) === 'minor' && this.#survives(id) ? minor : changed).push(id);
        }
        return { changed, minor };
    }

    // The subprocesses that contain a shown change (subProcessChangedIds: subprocess -> Set of ids).
    shownSubProcessIds(subProcessChangedIds, hideMinor) {
        return [...subProcessChangedIds]
            .filter(([, ids]) => [...ids].some(id => this.isShown(id, hideMinor)))
            .map(([id]) => id);
    }

    // Per element, the highest level among the findings that touch each panel group (key null: no group); a group whose findings are all hidden is 'hidden'.
    groupLevels() {
        const result = new Map([...this.#byElement].map(([id, all]) => [id, ReviewFindings.#groupLevelsOf(all)]));
        this.#aliases.forEach((headId, baseId) => result.has(headId) && result.set(baseId, result.get(headId)));
        return result;
    }

    // The panel groups of an element whose findings are all hidden; null: its changes with no group
    // (the header's type and event attributes, the table's Type).
    hiddenGroupsOf(id) {
        return [...ReviewFindings.#groupLevelsOf(this.#byElement.get(this.#canonical(id)) ?? [])]
            .filter(([, level]) => level === 'hidden').map(([group]) => group);
    }

    static #groupLevelsOf(findings) {
        const groups = new Map();
        for (const finding of findings) {
            for (const { group = null } of finding.changes) {
                if (!groups.has(group) || reviewLevelRank(finding.level) > reviewLevelRank(groups.get(group))) {
                    groups.set(group, finding.level);
                }
            }
        }
        return groups;
    }

    flagged() {
        return this.#findings
            .filter(finding => finding.level === 'warning' || finding.level === 'critical')
            .sort(ReviewFindings.compareReviewOrder);
    }

    // Distinct elements: an element with minor and normal findings counts once, as normal. An
    // element counts as hidden when any of its changes is, even if another one shows.
    summary() {
        let hidden = 0;
        let minorCount = 0;
        let visible = 0;
        for (const [id, findings] of this.#byElement) {
            const level = this.levelOf(id);
            if (this.#survives(id) && findings.some(finding => finding.level === 'hidden')) {
                hidden++;
            }
            if (level !== null) {
                visible++;
                minorCount += level === 'minor' ? 1 : 0;
            }
        }
        return {
            total: this.#byElement.size, visible, hidden, minorCount,
            minorOnly: visible > 0 && minorCount === visible, layoutChanged: this.#layoutChanged
        };
    }

    statuses() {
        return new Map(this.#statuses);
    }

    // "before → after" for a tooltip or a table cell; each value is cut to 60 characters.
    static formatValues({ before, after }) {
        if (before == null && after == null) {
            return '';
        }
        const show = value => {
            if (value == null) {
                return 'none';
            }
            const text = String(value);
            return text.length > 60 ? `${text.slice(0, 60)}…` : text;
        };
        return `${show(before)} → ${show(after)}`;
    }

    // "reason (before → after; …)": a finding as one line of text.
    static describe(finding) {
        const values = finding.changes.map(change => ReviewFindings.formatValues(change)).filter(Boolean);
        return values.length > 0 ? `${finding.reason} (${values.join('; ')})` : finding.reason;
    }
}
