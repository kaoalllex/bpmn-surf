// Paints the diff model produced by DmnXmlComparator
// on the rendered dmn-js decision table DOM
class DmnDiffPainter {
    static REVEAL_CLASS = 'review-reveal';
    static REVEAL_MS = 2500;

    #colors;
    // elementType by element id of the last painted diff: tells a table from a decision
    #typeById = new Map();
    #revealTimer = null;

    constructor(colors) {
        this.#colors = colors;
    }

    // levelOf(id) is the review level of a changed element: Minor paints the minor fill,
    // null (a hidden change) paints nothing, anything else the changed fill. Missing
    // ids keep the direction colour.
    paint(diff, diffTypeForMissing, levelOf = () => 'normal') {
        this.#typeById = new Map((diff.changes ?? []).map(change => [change.elementId, change.elementType]));
        const fillOf = (id) => {
            const level = levelOf(id);
            return level === null ? null : this.#colors.categories[level === 'minor' ? 'minor' : 'changed'].fill;
        };
        this.#paintHeaderDiffs(diff.headerDiffSelectors, diff.changes ?? [], fillOf);
        this.#paintInputDiffs(diffTypeForMissing, diff.missingInputIds, diff.changedInputIds, fillOf);
        this.#paintOutputDiffs(diffTypeForMissing, diff.missingOutputLabels, diff.changedOutputLabels,
            diff.changedOutputIds ?? [], fillOf);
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
                return document.querySelector(`.output-cell[data-col-id="${elementId}"]`);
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

    #paintOutputDiffs(diffTypeForMissing, missingOutputLabels, changedOutputLabels, changedOutputIds, fillOf) {
        const outputLabelElems = Array.from(document.querySelectorAll('.output-label'));

        if (missingOutputLabels.length > 0) {
            // console.debug('missingOutputLabels', missingOutputLabels);
            for (const missingOutputLabel of missingOutputLabels) {
                const cell = outputLabelElems.find(e => e.textContent === missingOutputLabel);
                if (cell && cell.parentElement) {
                    cell.parentElement.style.backgroundColor = this.#colors.categories[diffTypeForMissing.name].fill;
                }
            }
        }

        if (changedOutputLabels.length > 0) {
            // console.debug('changedOutputLabels', changedOutputLabels);
            for (const [index, changedOutputLabel] of changedOutputLabels.entries()) {
                const cell = outputLabelElems.find(e => e.textContent === changedOutputLabel);
                const fill = fillOf(changedOutputIds[index]);
                if (cell && cell.parentElement && fill) {
                    cell.parentElement.style.backgroundColor = fill;
                }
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
                const fill = fillOf(ruleId);
                if (ruleRow && fill) {
                    for (const diff of diffs) {
                        const diffCell = this.#findDiffCell(ruleRow, diff);
                        if (diffCell) {
                            diffCell.style.backgroundColor = fill;
                        } else {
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
