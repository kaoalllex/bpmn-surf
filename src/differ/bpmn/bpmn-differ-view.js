// Builds the DOM of the BPMN differ page (layout, header, footer)
// and wires its buttons to the provided callbacks
class BpmnDifferView {
    static DIV_ID = 'bpmnDiv_12345bf3d4e842caa0d88194431197c0';
    static CANVAS_ID = 'bpmnCanvas_12345bf3d4e842caa0d88194431197c0';
    static PROPS_ID = 'bpmnProps_12345bf3d4e842caa0d88194431197c0';

    // GitLab's native button classes — kept so buttons match the host UI;
    // sizing/margins are layered on top via the .differ-btn* classes.
    static BTN_CLASS = 'gl-md-display-block btn gl-button btn-default gl-rounded-base gl-bg-gray-50';

    // U+200E LEFT-TO-RIGHT MARK — prefixed to the file path so the bidi algorithm
    // keeps the LTR path order inside the rtl left-truncating element (FEAT-0026).
    static LRM = '‎';

    // resizable properties panel (UX-0007)
    static PROPS_WIDTH_KEY = 'bpmnDiffer.propsWidth';
    static PROPS_MIN_WIDTH = 250;
    static PROPS_DEFAULT_WIDTH = 340;

    // Persisted visibility so an explicit hide/show survives dive-in/out into a
    // freshly opened differ tab (BUG-0018). Stored globally, like the width.
    static PROPS_HIDDEN_KEY = 'bpmnDiffer.propsHidden';
    static HIDE_MINOR_KEY = 'bpmnDiffer.hideMinor';

    // Toolbar glyphs and labels that are read from more than one place; the
    // single-use ones stay inline at the button that carries them.
    //
    // U+1F58C LOWER LEFT PAINTBRUSH — default text presentation, so it stays
    // monochrome next to the other toolbar glyphs. The on/off state is the
    // pressed look, not a second glyph (FEAT-0031).
    static COLORING_ICON = '\u{1F58C}';
    // The properties toggle shows the panel's CURRENT state (the way ☼/☀ does):
    // the filled half is where the panel is — on the right when it is up, and
    // swung over to the left (i.e. gone from the right) when it is not.
    static PROPS_SHOWN_ICON = '◨';
    static PROPS_HIDDEN_ICON = '◧';
    // Its label names the ACTION, and doubles as the accessible name — an icon
    // button has none of its own.
    static PROPS_HIDE_LABEL = 'Hide the properties panel';
    static PROPS_SHOW_LABEL = 'Show the properties panel';
    // The 💬 button's two states: the plain invitation, and the nudge after this
    // tab hit a failure the user may not have noticed (FEAT-0024).
    static FEEDBACK_TITLE = 'Report a problem or send feedback';
    static FEEDBACK_ALERT_TITLE = 'Something went wrong — report it';

    #params;
    #branchIndicator;
    #callbacks;

    #canvasCell = null;
    #propsCell = null;
    #splitterCell = null;
    #hidePropsButton = null;
    #feedbackButton = null;
    #isPropsCellHidden = false;
    #viewport = null;
    #changesTableView = null;
    #hideMinorInput = null;
    #downloadButton = null;
    #highlightButton = null;
    #editButton = null;
    #filePathElement = null;
    #emptyState = null;
    #reviewNotice = null;
    #panelFindings = null;
    #loadingOverlay = new DifferLoadingOverlay();
    #backNavigator = null;
    #reviewNavigator = null;
    #editGroup = null;
    #coloringButton = null;
    #undoButton = null;
    #redoButton = null;
    #editColoringEnabled = true;
    #editColoringPaused = false;

    // callbacks: { onDownload, onSwitchBranch, onToggleHighlight, onOpenEditor,
    //   onFeedback, onUndo, onRedo, onToggleEditColoring, onToggleHideMinor, onShowAll }
    constructor(params, branchIndicator, callbacks) {
        this.#params = params;
        this.#branchIndicator = branchIndicator;
        this.#callbacks = callbacks;
    }

    // Back-navigation control (FEAT-0023). Set before build(); null = no control.
    setBackNavigator(backNavigator) {
        this.#backNavigator = backNavigator;
    }

    // The ⚠ counter with next-finding navigation (FEAT-0040). Set before build();
    // view mode only (no flags inside the editor yet).
    setReviewNavigator(reviewNavigator) {
        this.#reviewNavigator = reviewNavigator;
    }

    get viewport() {
        return this.#viewport;
    }

    // "Hide minor changes": off in edit mode (no footer), with the review off, and when nothing was chosen
    get hideMinor() {
        return this.#hideMinorInput?.checked ?? false;
    }

    get changesTableView() {
        return this.#changesTableView;
    }

    // The colouring group of the edit toolbar, so the colour control can append
    // its swatches right after the toggle (FEAT-0031). null in view mode.
    get editGroup() {
        return this.#editGroup;
    }

    // Keeps ↶/↷ in step with the command stack (FEAT-0031).
    setHistoryEnabled(canUndo, canRedo) {
        if (this.#undoButton) {
            this.#undoButton.disabled = !canUndo;
        }
        if (this.#redoButton) {
            this.#redoButton.disabled = !canRedo;
        }
    }

    // BUG-0029: the recompute cannot always compare (a diagram with no executable
    // process). The colouring then freezes at its last good state, which can be
    // permanent — so say so on the toggle rather than leaving a silently stale diff.
    setEditColoringPaused(paused) {
        this.#editColoringPaused = paused;
        this.#refreshColoringButton();
    }

    #refreshColoringButton() {
        if (!this.#coloringButton) {
            return;
        }
        if (this.#editColoringPaused) {
            this.#coloringButton.textContent = '⚠';
            this.#coloringButton.classList.remove('differ-btn-active');
            this.#coloringButton.title =
                'Colour the edits — paused: the diagram has no executable process';
            return;
        }
        this.#coloringButton.textContent = BpmnDifferView.COLORING_ICON;
        this.#coloringButton.classList.toggle('differ-btn-active', this.#editColoringEnabled);
        this.#coloringButton.title =
            `Colour the edits — ${this.#editColoringEnabled ? 'on' : 'off'}`;
    }

    // Upper bound for the properties panel width, relative to the window.
    static maxPanelWidth() {
        return Math.round(window.innerWidth * 0.8);
    }

    // Clamps a desired panel width into [min, max]. Pure (no DOM) — unit-tested.
    static clampPanelWidth(desired, min, max) {
        const ceil = Math.max(min, max);
        if (desired < min) return min;
        if (desired > ceil) return ceil;
        return desired;
    }

    // Interprets the stored visibility flag. Pure (no DOM) — unit-tested.
    static isPropsHiddenStored(rawValue) {
        return rawValue === '1';
    }

    build() {
        // Show the render spinner until the diagram is ready (showCanvas).
        this.#loadingOverlay.show('Loading the diagram…');

        const bpmnDiv = document.createElement('div');
        bpmnDiv.id = BpmnDifferView.DIV_ID;
        bpmnDiv.style.position = 'fixed';
        bpmnDiv.style.top = '0';
        bpmnDiv.style.left = '0';
        bpmnDiv.style.width = '100vw';
        bpmnDiv.style.height = '100vh';
        bpmnDiv.style.paddingRight = '20px';
        bpmnDiv.style.backgroundColor = 'rgba(255, 255, 255, 1)';

        bpmnDiv.style.zIndex = '9999';
        document.body.appendChild(bpmnDiv);

        const table = document.createElement('table');
        // Cap the single-column layout (and so the header cell) at the viewport so the
        // toolbar's flex-shrink can engage and truncate the file path (BUG-0022).
        // width:100% alone is NOT enough: with the default table-layout:auto the cell
        // grows to the toolbar's max-content (the full unwrapped width), so the flex
        // container is never bounded and the right-side buttons overflow off-screen.
        // table-layout:fixed forces the column to the table's width regardless of
        // content; cell content then overflows internally → the path truncates.
        table.style.width = '100%';
        table.style.tableLayout = 'fixed';
        table.style.height = '100%';

        const row1 = document.createElement('tr');
        const row2 = document.createElement('tr');
        const row3 = document.createElement('tr');
        row2.style.height = '100%';
        table.appendChild(row1);
        table.appendChild(row2);
        table.appendChild(row3);
        bpmnDiv.appendChild(table);

        //--- header
        const headerCell = document.createElement('td');
        row1.appendChild(headerCell);
        this.#createHeader(headerCell);

        //--- canvas & props
        const canvasPropsTable = document.createElement('table');
        canvasPropsTable.style.height = '100%';
        row2.appendChild(canvasPropsTable);
        const tableCanvasPropsRow = document.createElement('tr');
        canvasPropsTable.appendChild(tableCanvasPropsRow);

        //--- canvas
        const canvasCell = document.createElement('td');
        canvasCell.id = BpmnDifferView.CANVAS_ID;
        canvasCell.style.height = '100%';
        // No explicit width: the canvas is the flexible cell and absorbs the
        // slack, so the properties cell's explicit width is honored (otherwise
        // a width:100% canvas would dilute it and the splitter wouldn't resize).
        canvasCell.style.visibility = 'hidden'; // Initially the canvas is hidden
        tableCanvasPropsRow.appendChild(canvasCell);
        this.#canvasCell = canvasCell;
        this.#viewport = new CanvasViewport(canvasCell);
        this.#emptyState = new DifferEmptyState(canvasCell);
        this.#reviewNotice = new ReviewNotice(canvasCell, () => this.#callbacks.onShowAll());

        //--- splitter (drag to resize the properties panel)
        this.#splitterCell = document.createElement('td');
        this.#splitterCell.className = 'differ-splitter';
        this.#splitterCell.title = 'Drag to resize the properties panel';
        tableCanvasPropsRow.appendChild(this.#splitterCell);
        this.#wireSplitter();

        //--- properties
        this.#propsCell = document.createElement('td');
        this.#propsCell.style.height = '100%';
        this.#propsCell.style.minWidth = BpmnDifferView.PROPS_MIN_WIDTH + 'px';
        this.#propsCell.style.width = BpmnDifferView.PROPS_DEFAULT_WIDTH + 'px';
        // BUG-0021: a <td>'s height is a minimum, not a clamp, so a tall props
        // panel would grow the cell/row/outer-table past 100vh and push the
        // footer (changes table) off-screen. Mount the panel into an absolutely
        // positioned inner div that scrolls within the cell — an absolute child
        // contributes zero intrinsic height, so the layout never overflows.
        this.#propsCell.style.position = 'relative';
        const propsInner = document.createElement('div');
        propsInner.id = BpmnDifferView.PROPS_ID;
        propsInner.style.position = 'absolute';
        propsInner.style.inset = '0';
        propsInner.style.overflowY = 'auto';
        this.#propsCell.appendChild(propsInner);
        tableCanvasPropsRow.appendChild(this.#propsCell);
        this.#restorePropsWidth();
        this.#restorePropsHidden();

        //--- footer
        // The changes table earns its place in MR review, where somebody else made
        // the changes. In an editor the user just made them and sees them on the
        // canvas, so edit mode renders no table (FEAT-0031).
        if (this.#params.isSourceVersionDefined() && !this.#isEditMode()) {
            const footerCell = document.createElement('td');
            footerCell.setAttribute('align', 'right');
            row3.appendChild(footerCell);
            this.#createFooter(footerCell);
        }
    }

    showCanvas() {
        this.#canvasCell.style.visibility = 'visible';
        this.#loadingOverlay.hide();
    }

    // Shows a placeholder in the canvas area when the file is absent in both
    // versions (BUG-0001) or the shown side does not parse. The toolbar stays
    // usable (Close/Download/Switch).
    showEmptyState(message) {
        this.#canvasCell.style.visibility = 'visible';
        this.#emptyState.show(message);
        this.#loadingOverlay.hide();
    }

    hideEmptyState() {
        this.#emptyState.hide();
    }

    // What the review says about the shown diff (FEAT-0040); [] hides it.
    showReviewNotice(lines) {
        this.#reviewNotice.show(lines);
    }

    hideReviewNotice() {
        this.#reviewNotice.hide();
    }

    // The reasons of the element in the properties panel (FEAT-0040), above the panel's
    // own container: the panel re-renders only that container and leaves this block alone.
    // wrongFlagLink(finding) → an element to append to the line, or null.
    showPanelFindings(findings, wrongFlagLink = () => null) {
        if (!this.#panelFindings) {
            this.#panelFindings = document.createElement('div');
            this.#panelFindings.className = 'panel-findings';
        }
        const props = document.getElementById(BpmnDifferView.PROPS_ID);
        if (props.firstChild !== this.#panelFindings) {
            props.prepend(this.#panelFindings);
        }
        const lines = findings
            .filter(finding => finding.ruleId !== OTHER_CHANGE_RULE_ID && !(this.hideMinor && finding.level === 'minor'))
            .map(finding => {
                const line = document.createElement('div');
                line.className = `panel-finding panel-finding-${finding.level}`;
                const level = finding.level[0].toUpperCase() + finding.level.slice(1);
                line.textContent = `${level}: ${ReviewFindings.describe(finding)}`;
                const link = wrongFlagLink(finding);
                if (link) {
                    line.append(' ', link);
                }
                return line;
            });
        this.#panelFindings.replaceChildren(...lines);
        this.#panelFindings.hidden = lines.length === 0;
    }

    // Enables/disables the diff Highlight button — disabled on a side that has
    // no diagram to compare (UX-0003). Switch branch stays enabled.
    setHighlightButtonEnabled(enabled) {
        if (this.#highlightButton) {
            this.#highlightButton.disabled = !enabled;
        }
    }

    // Enables/disables the ✎ (open editor) button — disabled on a side that has no
    // diagram to edit (new/deleted schema in the MR): opening an edit tab for it
    // would produce a session with a null baseline (UX-0003 / whole-branch review).
    setEditButtonEnabled(enabled) {
        if (this.#editButton) {
            this.#editButton.disabled = !enabled;
        }
    }

    // Updates the file shown in the header (FEAT-0026): the path text (truncated
    // from the left via CSS, full path in the tooltip) and the link target for the
    // currently shown side. The two sides can differ when the file was renamed in
    // the MR: target keeps the old name/path (BUG-0002). A null/empty url (local
    // file or a side with no repo ref) renders an inactive, non-link path.
    setShownFile({ path, fileName, url }) {
        if (!this.#filePathElement) {
            return;
        }
        const text = path || fileName || '';
        // LRM prefix keeps the LTR path readable inside the rtl (left-truncating)
        // element, so the slashes are not reordered (FEAT-0026).
        this.#filePathElement.textContent = BpmnDifferView.LRM + text;
        this.#filePathElement.title = text;
        if (url) {
            this.#filePathElement.setAttribute('href', url);
            this.#filePathElement.classList.remove('differ-file-path-inactive');
        } else {
            this.#filePathElement.removeAttribute('href');
            this.#filePathElement.classList.add('differ-file-path-inactive');
        }
    }

    // Enables/disables the Download button — disabled on a side with no file to
    // download (new/deleted schema, or absent in both versions) (UX-0003).
    setDownloadButtonEnabled(enabled) {
        if (this.#downloadButton) {
            this.#downloadButton.disabled = !enabled;
        }
    }

    // Restores the last drag-saved panel width (clamped to the current window).
    #restorePropsWidth() {
        const saved = parseInt(localStorage.getItem(BpmnDifferView.PROPS_WIDTH_KEY), 10);
        if (Number.isFinite(saved)) {
            const width = BpmnDifferView.clampPanelWidth(
                saved, BpmnDifferView.PROPS_MIN_WIDTH, BpmnDifferView.maxPanelWidth());
            this.#propsCell.style.width = width + 'px';
        }
    }

    // Restores the last explicit hide/show choice (BUG-0018). No refit here: the
    // canvas is still visibility:hidden and gets fitted later when it renders.
    #restorePropsHidden() {
        if (BpmnDifferView.isPropsHiddenStored(localStorage.getItem(BpmnDifferView.PROPS_HIDDEN_KEY))) {
            this.#applyPropsHidden(true);
        }
    }

    // Applies the panel's visibility to the DOM, the toggle button and the flag.
    #applyPropsHidden(hidden) {
        this.#isPropsCellHidden = hidden;
        this.#propsCell.style.display = hidden ? 'none' : '';
        this.#splitterCell.style.display = hidden ? 'none' : '';
        this.#hidePropsButton.textContent = hidden
            ? BpmnDifferView.PROPS_HIDDEN_ICON
            : BpmnDifferView.PROPS_SHOWN_ICON;
        const label = hidden ? BpmnDifferView.PROPS_SHOW_LABEL : BpmnDifferView.PROPS_HIDE_LABEL;
        this.#hidePropsButton.title = label;
        this.#hidePropsButton.setAttribute('aria-label', label);
    }

    // mousedown on the splitter → track mousemove on document → resize the
    // panel; mouseup ends the drag, persists the width and refits the canvas.
    #wireSplitter() {
        const onMove = (event) => {
            const desired = window.innerWidth - event.clientX;
            const width = BpmnDifferView.clampPanelWidth(
                desired, BpmnDifferView.PROPS_MIN_WIDTH, BpmnDifferView.maxPanelWidth());
            this.#propsCell.style.width = width + 'px';
        };
        const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            document.body.style.userSelect = '';
            const width = parseInt(this.#propsCell.style.width, 10);
            if (Number.isFinite(width)) {
                localStorage.setItem(BpmnDifferView.PROPS_WIDTH_KEY, width);
            }
            this.#viewport.fit(true);
        };
        this.#splitterCell.addEventListener('mousedown', (event) => {
            event.preventDefault();
            // Drop any stale pair in case a previous mousedown never saw its
            // mouseup (e.g. another mouse button pressed mid-drag).
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            document.body.style.userSelect = 'none';
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
        });
    }

    #group() {
        const group = document.createElement('div');
        group.className = 'differ-btn-group';
        return group;
    }

    // opts: { text, icon, iconClass, title, ariaLabel, danger, strong, minWidth, disabled, onClick }
    #button(opts) {
        const button = document.createElement('button');
        button.className = BpmnDifferView.BTN_CLASS + ' differ-btn'
            + (opts.icon || opts.iconClass ? ' differ-icon-btn' : '')
            + (opts.strong ? ' differ-btn-strong' : '')
            + (opts.danger ? ' differ-btn-danger' : '');
        button.textContent = opts.icon || opts.text || '';
        // A CSS-drawn icon (no glyph fits): the class paints it.
        if (opts.iconClass) {
            button.classList.add(opts.iconClass);
        }
        if (opts.title) {
            button.title = opts.title;
        }
        // An icon button's text content is a glyph, so it needs a spelled-out
        // accessible name of its own.
        if (opts.ariaLabel) {
            button.setAttribute('aria-label', opts.ariaLabel);
        }
        if (opts.minWidth) {
            button.style.minWidth = opts.minWidth + 'px';
        }
        if (opts.disabled) {
            button.disabled = true;
        }
        button.addEventListener('click', opts.onClick);
        return button;
    }

    #isEditMode() {
        return this.#params.mode === DifferParams.MODE_EDIT;
    }

    #createHeader(parentElem) {
        const toolbar = document.createElement('div');
        toolbar.className = 'differ-toolbar';
        parentElem.appendChild(toolbar);

        //--- file group (FEAT-0026): clickable, left-truncating file path; the
        //    group can shrink so the path makes room for the rest of the toolbar.
        //    No "File:" label — the path itself (next to the download button) is
        //    self-explanatory and the saved width goes to the path.
        const fileGroup = this.#group();
        fileGroup.classList.add('differ-file-group');

        // Download stays first (left), at a stable position by the bar's edge, so it
        // does not drift with the path length; the path is truncated after it.
        const downloadTitle = this.#isEditMode()
            ? 'Download the edited .bpmn'
            : 'Download the file as shown for the current branch';
        this.#downloadButton = this.#button({
            iconClass: 'differ-icon-download',
            title: downloadTitle,
            ariaLabel: downloadTitle,
            onClick: () => this.#callbacks.onDownload()
        });
        fileGroup.appendChild(this.#downloadButton);

        // A real <a> so ctrl/middle-click and plain click (target=_blank) all open
        // the file in GitLab in a new tab. href/text are set per shown side via
        // setShownFile(); no href = an inactive, non-link path.
        this.#filePathElement = document.createElement('a');
        this.#filePathElement.className = 'differ-file-path';
        this.#filePathElement.target = '_blank';
        this.#filePathElement.rel = 'noopener noreferrer';
        fileGroup.appendChild(this.#filePathElement);
        toolbar.appendChild(fileGroup);

        //--- branch indicator group (left side). No "Branch:" label — the
        //    indicator shows the branch name(s) and "Switch branch" is right there.
        const branchGroup = this.#group();
        branchGroup.appendChild(this.#branchIndicator.createElement());
        toolbar.appendChild(branchGroup);

        //--- switch branch — own group, pinned to the right edge so it stays
        //    put regardless of the branch name length (the primary action).
        //    Meaningless in edit mode: the editor owns exactly one side, so the
        //    spacer moves to the view group instead (FEAT-0031).
        if (!this.#isEditMode()) {
            const switchGroup = this.#group();
            switchGroup.classList.add('differ-toolbar-spacer');
            switchGroup.appendChild(this.#button({
                text: 'Switch branch',
                strong: true,
                disabled: !this.#params.isSourceVersionDefined(),
                onClick: () => this.#callbacks.onSwitchBranch()
            }));
            toolbar.appendChild(switchGroup);
        }

        //--- view group
        const viewGroup = this.#group();
        if (this.#isEditMode()) {
            viewGroup.classList.add('differ-toolbar-spacer');
        }
        viewGroup.appendChild(this.#button({
            icon: '+', title: 'Zoom in',
            onClick: () => this.#viewport.zoomIn()
        }));
        viewGroup.appendChild(this.#button({
            icon: '−', title: 'Zoom out',
            onClick: () => this.#viewport.zoomOut()
        }));
        viewGroup.appendChild(this.#button({
            icon: '⤢', title: 'Fit view',
            onClick: () => this.#viewport.fit(true)
        }));

        if (this.#isEditMode()) {
            // Edit mode splits the right half into one group per job, so the bar
            // reads left to right as zoom | colour | history (FEAT-0031): the zoom
            // group closes here, and the colouring group carries the toggle AND the
            // swatches the colour control appends into it. The panel toggle and the
            // exits follow in the shared right-hand group below.
            toolbar.appendChild(viewGroup);

            // The "colour the edits" toggle replaces ☼ — it governs the same idea
            // (show the diff) but also governs the export (FEAT-0031).
            this.#coloringButton = this.#button({
                icon: BpmnDifferView.COLORING_ICON, title: 'Colour the edits — on',
                onClick: () => {
                    this.#editColoringEnabled = this.#callbacks.onToggleEditColoring();
                    this.#refreshColoringButton();
                }
            });
            this.#coloringButton.classList.add('differ-coloring-btn');
            this.#refreshColoringButton();
            this.#editGroup = this.#group();
            this.#editGroup.appendChild(this.#coloringButton);
            toolbar.appendChild(this.#editGroup);

            const historyGroup = this.#group();
            // Both start disabled: an untouched session has nothing to undo, and the
            // pair doubles as the "there is unsaved work" signal (BpmnDiffer keeps
            // them in step with the command stack).
            this.#undoButton = this.#button({
                icon: '↶', title: 'Undo (Ctrl+Z)', disabled: true,
                onClick: () => this.#callbacks.onUndo()
            });
            this.#redoButton = this.#button({
                icon: '↷', title: 'Redo (Ctrl+Y)', disabled: true,
                onClick: () => this.#callbacks.onRedo()
            });
            historyGroup.appendChild(this.#undoButton);
            historyGroup.appendChild(this.#redoButton);
            toolbar.appendChild(historyGroup);

        } else {
            const highlightButton = this.#button({
                icon: '☼',
                title: 'Turn diff highlight on',
                disabled: !this.#params.isSourceVersionDefined(),
                onClick: () => {
                    const enabled = this.#callbacks.onToggleHighlight();
                    highlightButton.textContent = enabled ? '☀' : '☼';
                    highlightButton.title = enabled ? 'Turn diff highlight off' : 'Turn diff highlight on';
                }
            });
            this.#highlightButton = highlightButton;
            viewGroup.appendChild(highlightButton);

            this.#editButton = this.#button({
                icon: '✎', title: 'Edit this diagram in a new tab',
                onClick: () => this.#callbacks.onOpenEditor()
            });
            viewGroup.appendChild(this.#editButton);
            toolbar.appendChild(viewGroup);
            if (this.#reviewNavigator) {
                toolbar.appendChild(this.#reviewNavigator.createElement());
            }
        }

        //--- back navigation (FEAT-0023), only when there is somewhere to go back
        this.#appendBackNavigator(toolbar);

        //--- right-hand group: the panel toggle and feedback (FEAT-0024). Both
        //    modes end here, so the toggle sits in the same place either way.
        const rightGroup = this.#group();
        rightGroup.appendChild(this.#createHidePropsButton());
        this.#feedbackButton = this.#button({
            icon: '💬',
            title: BpmnDifferView.FEEDBACK_TITLE,
            ariaLabel: BpmnDifferView.FEEDBACK_TITLE,
            onClick: () => this.#callbacks.onFeedback()
        });
        rightGroup.appendChild(this.#feedbackButton);
        toolbar.appendChild(rightGroup);

        // Uncaught failures are the ones the user may never see in the console —
        // badge the button so the report happens at the moment of friction. Not
        // console.error: dmn-js emits one on every load (INFRA-0001).
        const flagFailure = () => {
            this.#feedbackButton.classList.add('differ-feedback-alert');
            this.#feedbackButton.title = BpmnDifferView.FEEDBACK_ALERT_TITLE;
            this.#feedbackButton.setAttribute('aria-label', BpmnDifferView.FEEDBACK_ALERT_TITLE);
        };
        window.addEventListener('error', flagFailure);
        window.addEventListener('unhandledrejection', flagFailure);

        //--- close group (destructive, separated)
        const closeGroup = this.#group();
        closeGroup.appendChild(this.#button({
            icon: '✕', title: 'Close', danger: true,
            onClick: () => window.close()
        }));
        toolbar.appendChild(closeGroup);
    }

    // The control builds its own group (split ⤴ + ▾ + menu) or returns null when
    // there is nothing to offer (opened directly with no callers to list).
    #appendBackNavigator(toolbar) {
        if (!this.#backNavigator) {
            return;
        }
        const element = this.#backNavigator.createElement();
        if (element) {
            toolbar.appendChild(element);
        }
    }

    #createHidePropsButton() {
        const button = this.#button({
            icon: BpmnDifferView.PROPS_SHOWN_ICON,
            title: BpmnDifferView.PROPS_HIDE_LABEL,
            ariaLabel: BpmnDifferView.PROPS_HIDE_LABEL,
            onClick: () => {
                const hidden = !this.#isPropsCellHidden;
                this.#applyPropsHidden(hidden);
                // Persist the explicit choice so it survives dive-in/out (BUG-0018).
                localStorage.setItem(BpmnDifferView.PROPS_HIDDEN_KEY, hidden ? '1' : '0');
                // Doesn't always work the first time, so call fit twice
                this.#viewport.fit(true);
                this.#viewport.fit(true);
            }
        });
        this.#hidePropsButton = button;
        return button;
    }

    // A labelled checkbox (a real control, reachable by keyboard); returns the input,
    // whose parent is the label. `suffix` is a node appended to the label text.
    #checkbox(text, checked, suffix = null) {
        const label = document.createElement('label');
        label.style.marginLeft = '12px';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = checked;
        label.append(input, ' ' + text);
        if (suffix) {
            label.append(suffix);
        }
        return input;
    }

    #restoreHideMinor() {
        try {
            return localStorage.getItem(BpmnDifferView.HIDE_MINOR_KEY) === '1';
        } catch (error) {
            return false;
        }
    }

    // The level counters and toggles of the changes table, in a cell of the footer row.
    #createLevelControls(row) {
        const levelCountsElement = document.createTextNode('');
        const hideMinorCountElement = document.createTextNode(' (0)');
        const flaggedFirstInput = this.#checkbox('Flagged first', true);
        this.#hideMinorInput = this.#checkbox('Hide minor changes', this.#restoreHideMinor(), hideMinorCountElement);
        this.#hideMinorInput.addEventListener('change', () => {
            try {
                localStorage.setItem(BpmnDifferView.HIDE_MINOR_KEY, this.#hideMinorInput.checked ? '1' : '0');
            } catch {
                // a blocked storage only loses the memory of the choice
            }
            this.#callbacks.onToggleHideMinor();
        });
        const cellLevels = document.createElement('td');
        cellLevels.style.paddingLeft = '16px';
        cellLevels.style.whiteSpace = 'nowrap';
        cellLevels.append(
            levelCountsElement, this.#hideMinorInput.parentElement, flaggedFirstInput.parentElement);
        row.appendChild(cellLevels);
        return { levelCountsElement, hideMinorCountElement, flaggedFirstInput };
    }

    #createFooter(parentElem) {
        const table = document.createElement('table');
        parentElem.appendChild(table);

        const row1 = document.createElement('tr');
        table.appendChild(row1);
        const row2 = document.createElement('tr');
        table.appendChild(row2);

        //------ header
        const cellChangedLabel = document.createElement('td');
        cellChangedLabel.style.minWidth = '70px';
        cellChangedLabel.style.height = '32px';
        cellChangedLabel.style.textAlign = 'right';
        cellChangedLabel.appendChild(document.createTextNode('Changed:'));
        row1.appendChild(cellChangedLabel);

        const changedTextElement = document.createTextNode('');
        const cellChanged = document.createElement('td');
        cellChanged.style.minWidth = '40px';
        cellChanged.style.height = '32px';
        cellChanged.appendChild(changedTextElement);
        row1.appendChild(cellChanged);

        const addedRemovedLabelElement = document.createTextNode('');
        const cellAddedRemovedLabel = document.createElement('td');
        cellAddedRemovedLabel.style.minWidth = '75px';
        cellAddedRemovedLabel.style.height = '32px';
        cellAddedRemovedLabel.style.textAlign = 'right';
        cellAddedRemovedLabel.appendChild(addedRemovedLabelElement);
        row1.appendChild(cellAddedRemovedLabel);

        const addedRemovedTextElement = document.createTextNode('');
        const cellAddedRemoved = document.createElement('td');
        cellAddedRemoved.style.minWidth = '40px';
        cellAddedRemoved.style.height = '32px';
        cellAddedRemoved.appendChild(addedRemovedTextElement);
        row1.appendChild(cellAddedRemoved);

        const levelControls = isReviewOn(this.#params.reviewProfile) ? this.#createLevelControls(row1) : null;

        //----- body
        const cellBody = document.createElement('td');
        cellBody.setAttribute("colspan", levelControls ? "6" : "5");
        const changesTableDiv = document.createElement('div');
        // A fixed height, not a max: Switch branch changes the number of rows, and the
        // canvas must not resize with it (UX-0005). BUG-0021: needs units, a bare Number
        // serializes to invalid CSS and is ignored.
        changesTableDiv.style.height = '250px';
        changesTableDiv.style.overflowY = 'auto';
        cellBody.appendChild(changesTableDiv);
        row2.appendChild(cellBody);

        const changesTable = document.createElement('table');
        changesTable.className = 'table-fixed-header changes-table';
        changesTableDiv.appendChild(changesTable);

        this.#changesTableView = new ChangesTableView(
            changedTextElement,
            addedRemovedLabelElement,
            addedRemovedTextElement,
            changesTable,
            levelControls
        );

        // button
        const cellShowChangesButton = document.createElement('td');
        cellShowChangesButton.style.width = '100%';
        cellShowChangesButton.style.textAlign = 'right';
        row1.appendChild(cellShowChangesButton);

        changesTableDiv.style.display = 'none';
        const showChangesButton = this.#button({
            text: 'Show changes',
            minWidth: 124,
            onClick: () => {
                if (changesTableDiv.style.display === 'block') {
                    showChangesButton.textContent = 'Show changes';
                    changesTableDiv.style.display = 'none';
                    this.#changesTableView.resetSelection();
                } else {
                    showChangesButton.textContent = 'Hide changes';
                    changesTableDiv.style.display = 'block';
                }
                // Doesn't always work the first time, so call fit twice
                this.#viewport.fit(true);
                this.#viewport.fit(true);
            }
        });
        cellShowChangesButton.appendChild(showChangesButton);
    }
}
