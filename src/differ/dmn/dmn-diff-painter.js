// Paints the diff model produced by DmnXmlComparator
// on the rendered dmn-js decision table DOM
class DmnDiffPainter {
    static REVEAL_CLASS = 'review-reveal';
    static REVEAL_MS = 2500;

    #colors;
    // elementType by element id of the last painted diff: tells a table from a decision
    #typeById = new Map();
    #outputIds = [];
    #revealTimer = null;

    constructor(colors) {
        this.#colors = colors;
    }

    // levelOf(id, key?) is the review level of a changed element (key: one cell of a rule):
    // Minor paints the minor fill, null (a hidden change) paints nothing, anything else the
    // changed fill. Missing ids keep the direction colour.
    paint(diff, diffTypeForMissing, levelOf = () => 'normal') {
        this.#typeById = new Map((diff.changes ?? []).map(change => [change.elementId, change.elementType]));
        this.#outputIds = diff.outputIds ?? [];
        const fillOf = (id, key) => {
            const level = levelOf(id, key);
            return level === null ? null : this.#colors.categories[level === 'minor' ? 'minor' : 'changed'].fill;
        };
        this.#paintHeaderDiffs(diff.headerDiffSelectors, diff.changes ?? [], fillOf);
        this.#paintInputDiffs(diffTypeForMissing, diff.missingInputIds, diff.changedInputIds, fillOf);
        this.#paintOutputDiffs(diffTypeForMissing, diff.missingOutputIds ?? [], diff.changedOutputIds ?? [], fillOf);
        this.#paintRulesDiffs(diffTypeForMissing, diff.missingRuleIds, diff.changedRuleIdToDiffsMap, fillOf);
    }

    // ⚠ marker with the reasons on every flagged rule, column and table header
    markFlags(findingsById) {
        document.querySelectorAll('.finding-badge-inline').forEach(badge => badge.remove());
        for (const [id, all] of findingsById) {
            const findings = all.filter(finding => finding.level === 'warning' || finding.level === 'critical');
            const host = findings.length > 0 ? this.#hostOf(id, true) : null;
            if (host) {
                const badge = FindingBadges.createBadge(findings);
                badge.classList.add('finding-badge-inline');
                const tooltip = badge.querySelector('.finding-tooltip');
                // The table scrolls in its own container, which clips anything below it: the
                // tooltip is placed on the viewport, under the badge, or above it near the bottom.
                const place = () => {
                    const at = badge.getBoundingClientRect(), size = tooltip.getBoundingClientRect();
                    const below = at.bottom + 4 + size.height <= window.innerHeight;
                    tooltip.style.top = `${below ? at.bottom + 4 : Math.max(4, at.top - 4 - size.height)}px`;
                    tooltip.style.left = `${Math.max(4, Math.min(at.left, window.innerWidth - size.width - 4))}px`;
                };
                // An open tooltip follows its badge while the table or the page scrolls.
                const follow = () => {
                    place();
                    document.addEventListener('scroll', place, true);
                };
                const unfollow = () => setTimeout(() => {
                    if (!badge.matches(':hover, :focus-within')) {
                        document.removeEventListener('scroll', place, true);
                    }
                });
                badge.addEventListener('mouseenter', follow);
                badge.addEventListener('focusin', follow);
                badge.addEventListener('mouseleave', unfollow);
                badge.addEventListener('focusout', unfollow);
                host.appendChild(badge);
            }
        }
    }

    // Scrolls to what an element is on the table and flashes it; false when it is not shown.
    reveal(elementId) {
        const target = this.#hostOf(elementId, false);
        if (!target) {
            return false;
        }
        clearTimeout(this.#revealTimer);
        document.querySelectorAll(`.${DmnDiffPainter.REVEAL_CLASS}`)
            .forEach(each => each.classList.remove(DmnDiffPainter.REVEAL_CLASS));
        target.classList.add(DmnDiffPainter.REVEAL_CLASS);
        target.scrollIntoView?.({ block: 'center', inline: 'center' });
        this.#revealTimer = setTimeout(() => target.classList.remove(DmnDiffPainter.REVEAL_CLASS),
            DmnDiffPainter.REVEAL_MS);
        return true;
    }

    // The cell that stands for an element: a table → its hit-policy cell, a decision →
    // its name, a rule → its row (its index cell when it carries a marker), a column → its header cell
    #hostOf(elementId, forMarker) {
        switch (this.#typeById.get(elementId)) {
            case 'decisionTable':
                return document.querySelector('.hit-policy');
            case 'decision':
                return document.querySelector('div.decision-table-name');
            case 'rule': {
                const index = document.querySelector(`.rule-index[data-row-id="${elementId}"]`);
                return forMarker ? index : index?.parentElement ?? null;
            }
            case 'input':
                return document.querySelector(`.input-cell[data-col-id="${elementId}"]`);
            case 'output':
                return this.#outputHeader(elementId);
            default:
                return null;
        }
    }

    #headerLevelId(selector, changes) {
        const type = selector.includes('hit-policy') ? 'decisionTable' : 'decision';
        return changes.find(change => change.elementType === type)?.elementId;
    }

    #paintHeaderDiffs(headerDiffSelectors, changes, fillOf) {
        if (headerDiffSelectors.length === 0) {
            return;
        }

        // console.debug(`header have diffs: ` + headerDiffSelectors);
        for (const headerDiff of headerDiffSelectors) {
            const cell = document.querySelector(headerDiff);
            const fill = fillOf(this.#headerLevelId(headerDiff, changes));
            if (cell && fill) {
                cell.style.backgroundColor = fill;
            }
        }
    }

    #paintInputDiffs(diffTypeForMissing, missingInputIds, changedInputIds, fillOf) {
        if (missingInputIds.length > 0) {
            // console.debug('missingInputIds', missingInputIds);
            for (const missingInputId of missingInputIds) {
                const cell = document.querySelector(`.input-cell[data-col-id="${missingInputId}"]`);
                if (cell) {
                    cell.style.backgroundColor = this.#colors.categories[diffTypeForMissing.name].fill;
                }
            }
        }

        if (changedInputIds.length > 0) {
            // console.debug('changedInputIds', changedInputIds);
            for (const changedInputId of changedInputIds) {
                const cell = document.querySelector(`.input-cell[data-col-id="${changedInputId}"]`);
                const fill = fillOf(changedInputId);
                if (cell && fill) {
                    cell.style.backgroundColor = fill;
                }
            }
        }
    }

    // dmn-js gives an output's header cell no id (its body cells have one), and two outputs can
    // share a label: the header is found by the output's position among the table's outputs.
    #outputHeader(id) {
        return document.querySelectorAll('th.output-cell')[this.#outputIds.indexOf(id)] ?? null;
    }

    #paintOutputDiffs(diffTypeForMissing, missingOutputIds, changedOutputIds, fillOf) {
        for (const id of missingOutputIds) {
            const cell = this.#outputHeader(id);
            if (cell) {
                cell.style.backgroundColor = this.#colors.categories[diffTypeForMissing.name].fill;
            }
        }
        for (const id of changedOutputIds) {
            const cell = this.#outputHeader(id);
            const fill = fillOf(id);
            if (cell && fill) {
                cell.style.backgroundColor = fill;
            }
        }
    }

    #paintRulesDiffs(diffTypeForMissing, missingRuleIds, changedRuleIdToDiffsMap, fillOf) {
        if (missingRuleIds.length > 0) {
            // console.debug('missingRuleIds', missingRuleIds);

            for (const missingRuleId of missingRuleIds) {
                const ruleRow = this.#findRuleRowElem(missingRuleId);
                if (ruleRow) {
                    ruleRow.style.backgroundColor = this.#colors.categories[diffTypeForMissing.name].fill;
                }
            }
        }
        if (changedRuleIdToDiffsMap.size > 0) {
            // console.debug('changedRuleIdToDiffsMap', changedRuleIdToDiffsMap);

            for (const [ruleId, diffs] of changedRuleIdToDiffsMap) {
                const ruleRow = this.#findRuleRowElem(ruleId);
                if (ruleRow) {
                    for (const diff of diffs) {
                        const fill = fillOf(ruleId, diff);
                        const diffCell = fill && this.#findDiffCell(ruleRow, diff);
                        if (diffCell) {
                            diffCell.style.backgroundColor = fill;
                        } else if (fill) {
                            console.info(`cannot find diff cell '${diff}' of rule with id '${ruleId}'`);
                        }
                    }
                }
            }
        }
    }

    #findDiffCell(ruleRow, diff) {
        if (diff === 'description' || diff === 'annotationEntry') {
            return ruleRow.querySelector(`.cell.annotation`);
        } else { // inputEntry/outputEntry id
            return ruleRow.querySelector(`[data-element-id="${diff}"]`);
        }
    }

    #findRuleRowElem(ruleId) {
        const ruleIndexCell = document.querySelector(`.rule-index[data-row-id="${ruleId}"]`);
        if (ruleIndexCell && ruleIndexCell.parentElement) {
            return ruleIndexCell.parentElement;
        } else {
            console.info('cannot find rule row elem by rule id: ' + ruleId);
            return null;
        }
    }
}
