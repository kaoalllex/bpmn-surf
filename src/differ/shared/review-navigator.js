// Toolbar control of the differ pages (BPMN and DMN): "⚠ N" counts the flagged
// findings (Warning and Critical) and steps through them in the review order,
// wrapping at the end. The status line names the current one. All text goes in as
// text nodes. The reveal callback owns showing the finding (side, plane, selection).
class ReviewNavigator {
    #onReveal;
    #wrongFlagLink;
    #findings = [];
    #index = -1;
    #revealing = false;
    #group = null;
    #button = null;
    #status = null;

    // onReveal: async (finding) => void; wrongFlagLink(finding) → an element after the status text, or null.
    constructor(onReveal, wrongFlagLink = () => null) {
        this.#onReveal = onReveal;
        this.#wrongFlagLink = wrongFlagLink;
    }

    createElement() {
        this.#group = document.createElement('div');
        this.#group.className = 'differ-btn-group review-navigator';
        this.#button = document.createElement('button');
        this.#button.type = 'button';
        this.#button.className = `${BpmnDifferView.BTN_CLASS} differ-btn review-navigator-button`;
        this.#button.title = 'Go to the next flagged change';
        this.#button.addEventListener('click', () => this.next());
        this.#status = document.createElement('span');
        this.#status.className = 'review-navigator-status';
        this.#status.setAttribute('aria-live', 'polite');
        this.#group.append(this.#button, this.#status);
        this.#refresh();
        return this.#group;
    }

    // The current finding survives a re-render or a late analyzer result, wherever it moved
    // (the same element and rule); a list without it starts over.
    setFlagged(findings) {
        const current = this.#findings[this.#index];
        this.#index = current
            ? findings.findIndex(each => each.elementId === current.elementId && each.ruleId === current.ruleId)
            : -1;
        this.#findings = findings;
        this.#refresh();
    }

    // A click while a reveal (maybe a side switch) is in flight is ignored.
    async next() {
        if (this.#findings.length === 0 || this.#revealing) {
            return;
        }
        this.#index = (this.#index + 1) % this.#findings.length;
        this.#refresh();
        this.#revealing = true;
        try {
            await this.#onReveal(this.#findings[this.#index]);
        } finally {
            this.#revealing = false;
        }
    }

    #refresh() {
        if (!this.#group) {
            return;
        }
        this.#group.hidden = this.#findings.length === 0;
        this.#button.textContent = `⚠ ${this.#findings.length}`;
        const finding = this.#findings[this.#index];
        this.#status.replaceChildren();
        if (!finding) {
            return;
        }
        // The text is cut with an ellipsis on its own, so the link after it stays visible.
        const text = document.createElement('span');
        text.className = 'review-navigator-text';
        text.textContent = `${this.#index + 1}/${this.#findings.length} · ${finding.level[0].toUpperCase()}${finding.level.slice(1)} · ${finding.reason}`;
        this.#status.append(text);
        const link = this.#wrongFlagLink(finding);
        if (link) {
            this.#status.append(' ', link);
        }
    }
}
