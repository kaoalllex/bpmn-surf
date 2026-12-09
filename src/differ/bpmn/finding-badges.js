// ⚠ badges on the BPMN elements with a Warning or Critical finding (FEAT-0040). The
// badge is focusable; its tooltip (reasons, before → after) opens on hover and on
// focus and closes on Escape. Every string is set as text, never as markup.
class FindingBadges {
    static OVERLAY_TYPE = 'finding';

    #overlays;
    #elementRegistry;

    constructor(overlays, elementRegistry) {
        this.#overlays = overlays;
        this.#elementRegistry = elementRegistry;
    }

    // findingsById: Map<elementId, Finding[]>, highest level first. Replaces every badge
    // it drew before, so a repeated call never doubles them.
    refresh(findingsById) {
        this.#overlays.remove({ type: FindingBadges.OVERLAY_TYPE });
        for (const [id, all] of findingsById) {
            const findings = all.filter(finding => finding.level === 'warning' || finding.level === 'critical');
            const element = this.#elementRegistry.get(id);
            // A root (a pool-less process) has no shape to hang a badge on.
            if (findings.length > 0 && element?.parent) {
                this.#overlays.add(element, FindingBadges.OVERLAY_TYPE, {
                    position: { top: -12, left: -12 },
                    html: FindingBadges.createBadge(findings)
                });
            }
        }
    }

    static #levelName(finding) {
        return finding.level[0].toUpperCase() + finding.level.slice(1);
    }

    static #lines(finding) {
        const values = finding.changes.map(change => ReviewFindings.formatValues(change)).filter(Boolean);
        return `${finding.reason}${values.length > 0 ? ` (${values.join('; ')})` : ''}`;
    }

    // Also used by the DMN painter for its cells.
    static createBadge(findings) {
        const badge = document.createElement('div');
        badge.className = `finding-badge finding-badge-${findings[0].level}`;
        badge.tabIndex = 0;
        // A plain div's aria-label is often not read out; the role makes it the badge's name.
        badge.setAttribute('role', 'img');
        badge.setAttribute('aria-label',
            findings.map(finding => `${FindingBadges.#levelName(finding)}: ${finding.reason}`).join('. '));
        badge.appendChild(document.createTextNode('⚠'));

        const tooltip = document.createElement('div');
        tooltip.className = 'finding-tooltip';
        tooltip.setAttribute('role', 'tooltip');
        for (const finding of findings) {
            const line = document.createElement('div');
            line.textContent = `${FindingBadges.#levelName(finding)}: ${FindingBadges.#lines(finding)}`;
            tooltip.appendChild(line);
        }
        badge.appendChild(tooltip);

        badge.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                badge.classList.add('finding-badge-dismissed');
            }
        });
        for (const type of ['mouseleave', 'blur']) {
            badge.addEventListener(type, () => badge.classList.remove('finding-badge-dismissed'));
        }
        return badge;
    }
}
