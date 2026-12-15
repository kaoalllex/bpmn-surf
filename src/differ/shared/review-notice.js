// The line over the canvas that says what the review found when the colours alone
// would mislead: nothing changed, only the drawing, only minor changes, changes the
// settings hide, or an analyzer that failed (FEAT-0040). Lives in the canvas cell,
// like DifferEmptyState, and covers only its own strip at the top.
class ReviewNotice {
    #container;
    #onShowAll;
    #element = null;

    constructor(container, onShowAll) {
        this.#container = container;
        this.#onShowAll = onShowAll;
    }

    // [{ text, action? }] for a review summary and the analyzer statuses; kind names
    // what was compared ('process' | 'decision'). No review (no 'xml' status) says nothing.
    static linesFor(summary, statuses, kind, titles = REVIEW_ANALYZER_TITLES) {
        if (!statuses.has('xml')) {
            return [];
        }
        if (statuses.get('xml') === 'failed') {
            return [{ text: `${titles.xml} unavailable` }];
        }
        const lines = [];
        const conclusion = summary.total === 0
            ? (summary.layoutChanged ? 'Only the drawing differs' : `No changes detected in the compared ${kind}`)
            : summary.minorOnly ? `Only minor changes (${summary.minorCount})` : null;
        // A background analyzer still running may add findings: the conclusion waits for it.
        const running = [...statuses].filter(([id, status]) => id !== 'xml' && status === 'running').map(([id]) => id);
        // nor can it stand on an analyzer that could not read everything
        const unsettled = [...statuses].some(([id, status]) => id !== 'xml' && ['failed', 'incomplete'].includes(status));
        if (conclusion && running.length > 0) {
            running.forEach(id => lines.push({ text: `${titles[id] ?? id} in progress…` }));
        } else if (conclusion && !unsettled) {
            lines.push({ text: conclusion });
        }
        if (summary.hidden > 0) {
            lines.push({ text: `${plural(summary.hidden, 'change')} hidden by your settings`, action: 'Show all' });
        }
        for (const [id, status] of statuses) {
            if (id !== 'xml' && status === 'failed') {
                lines.push({ text: `${titles[id] ?? id} unavailable` });
            } else if (id !== 'xml' && status === 'incomplete') {
                lines.push({ text: `${titles[id] ?? id} incomplete: some changed files could not be read` });
            }
        }
        return lines;
    }

    show(lines) {
        if (lines.length === 0) {
            this.hide();
            return;
        }
        if (!this.#element) {
            this.#container.style.position = 'relative';
            this.#element = document.createElement('div');
            this.#element.className = 'review-notice';
            this.#element.setAttribute('role', 'status');
            this.#container.appendChild(this.#element);
        }
        this.#element.replaceChildren(...lines.map(line => this.#lineElement(line)));
        this.#element.hidden = false;
    }

    hide() {
        if (this.#element) {
            this.#element.hidden = true;
        }
    }

    #lineElement({ text, action }) {
        const line = document.createElement('div');
        line.className = 'review-notice-line';
        line.append(text);
        if (action) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'review-notice-action';
            button.textContent = action;
            button.addEventListener('click', () => this.#onShowAll());
            line.append(' ', button);
        }
        return line;
    }
}
