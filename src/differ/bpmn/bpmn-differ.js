// Orchestrates the BPMN differ page: wires the view, the bpmn-js modeler,
// the diagram versions and the diff highlighting together
class BpmnDiffer {
    static MSG_ID = 'msg_bpmn_71e23e639965407fb9c87f100a56c898';

    // BUG-0011: the differ renders BPMN through the full BpmnJS Modeler (needed by
    // diff highlighting via `modeling.setColor` and the properties panel), so it
    // stays editable unless we veto the edit interactions. These are the cancelable
    // bpmn-js events; a high-priority listener returning false aborts the action
    // before the default editing handlers run. Viewing (click/selection, hover,
    // overlays, zoom/pan) is untouched.
    //
    // BUG-0015: `element.dblclick`/`directEditing.activate` are deliberately NOT
    // vetoed — double-click opens the contenteditable label overlay, the only way
    // to select & copy a label/comment text on the canvas. The overlay's edits are
    // blocked separately via a `beforeinput` veto (see show()), keeping it read-only
    // while preserving copy.
    static EDIT_EVENTS = [
        'shape.move.start', 'bendpoint.move.start', 'connectionSegment.move.start',
        'resize.start', 'connect.start', 'global-connect.start'
    ];

    // FEAT-0023: re-asserting the dive-out auto-selection until the properties
    // panel (which subscribes to selection.changed only after its async mount)
    // reflects it. Bounded so a panel that never confirms cannot loop forever.
    static PANEL_SELECT_MAX_ATTEMPTS = 15;
    static PANEL_SELECT_RETRY_MS = 120;

    #rawParams;
    #params = null;
    #colors = null;
    #platformClient = null;
    #versions = null;
    #branchIndicator = null;
    #view = null;

    // Which Camunda engine the diagrams target (FEAT-0038); decided from the
    // loaded versions before the modeler is built.
    #dialect = CAMUNDA_DIALECT.C7;
    #bpmnJS = null;
    #elementRegistry = null;
    #selection = null;
    #viewport = null;
    #selectedElementId = null;

    #xmlComparator = null;
    // FEAT-0040: the two comparison directions (head = what the MR side shows against
    // the target, base = the reverse), computed once per tab; null when not both exist.
    #diffs = null;
    #review = null;
    // The compared documents' dialect ids [base, head], for Wrong flag? (the panel's
    // #dialect can be forced to C7 and names one side only).
    #reviewDialects = [];
    #reviewNavigator = null;
    #findingBadges = null;
    #diffHighlighter = null;
    #changesTableView = null;
    #propertiesPanelHighlighter = null;
    #propertiesGroupExpander = null;
    #processFileIndex = null;
    #callActivityLocator = null;
    #callActivityNavigator = null;
    #decisionLocator = null;
    #decisionNavigator = null;
    #callerLocator = null;
    #backNavigator = null;
    #tabNavigator = null;
    #handlerLocator = null;
    #handlerNavigator = null;
    #correlationLocator = null;
    #correlationNavigator = null;
    #elementSearcher = null;
    #searchPanel = null;
    #editSession = null;
    #reshowing = Promise.resolve();
    // A review repaint may only touch a canvas whose diff is painted and no import is in flight.
    #diffPainted = false;

    // platformClient (the differ-scope PlatformClient seam, REFAC-0004) is built
    // by the bootstrap main() and injected here — the orchestrator no longer
    // chooses the client, mirroring content-scope App + repo-provider-factory.
    constructor(rawParams, platformClient) {
        this.#rawParams = rawParams;
        this.#platformClient = platformClient;
    }

    async show() {
        console.debug('diff params:', ConsoleLog.describeDifferParams(this.#rawParams));
        this.#init();
        console.debug('init done');

        this.#view.build();
        // console.debug('bpmn div created');
        this.#viewport = this.#view.viewport;
        this.#changesTableView = this.#view.changesTableView;

        // The dialect decides the moddle and the panel, so the versions are loaded
        // before the modeler is built. A failed load keeps the C7 modeler and is
        // reported below, once everything is wired, exactly as before.
        let loadError = null;
        try {
            await this.#loadVersions();
            // Edit mode imports only the edited side, so only its own dialect counts:
            // editing the C7 side of a migration must not write zeebe:* into it.
            this.#dialect = this.#isEditMode()
                ? detectCamundaDialect(this.#params.editSide === DifferParams.EDIT_SIDE_TARGET
                    ? this.#versions.branchXml
                    : this.#versions.mrXml)
                : detectCamundaDialect(this.#versions.branchXml, this.#versions.mrXml);
        } catch (error) {
            loadError = error;
        }
        if (this.#dialect === CAMUNDA_DIALECT.C8 && !this.#params.zeebeBpmnModdle) {
            // Params from a differ tab of an older version carry no Zeebe descriptor.
            console.warn('camunda 8 diagram, but no zeebe moddle in the params: showing it as camunda 7');
            this.#dialect = CAMUNDA_DIALECT.C7;
        }
        console.debug('camunda dialect:', this.#dialect.id);

        this.#bpmnJS = this.#createModeler();
        // console.debug('bpmn js created');

        const bpmnJSCanvas = this.#bpmnJS.get('canvas');
        this.#elementRegistry = this.#bpmnJS.get('elementRegistry');
        const bpmnJSModeling = this.#bpmnJS.get('modeling');
        this.#selection = this.#bpmnJS.get('selection');
        const bpmnJSEventBus = this.#bpmnJS.get('eventBus');
        const bpmnJSOverlays = this.#bpmnJS.get('overlays');
        this.#keepOutlinesRendered(bpmnJSEventBus, this.#bpmnJS.get('outline'));

        this.#viewport.setBpmnCanvas(bpmnJSCanvas);
        this.#diffHighlighter = new DiffHighlighter(bpmnJSCanvas, this.#elementRegistry, bpmnJSModeling, this.#colors);
        if (this.#changesTableView) {
            this.#changesTableView.init(
                this.#elementRegistry, this.#diffHighlighter, bpmnJSCanvas, this.#selection, bpmnJSEventBus,
                this.#colors);
        }
        this.#propertiesPanelHighlighter.init(this.#elementRegistry);
        this.#propertiesGroupExpander.init(this.#elementRegistry);
        this.#callActivityNavigator = new CallActivityNavigator(
            bpmnJSOverlays,
            this.#elementRegistry,
            this.#callActivityLocator,
            () => this.#selectedElementId,
            () => this.#getShownRef(),
            (processFilePath, processFileName) => this.#diveIntoCalledDiffer(processFilePath, processFileName),
            (url) => window.open(url, '_blank'),
            () => this.#dialect
        );
        this.#decisionNavigator = new DecisionNavigator(
            bpmnJSOverlays,
            this.#elementRegistry,
            this.#decisionLocator,
            () => this.#selectedElementId,
            () => this.#getShownRef(),
            (decisionFilePath, decisionFileName) => this.#diveIntoCalledDiffer(decisionFilePath, decisionFileName),
            (url) => window.open(url, '_blank'),
            () => this.#dialect
        );
        this.#handlerNavigator = new HandlerNavigator(
            bpmnJSOverlays,
            this.#elementRegistry,
            this.#handlerLocator,
            this.#params.changeRequestId,
            () => this.#selectedElementId,
            () => this.#getShownRef(),
            (url) => window.open(url, '_blank'),
            (url) => this.#tabNavigator.navigateOpenerTab(url),
            () => this.#dialect,
            this.#params.platform.kind === 'github' ? 'PR' : 'MR'
        );
        this.#correlationNavigator = new CorrelationNavigator(
            bpmnJSOverlays,
            this.#elementRegistry,
            this.#correlationLocator,
            () => this.#selectedElementId,
            () => this.#getShownRef(),
            (url) => window.open(url, '_blank')
        );

        this.#findingBadges = new FindingBadges(bpmnJSOverlays, this.#elementRegistry);

        this.#elementSearcher = new ElementSearcher();
        this.#searchPanel = new SearchPanel(
            bpmnJSCanvas,
            this.#elementRegistry,
            this.#selection,
            this.#elementSearcher
        );
        this.#searchPanel.attach();

        if (this.#isEditMode()) {
            // No keyboard.bind() call: diagram-js binds Keyboard implicitly on
            // canvas.init (to the canvas SVG, which carries tabindex), so undo/redo,
            // Delete and copy/paste are live as soon as the canvas has focus. Passing
            // an explicit node is unsupported since diagram-js 15 and only logs an
            // error. Focus-scoped is what we want anyway: keystrokes in the
            // properties panel never reach the canvas bindings.
            // Mute 4 (palette + context pad) is CSS — see the body class below.
            document.body.classList.add('differ-edit-mode');
        } else {
            // BUG-0011: veto edit interactions on the canvas. High priority so the
            // veto fires before the default editing handlers; returning false aborts
            // the action so no command is created.
            bpmnJSEventBus.on(BpmnDiffer.EDIT_EVENTS, 2000, () => false);

            // BUG-0014: keep the panel's text fields (input/textarea) selectable and
            // copyable while still blocking edits. BUG-0011 disabled them via CSS
            // `pointer-events: none`, which also killed click/select/copy. Instead veto
            // value mutations with a delegated capture-phase `beforeinput` listener:
            // it cancels typing, delete, paste and drop, while Ctrl/Cmd+C and selection
            // never fire `beforeinput`, so copying keeps working. Delegating on the
            // stable panel container (preact re-renders `.bio-properties-panel` inside
            // it) survives re-renders without re-binding. Non-text controls (toggles,
            // buttons, select) stay disabled via CSS — see styles.css; the FEEL editors
            // (contenteditable) get the key/paste veto below instead.
            //
            // BUG-0015: keep canvas label/comment text selectable and copyable while
            // blocking edits. Double-click opens bpmn-js' contenteditable overlay
            // (.djs-direct-editing-content) — the only way to copy SVG label text — but
            // it must stay read-only. Same trick as the panel above: a delegated
            // capture-phase `beforeinput` veto cancels typing, delete, paste and drop,
            // while Ctrl/Cmd+C and selection never fire `beforeinput`, so copying keeps
            // working. Delegating on the stable canvas container survives the lazy
            // re-creation of the overlay without polling/MutationObserver.
            for (const containerId of [BpmnDifferView.PROPS_ID, BpmnDifferView.CANVAS_ID]) {
                const container = document.getElementById(containerId);
                if (container) {
                    container.addEventListener('beforeinput', (event) => event.preventDefault(), true);
                }
            }
            this.#vetoFeelEditorEdits(document.getElementById(BpmnDifferView.PROPS_ID));
        }

        bpmnJSEventBus.on('selection.changed', (event) => {
            if (event.newSelection.length !== 1) {
                // The panel now shows the root (or a multi-selection), so the id must
                // follow it: anything that later reads it — the edit recompute's
                // repaint, the navigators, the post-import re-select — would otherwise
                // act on an element the user no longer has selected, and paint the
                // previous element's groups into whatever panel is on screen.
                this.#selectedElementId = null;
                this.#propertiesPanelHighlighter.resetHighlighting();
                this.#showPanelFindings(null);
                this.#highlightRootPanel();
                return;
            }
            this.#onSelectedElementChanged(event.newSelection[0].id);
        });

        this.#hideModelerPalette();

        if (this.#isEditMode()) {
            this.#editSession = new EditSession({
                modeler: this.#bpmnJS,
                comparator: this.#xmlComparator,
                painter: new EditDiffPainter(bpmnJSCanvas, this.#elementRegistry),
                propertiesPanelHighlighter: this.#propertiesPanelHighlighter,
                onColoringPaused: (paused) => this.#view.setEditColoringPaused(paused),
                onDiffUpdated: () => this.#selectedElementId
                    ? this.#propertiesPanelHighlighter.highlightDiffPropGroups(this.#selectedElementId)
                    : this.#highlightRootPanel()
            });

            // A manual colour changes which elements count as "explicitly coloured",
            // so the diff layer must be re-resolved — setColor is a command, so the
            // session's own commandStack.changed listener already does it.
            const colorControl = new EditColorControl(bpmnJSModeling, this.#selection);
            this.#view.editGroup.appendChild(colorControl.createElement());
            colorControl.registerContextPad(this.#bpmnJS.get('contextPad'));
            bpmnJSEventBus.on('selection.changed', (event) =>
                colorControl.setEnabled(event.newSelection.length > 0));

            // ↶/↷ mirror the stack, so they are honest about what they will do and
            // together they show whether the session has unsaved work.
            const commandStack = this.#bpmnJS.get('commandStack');
            bpmnJSEventBus.on('commandStack.changed', () =>
                this.#view.setHistoryEnabled(commandStack.canUndo(), commandStack.canRedo()));
        }

        if (loadError) {
            // loadFileContent has already retried once; a second failure would
            // otherwise leave the loading spinner up for good.
            console.error('cannot load the file', loadError);
            this.#view.showEmptyState('Could not load the file. Reload the tab to try again.');
            this.#view.setDownloadButtonEnabled(false);
            return;
        }

        if (!this.#versions.branchXml && !this.#versions.mrXml) {
            // File absent in both versions (BUG-0001): show a placeholder instead
            // of a blank page. The detailed error is logged by #loadVersions().
            this.#view.showEmptyState('File does not exist in either version');
            this.#view.setDownloadButtonEnabled(false);
            return;
        }

        this.#reviewChanges();
        this.#review.onChange(() => {
            this.#reshowing = this.#reshowing.then(() => this.#repaintReview());
        });

        // Kick off the changed-handler scan in the background instead of awaiting
        // it: on large MRs it fetches dozens of handler files and used to delay
        // the first render by seconds. The diagram renders immediately; the scan
        // refreshes the badges once it completes (see #loadChangedHandlers).
        this.#loadChangedHandlers();

        if (this.#isEditMode()) {
            // Only the edited side is imported; the other one still feeds colour
            // layer 3 (the MR diff) through #paintDiffs.
            if (this.#params.editSide === DifferParams.EDIT_SIDE_TARGET) {
                await this.#showBranch();
            } else {
                await this.#showMr();
            }
        } else if (this.#versions.mrXml) {
            await this.#showMr();
        } else {
            await this.#showBranch();
        }

        if (this.#editSession) {
            // The baseline must be taken from the freshly imported model, before the
            // user can touch anything.
            await this.#editSession.start();
        }

        // Show canvas after the differ is completely rendered
        this.#view.showCanvas();

        // Wait until the properties panel has mounted before the initial selection
        // below. BUG-0023: this used to also set the panel's `max-height` from its
        // offsetHeight here, but when the panel loads hidden (display:none, see
        // [BUG-0018]) that height is 0, producing `max-height: 0` that stays on the
        // scroll container and collapses the panel to empty when later shown.
        // Scrolling is owned by the panel cell's inner div ([BUG-0021]), so the
        // max-height was redundant when visible and harmful when hidden — dropped.
        await this.#awaitPropertiesPanelMounted();

        // Dive-out (FEAT-0023): if opened by stepping up to a caller, select the
        // Call Activity from which it calls the diagram we came from, so the call
        // site is highlighted (and its dive-in arrow is right there to go back).
        // Runs AFTER the properties panel has mounted (the await above waits for
        // its container): the panel renders the selection only from selection.changed
        // events it receives once subscribed, so selecting earlier — before its
        // async first mount — leaves the panel blank until the user clicks again.
        this.#applyInitialCallActivitySelection();

        if (this.#isEditMode()) {
            // Test seam (FEAT-0031): the e2e suite asserts the command stack is
            // untouched by our own painting. Edit mode only.
            window.__bpmnDifferModeler = this.#bpmnJS;
        }

        console.debug('ready!');
    }

    #init() {
        this.#params = new DifferParams(this.#rawParams);
        this.#colors = DIFF_COLOR_SCHEMES[this.#params.colorScheme];
        applyDiffColorScheme(document.documentElement.style, this.#colors);
        this.#params.requirePlatformInfo();

        this.#versions = new DiagramVersions(this.#params, this.#platformClient);
        this.#branchIndicator = new BranchIndicator(
            this.#params.targetLabel, this.#params.sourceLabel, !!this.#params.localFileContent);
        this.#xmlComparator = new BpmnXmlComparator();
        // ProcessFileIndex is kept only as the fallback path of CallActivityLocator
        // (full repository tree walk); the primary path is a targeted code search.
        // It stays GitLab-specific by design — the "doomed" fallback is not ported
        // to other platforms (REFAC-0004 / REFAC-0007), so it still reads the
        // platform descriptor's GitLab fields directly rather than the client.
        // Other platforms get no fallback index.
        this.#processFileIndex = this.#params.platform.kind === 'gitlab'
            ? new ProcessFileIndex(
                this.#params.platform.projectUrl,
                this.#params.platform.hostUrl,
                this.#params.platform.projectId,
                this.#params.targetRef
            )
            : null;
        this.#callActivityLocator = new CallActivityLocator(this.#platformClient, this.#processFileIndex);
        // FEAT-0005: resolve the DMN file called from a Business Rule Task
        // (decisionRef → defining .dmn) by a targeted code search; no fallback.
        this.#decisionLocator = new DecisionLocator(this.#platformClient);
        this.#callerLocator = new CallerLocator(this.#platformClient, () => this.#dialect);
        // Shared opener-tab navigation (open a nested differ, step back to the
        // opener) used by both the dive-in and dive-out paths (FEAT-0005).
        this.#tabNavigator = new DifferTabNavigator();
        // Register this tab in the cross-tab registry so any other tab navigating
        // to the same diagram reuses it instead of opening a duplicate (BUG-0017).
        this.#tabNavigator.registerTab(this.#params.identityKey());
        this.#handlerLocator = new HandlerLocator(this.#platformClient, this.#params.handlerAnnotations);
        // FEAT-0027: locate where a message-catching element is woken up in code,
        // by the message name (correlateMessage / publishMessage).
        this.#correlationLocator = new CorrelationLocator(this.#platformClient);
        this.#propertiesPanelHighlighter = new PropertiesPanelHighlighter(
            new ConditionFormatter(),
            // In edit mode the panel always shows the newer version: the diff is the
            // user's own edits against the baseline taken at import, so an entry that
            // exists only here was added, whichever side is being edited.
            () => !this.#isEditMode() && this.#branchIndicator.isTargetBranchShown(),
            this.#colors
        );
        // FEAT-0029: auto-expand the property groups relevant to the selected element.
        this.#propertiesGroupExpander = new PropertiesGroupExpander(() => this.#dialect);
        this.#view = new BpmnDifferView(this.#params, this.#branchIndicator, {
            onDownload: () => this.#isEditMode()
                ? this.#downloadEditedFile()
                : this.#downloadShownBranchFile(),
            onSwitchBranch: () => this.#switchBranch(),
            onToggleHighlight: () => this.#toggleHighlight(),
            onOpenEditor: () => this.#openEditor(),
            onFeedback: () => this.#openFeedbackIssue(),
            onUndo: () => this.#bpmnJS.get('commandStack').undo(),
            onRedo: () => this.#bpmnJS.get('commandStack').redo(),
            onToggleEditColoring: () => this.#editSession.setColoringEnabled(
                !this.#editSession.coloringEnabled),
            onToggleHideMinor: () => this.#reshowCurrentSide(),
            onShowAll: () => {
                this.#review.setShowHidden(true);
                this.#reshowCurrentSide();
            }
        });
        // Back navigation (FEAT-0023): default back to where we came from, plus a
        // picker of any diagram that calls this one (reverse blob-search, lazy).
        this.#backNavigator = new BackNavigator({
            callerLocator: this.#callerLocator,
            divedInFrom: this.#params.divedInFrom,
            getProcessIdsFunc: () => this.#getCurrentProcessIds(),
            getCurrentRefFunc: () => this.#getShownRef(),
            currentFilePath: this.#params.filePath,
            onDiveOutToOpener: () => this.#diveOutToOpener(),
            onOpenCaller: (filePath, fileName) => this.#diveOutToCallerDiffer(filePath, fileName),
            onOpenUrl: (url) => window.open(url, '_blank')
        });
        this.#view.setBackNavigator(this.#backNavigator);
        this.#reviewNavigator = new ReviewNavigator((finding) => this.#revealFinding(finding),
            (finding) => this.#wrongFlagLinkFor(finding));
        this.#view.setReviewNavigator(this.#reviewNavigator);
    }

    // Every outline-based marker we paint (the ☼ diff highlight, search matches,
    // the edit-mode diff) is styled through the .djs-outline child of the element.
    // Since the diagram-js 15.17 → 15.24 bump (bpmn-js 18.25) that child is created
    // lazily, only when an element is hovered or selected, so the markers landed on
    // elements that had nothing to style and the user saw no effect (BUG-0030).
    // Restore the eager creation diagram-js did on render until then.
    #keepOutlinesRendered(eventBus, outline) {
        eventBus.on(['shape.added', 'connection.added'], ({ element }) => {
            if (element.parent) {
                outline.createOutline(element);
            }
        });
    }

    // Keys that only move the caret or the selection, and copying.
    static #READ_ONLY_KEYS = new Set([
        'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown',
        'Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'
    ]);

    // The panel's FEEL editors (CodeMirror, contenteditable — every FEEL value of the
    // Zeebe panel) apply edits from their own keydown, paste, cut and drop handlers,
    // which the beforeinput veto never sees. Stopping those events in the capture
    // phase, before they reach the editor, keeps it selectable and copyable.
    #vetoFeelEditorEdits(container) {
        if (!container) {
            return;
        }
        const inEditor = (event) => event.target instanceof Element && event.target.closest('[contenteditable]');
        const veto = (event) => {
            event.preventDefault();
            event.stopPropagation();
        };
        container.addEventListener('keydown', (event) => {
            const copyOrSelectAll = (event.ctrlKey || event.metaKey) && ['c', 'a'].includes(event.key.toLowerCase());
            if (inEditor(event) && !copyOrSelectAll && !BpmnDiffer.#READ_ONLY_KEYS.has(event.key)) {
                veto(event);
            }
        }, true);
        for (const type of ['paste', 'cut', 'drop']) {
            container.addEventListener(type, (event) => {
                if (inEditor(event)) {
                    veto(event);
                }
            }, true);
        }
    }

    #createModeler() {
        return new BpmnJS({
            container: '#' + BpmnDifferView.CANVAS_ID,
            propertiesPanel: {
                parent: '#' + BpmnDifferView.PROPS_ID
            },
            additionalModules: [
                window.BpmnJSPropertiesPanel.BpmnPropertiesPanelModule,
                window.BpmnJSPropertiesPanel.BpmnPropertiesProviderModule,
                this.#dialect.propertiesProviderModule()
            ],
            // One descriptor only: camunda and zeebe both define modelerTemplate,
            // and moddle rejects every bpmn:process when both are registered.
            moddleExtensions: this.#dialect.moddleExtensions(this.#params)
        });
    }

    async #loadVersions() {
        console.debug('loading branch bpmn xml...');
        await this.#versions.loadBranchXml();

        if (this.#params.sourceRef) {
            console.debug('loading mr bpmn xml...');
            await this.#versions.loadMrXml();
        } else if (this.#params.localFileContent) {
            console.debug('using local file context as mr');
            this.#versions.useLocalFileContentAsMr();
        } else {
            console.debug('no source version: branch view shows one version');
        }

        if (!this.#versions.branchXml && !this.#versions.mrXml) {
            console.error(
                'bpmn file is unavailable in both versions;',
                `target branch url: ${this.#platformClient.rawFileUrl(this.#params.targetRef, this.#params.filePath)};`,
                `mr url: ${this.#params.sourceRef ? this.#platformClient.rawFileUrl(this.#params.sourceRef, this.#params.filePath) : '<no sourceRef>'}`
            );
        }
    }

    #downloadShownBranchFile() {
        if (this.#branchIndicator.isTargetBranchShown()) {
            this.#versions.download(this.#versions.branchXml, this.#params.targetLabel, this.#params.targetFileName);
        } else {
            this.#versions.download(this.#versions.mrXml, this.#params.sourceLabel, this.#params.fileName);
        }
    }

    // FEAT-0031: export the edited model and re-apply the diff colours onto the
    // XML string. They are not in the model on purpose (see EditDiffPainter), so
    // this is where they enter the file — and where the "colour the edits" toggle
    // decides whether they do, since it governs the very map used here.
    async #downloadEditedFile() {
        const xml = await this.#editSession.currentXml();
        const colored = EditXmlColorizer.apply(xml, this.#editSession.currentColorMap(), this.#colors);
        // The edited side names the download: target keeps its own (possibly
        // renamed, BUG-0002) name, mirroring #downloadShownBranchFile.
        const editedFileName = this.#params.editSide === DifferParams.EDIT_SIDE_TARGET
            ? this.#params.targetFileName
            : this.#params.fileName;
        downloadTextFile(colored, EditSession.editedFileName(editedFileName));
    }

    #switchBranch() {
        if (this.#branchIndicator.isTargetBranchShown()) { // Current branch - switch to MR
            if (this.#versions.mrXml) {
                this.#showMr();
            } else {
                // File is absent in the MR/source version (deleted in this MR)
                this.#showAbsentSide(false);
            }
        } else { // Current MR - try to switch to branch
            if (this.#versions.branchXml) {
                this.#showBranch();
            } else {
                // File is absent in the target version (new file in this MR)
                this.#showAbsentSide(true);
            }
        }
    }

    // Repaints the side on screen (the import clears the old colouring); a side with
    // no diagram has nothing to repaint. Queued, so quick toggles never overlap imports.
    #reshowCurrentSide() {
        this.#reshowing = this.#reshowing.then(() => this.#reshowSide());
    }

    async #reshowSide() {
        // A load failure leaves no review (and nothing to repaint).
        if (!this.#review) {
            return;
        }
        try {
            if (this.#branchIndicator.isTargetBranchShown()) {
                if (this.#versions.branchXml) {
                    await this.#showBranch();
                }
            } else if (this.#versions.mrXml) {
                await this.#showMr();
            }
        } catch (error) {
            console.error('cannot repaint the diagram', error);
        }
    }

    // Switches to a side where the file does not exist: empties the canvas,
    // marks the absence in the branch label and drops the now-meaningless diff
    // highlight, table and selection (UX-0003). The highlight state itself is
    // kept so it re-applies when switching back to the side that has a diagram.
    #showAbsentSide(targetSide) {
        this.#clearDiagram();
        this.#view.hideEmptyState();
        this.#view.setShownFile(this.#shownFileFor(targetSide));
        this.#branchIndicator.setAbsentLabel(targetSide);
        this.#view.setDownloadButtonEnabled(false);
    }

    #clearDiagram() {
        this.#diffPainted = false;
        this.#bpmnJS.clear();
        this.#view.hideReviewNotice();
        this.#selectedElementId = null;
        this.#showPanelFindings(null);
        this.#diffHighlighter.setDiffElementIds([]);
        if (this.#changesTableView) {
            this.#changesTableView.clear();
        }
        this.#searchPanel.rebuildIndex();
        this.#view.setHighlightButtonEnabled(false);
        this.#view.setEditButtonEnabled(false);
    }

    #toggleHighlight() {
        this.#diffHighlighter.setEnabled(!this.#diffHighlighter.enabled);
        return this.#diffHighlighter.enabled;
    }

    async #showBranch() {
        console.debug('showing branch bpmn xml file...');
        const branchXml = requireDefined(this.#versions.branchXml, 'branchBpmnXml');
        // Publish the diff to the properties-panel highlighter BEFORE importing.
        // #showXml re-selects the element, firing selection.changed → panel
        // highlight; it must read the current direction's diff data, not the
        // previously shown one (BUG-0011 — switching branches dropped list-entry
        // colors because the highlight ran against the stale, opposite direction).
        const diff = this.#versions.mrXml
            ? this.#prepareDiffData(branchXml, this.#versions.mrXml, this.#diffs?.base)
            : null;

        const imported = await this.#showXml(branchXml);
        this.#view.setShownFile(this.#shownFileFor(true));
        this.#branchIndicator.setShownLabel(this.#params.targetLabel);

        if (!imported) {
            return;
        }
        if (diff) {
            this.#paintDiffs(diff, DiffType.REMOVE);
        } else {
            console.debug(this.#params.sourceRef || this.#params.localFileContent
                ? 'file not present in the source version'
                : 'branch view: nothing to compare with');
        }
    }

    async #showMr() {
        console.debug('showing mr bpmn xml file...');
        const mrXml = requireDefined(this.#versions.mrXml, 'mrBpmnXml');
        // See #showBranch: set the diff data before the import-time re-selection
        // so the panel highlight uses the current direction (BUG-0011).
        const diff = this.#versions.branchXml
            ? this.#prepareDiffData(mrXml, this.#versions.branchXml, this.#diffs?.head)
            : null;

        const imported = await this.#showXml(mrXml);
        this.#view.setShownFile(this.#shownFileFor(false));
        this.#branchIndicator.setShownLabel(this.#params.sourceLabel);

        if (!imported) {
            return;
        }
        if (diff) {
            this.#paintDiffs(diff, DiffType.ADD);
        } else {
            console.debug(this.#params.sourceRef || this.#params.localFileContent
                ? 'file not present in the target version'
                : 'branch view: nothing to compare with');
        }
    }

    async #showXml(bpmnXml) {
        // This side has a diagram/file — re-enable Download, and re-enable the
        // Highlight button only when there is a source version to diff against
        // (BUG-0025: in branch-only mode there is no diff, so ☼ stays disabled —
        // matching how the view constructs it, which #showXml used to override).
        this.#view.setHighlightButtonEnabled(this.#params.isSourceVersionDefined());
        this.#view.setDownloadButtonEnabled(true);
        this.#view.setEditButtonEnabled(true);

        this.#diffPainted = false;
        const currentSelectedElemId = this.#getCurrentSelectedElementId();
        const canvas = this.#bpmnJS.get('canvas');
        const rootId = canvas.getRootElement()?.id;
        const viewbox = canvas.viewbox();

        this.#view.hideEmptyState();
        if (!await this.#importXml(bpmnXml)) {
            // A failed parse keeps the previously shown diagram: drop it and its changes.
            this.#clearDiagram();
            this.#view.showEmptyState('This file is not a valid diagram and cannot be shown.');
            return false;
        }

        this.#restoreDrilledRoot(canvas, rootId, viewbox);

        // The elementRegistry is recreated on every import, so re-index the
        // freshly shown version for the search panel.
        this.#searchPanel.rebuildIndex();

        if (currentSelectedElemId) {
            this.#selectedElementId = currentSelectedElemId;
        }
        this.#selectElementById();
        this.#highlightRootPanel();

        // Overlays are dropped on import, so re-add the persistent "changed
        // handler" badges for the freshly imported diagram version.
        this.#handlerNavigator.refreshChangedBadges();
        return true;
    }

    // A drill-down into a collapsed subprocess is a root of its own, and the import
    // resets the canvas to the process root. Keep the user in that subprocess (same
    // viewbox) when this version has it too; otherwise stay on the process root.
    #restoreDrilledRoot(canvas, rootId, viewbox) {
        const root = rootId && this.#elementRegistry.get(rootId);
        if (!root || root === canvas.getRootElement()) {
            return;
        }
        // The drill-down remembers the viewbox of the root being left and restores it
        // on the way back up: let that be the fitted process, not the subprocess view.
        canvas.zoom('fit-viewport');
        canvas.setRootElement(root);
        canvas.viewbox(viewbox);
    }

    async #importXml(bpmnXml) {
        try {
            const result = await this.#bpmnJS.importXML(bpmnXml);
            // const { warnings } = result;
            // console.debug('bpmn schema loaded succesfully', warnings);
        } catch (err) {
            console.error('bpmn schema loading error', ConsoleLog.describeImportError(err));
            return false;
        }

        this.#viewport.fit();
        return true;
    }

    #getCurrentSelectedElementId() {
        const selectedItems = this.#selection.get();
        if (selectedItems.length !== 1) {
            return null;
        }
        return selectedItems[0].id;
    }

    // With nothing selected the panel shows the root, which for a pool-less process is
    // the process itself: BpmnXmlComparator keys its own changes by the root's id.
    #highlightRootPanel() {
        if (this.#selection.get().length === 0) {
            const rootId = this.#bpmnJS.get('canvas').getRootElement().id;
            this.#propertiesPanelHighlighter.highlightDiffPropGroups(rootId);
            this.#showPanelFindings(rootId);
        }
    }

    // The reasons above the properties panel; edit mode shows none (FEAT-0040).
    #showPanelFindings(id) {
        if (this.#isEditMode()) {
            return;
        }
        this.#view.showPanelFindings(id && this.#review ? this.#review.findingsFor(id) : [],
            (finding) => this.#wrongFlagLinkFor(finding));
    }

    // Edit mode offers no Wrong flag? (FEAT-0040).
    #wrongFlagLinkFor(finding) {
        if (this.#isEditMode()) {
            return null;
        }
        return WrongFlagLink.createElement(finding,
            { extensionVersion: this.#params.extensionVersion, dialects: this.#reviewDialects });
    }

    #selectElementById() {
        if (!this.#selectedElementId) {
            return;
        }
        const elem = this.#elementRegistry.get(this.#selectedElementId);
        if (elem) {
            this.#selection.select(elem);
        }
    }

    // Computes the diff and publishes the properties-panel diff data. Split from
    // the canvas/table painting (#paintDiffs) so it can run before the import: the
    // import re-selects the element and the resulting panel highlight must see the
    // current direction's data (BUG-0011).
    #prepareDiffData(myXml, otherXml, cachedDiff) {
        const diff = cachedDiff ?? this.#xmlComparator.compare(myXml, otherXml);
        // console.debug('diff result', diff);

        // A failed review has no levels: every group paints as Changed, as before.
        const groupLevels = this.#review.statuses().get(BpmnXmlAnalyzer.ID) === 'done' ? this.#review.groupLevels() : null;
        this.#propertiesPanelHighlighter.setDiffData(
            diff.nodeIdToDiffsMap, diff.nodeIdToConditions, diff.nodeIdToMappingChanges,
            diff.typeChangedIds, groupLevels);
        this.#propertiesGroupExpander.setDiffData(diff.nodeIdToDiffsMap);
        return diff;
    }

    // Compares both directions once and reviews the changes (FEAT-0040). A failure
    // leaves every change at Normal and a visible 'failed' status; the diff still renders.
    // Switched off (FEAT-0047), no analyzer runs: a review without results has every change
    // at Normal and nothing to say.
    #reviewChanges() {
        this.#review = new ReviewFindings(this.#params.reviewProfile);
        const { mrXml, branchXml } = this.#versions;
        if (!mrXml || !branchXml || !isReviewOn(this.#params.reviewProfile)) {
            return;
        }
        this.#reviewDialects = [detectCamundaDialect(branchXml).id, detectCamundaDialect(mrXml).id];
        try {
            this.#diffs = {
                head: this.#xmlComparator.compare(mrXml, branchXml),
                base: this.#xmlComparator.compare(branchXml, mrXml)
            };
            const { claims, layoutChanged, order, aliases, owners, baseIds } = new BpmnXmlAnalyzer(this.#xmlComparator).run({
                baseXml: branchXml, headXml: mrXml, headDiff: this.#diffs.head, baseDiff: this.#diffs.base
            });
            this.#review.add(BpmnXmlAnalyzer.ID, claims, { layoutChanged, order, aliases, owners, baseIds });
            this.#review.setStatus(BpmnXmlAnalyzer.ID, 'done');
        } catch (error) {
            console.warn('cannot review the changes', error);
            this.#review.setStatus(BpmnXmlAnalyzer.ID, 'failed');
        }
    }

    // Paints the diff onto the (already imported) canvas and fills the changes table.
    #paintDiffs(diff, diffTypeForMissing) {
        if (this.#editSession) {
            // FEAT-0031: in edit mode the MR diff becomes colour layer 3, painted as
            // markers. Nothing below may run here: DiffHighlighter.paint is
            // modeling.setColor (it would poison the undo stack and the dirty flag)
            // and there is no changes table to fill.
            this.#editSession.setMrDiff(diff, diffTypeForMissing, this.#review);
            return;
        }
        const hideMinor = this.#view.hideMinor;
        this.#diffHighlighter.paintDiff(diff, diffTypeForMissing, this.#review, { hideMinor });

        // FEAT-0031: edit mode renders no changes table (see BpmnDifferView#build),
        // but the canvas colouring above must still run — it is colour layer 3.
        if (this.#changesTableView) {
            this.#changesTableView.fill(diff, diffTypeForMissing, this.#review,
                { hideMinor, wrongFlagLink: (finding) => this.#wrongFlagLinkFor(finding) });
        }

        this.#diffHighlighter.applyIfEnabled();

        // Every import drops the overlays, and every import is followed by this paint.
        this.#findingBadges.refresh(this.#review.findingsOnSide(this.#shownSide()));
        this.#reviewNavigator.setFlagged(this.#review.flagged());
        this.#view.showReviewNotice(ReviewNotice.linesFor(this.#review.summary(), this.#review.statuses(), 'process'));
        this.#showPanelFindings(this.#selection.get().length === 0
            ? this.#bpmnJS.get('canvas').getRootElement().id : this.#selectedElementId);
        this.#diffPainted = true;
    }

    // A background analyzer's result: repaints the shown side's cached diff without an
    // import, so the zoom and the selection stay. Edit mode shows no findings.
    async #repaintReview() {
        if (!this.#diffPainted || !this.#diffs || this.#isEditMode()) {
            return;
        }
        try {
            const base = this.#shownSide() === 'base';
            const diff = this.#prepareDiffData(null, null, base ? this.#diffs.base : this.#diffs.head);
            this.#paintDiffs(diff, base ? DiffType.REMOVE : DiffType.ADD);
        } catch (error) {
            console.error('cannot repaint the review', error);
        }
    }

    #shownSide() {
        return this.#branchIndicator.isTargetBranchShown() ? 'base' : 'head';
    }

    // Brings a flagged finding on screen: its side first, then its plane and selection.
    async #revealFinding(finding) {
        if (finding.side !== 'both' && finding.side !== this.#shownSide()) {
            await (finding.side === 'base' ? this.#showBranch() : this.#showMr());
        }
        this.#changesTableView.revealElement(this.#review.idOnSide(finding.elementId, this.#shownSide()));
    }

    async #onSelectedElementChanged(elemId) {
        this.#selectedElementId = elemId.replace(/_label$/, "");
        if (!this.#selectedElementId) {
            return;
        }
        this.#propertiesPanelHighlighter.highlightDiffPropGroups(this.#selectedElementId);
        this.#showPanelFindings(this.#selectedElementId);
        if (!this.#isEditMode()) {
            // The formatted block replaces the native condition field, which in edit
            // mode is the only place the condition can be changed. The Condition group
            // header still turns blue when the user edits it.
            this.#propertiesPanelHighlighter.showConditionExpression(this.#selectedElementId);
        }
        this.#propertiesGroupExpander.expandRelevantGroups(this.#selectedElementId);
        this.#callActivityNavigator.showDiveInOverlay();
        this.#decisionNavigator.showDiveInOverlay();
        this.#handlerNavigator.showOverlayForSelectedElement();
        this.#correlationNavigator.showOverlayForSelectedElement();
    }

    // Loads the handlers (topic -> file) changed in this MR.
    // Only meaningful in MR mode; branch-view leaves the map empty (the delegate
    // badge then only serves as a link to the handler code).
    async #loadChangedHandlers() {
        if (!this.#params.sourceRef || !this.#params.changeRequestId) {
            return;
        }
        const scan = this.#handlerLocator.findChangedHandlers(
            this.#params.changeRequestId,
            this.#params.sourceRef,
            this.#params.targetRef
        );
        // One scan, two consumers: the handler badges below and the review findings.
        if (isReviewOn(this.#params.reviewProfile)) {
            this.#review.track(HandlerAnalyzer.ID, scan.then(changedHandlers => HandlerAnalyzer.run({
                moddle: this.#bpmnJS.get('moddle'), baseXml: this.#versions.branchXml, headXml: this.#versions.mrXml,
                changedHandlers, dialect: this.#dialect
            })));
        }
        try {
            const changedHandlers = await scan;
            this.#handlerNavigator.setChangedHandlers(changedHandlers);
            // This scan runs in the background, so the diagram may already be
            // rendered with no badges; refresh them now that the handlers are
            // known. (A still-pending import will re-add them itself via #showXml.)
            this.#handlerNavigator.refreshChangedBadges();
        } catch (error) {
            console.warn('cannot determine changed handlers', error);
        }
    }

    // Header file descriptor for a side (FEAT-0026): its path + display name plus
    // the GitLab blob URL built from that side's ref, so the clickable path opens
    // the file in the exact shown version. A side with no repo ref (local file
    // used as the source), or where the file is absent (new/deleted in the MR),
    // yields url:null → an inactive, non-link path (the blob URL would 404 there).
    #feedbackColoringState() {
        if (!this.#editSession) {
            return null;
        }
        if (this.#editSession.coloringPaused) {
            return FeedbackReport.COLORING_PAUSED;
        }
        return this.#editSession.coloringEnabled
            ? FeedbackReport.COLORING_ON
            : FeedbackReport.COLORING_OFF;
    }

    // FEAT-0024: open a GitHub issue prefilled with this diff's context and the
    // tail of this tab's console. Nothing is sent — the user sees the whole body
    // in GitHub's own form and edits or abandons it there.
    #openFeedbackIssue() {
        const url = FeedbackReport.buildUrl(FEEDBACK_URL, {
            extensionVersion: this.#params.extensionVersion,
            platformKind: this.#params.platform.kind,
            hostUrl: this.#params.platform.hostUrl,
            changeRequestId: this.#params.changeRequestId,
            editSide: this.#isEditMode() ? this.#params.editSide : null,
            editDirty: Boolean(this.#editSession && this.#editSession.isDirty()),
            editColoring: this.#feedbackColoringState(),
            fileName: this.#params.fileName,
            fileType: 'BPMN',
            sourceKind: FeedbackReport.sourceKindFor(this.#params),
            sourceLabel: this.#params.sourceLabel,
            sourceUrl: this.#shownFileFor(false).url,
            targetLabel: this.#params.targetLabel,
            targetUrl: this.#shownFileFor(true).url
        }, ConsoleLog.tail());
        window.open(url, '_blank', 'noopener');
    }

    #shownFileFor(targetSide) {
        const ref = targetSide ? this.#params.targetRef : this.#params.sourceRef;
        const path = targetSide ? this.#params.targetFilePath : this.#params.filePath;
        const fileName = targetSide ? this.#params.targetFileName : this.#params.fileName;
        const exists = targetSide ? this.#versions.branchXml : this.#versions.mrXml;
        return { path, fileName, url: ref && exists ? this.#platformClient.blobFileUrl(ref, path) : null };
    }

    // Commit/ref of the diagram version currently shown (for opening handler code
    // and for resolving a Call Activity's called process file).
    #getShownRef() {
        if (this.#branchIndicator.isTargetBranchShown()) {
            return this.#params.targetRef;
        }
        // A local file has no ref in the repository (BUG-0033), so lookups against
        // it fall back to the version it is being compared with. Returning null
        // here builds `ref=null` URLs that 404, and only some of the consumers
        // guard against it — this is the one place they all pass through.
        return this.#params.sourceRef || this.#params.targetRef;
    }

    // FEAT-0031: edit mode lifts the BUG-0011/0014/0015 mutes for THIS tab only.
    #isEditMode() {
        return this.#params.mode === DifferParams.MODE_EDIT;
    }

    // FEAT-0031: open THIS diagram, in the version currently on screen, in an edit
    // tab. A second press focuses the editor that is already open (BUG-0017
    // machinery) rather than starting a second session over the same baseline.
    async #openEditor() {
        const editSide = this.#branchIndicator.isTargetBranchShown()
            ? DifferParams.EDIT_SIDE_TARGET
            : DifferParams.EDIT_SIDE_SOURCE;
        if (await this.#tabNavigator.focusExistingDifferTab(this.#params.editIdentityKey(editSide))) {
            return;
        }
        await this.#tabNavigator.openNestedDiffer(
            this.#params.toEditDifferParams(editSide), this.#params.fileName);
    }

    // Opens another diagram's differ in a new tab, carrying the platform/refs
    // plus the FEAT-0023 navigation hints in `extra` (direction-specific). The
    // differ kind (BPMN vs DMN) is chosen by extension, so diving into a called
    // DMN decision opens the DMN differ (FEAT-0005).
    // If that diagram is already open in any tab, reuse it (BUG-0017): bring it to
    // the front instead of opening a duplicate — regardless of how the user got
    // there (diving in, stepping up to a caller, or a sibling tab). Only when no
    // such tab exists do we open a fresh one.
    async #openDifferForFile(filePath, fileName, extra) {
        // The key must be computed from the params the nested tab will actually
        // publish, not from this tab's own params: in edit mode this.#params
        // carries mode/editSide, but toNestedDifferParams() deliberately drops
        // them (the nested tab is a view tab) — computing from this.#params would
        // defeat the dedup for every dive-in/out and caller step taken from an
        // editor.
        const params = this.#params.toNestedDifferParams(filePath, fileName, extra);
        if (await this.#tabNavigator.focusExistingDifferTab(
                DifferParams.identityKeyFor(params, filePath))) {
            return;
        }
        await this.#tabNavigator.openNestedDiffer(params, fileName);
    }

    // Dive IN (down): open the called process file, recording THIS diagram as the
    // one we dived in from — so the called diagram can dive back out to it.
    #diveIntoCalledDiffer(filePath, fileName) {
        return this.#openDifferForFile(filePath, fileName, {
            divedInFrom: { filePath: this.#params.filePath, fileName: this.#params.fileName }
        });
    }

    // Dive OUT (up): open a calling diagram, asking it to auto-select the Call
    // Activity from which it calls this diagram — so the call site is highlighted.
    #diveOutToCallerDiffer(filePath, fileName) {
        return this.#openDifferForFile(filePath, fileName, {
            selectCalledProcessIds: this.#getCurrentProcessIds()
        });
    }

    // Dive out to the diagram we dived in FROM (FEAT-0023): its tab is still open
    // and untouched, so its state (viewport/selection — including the Call Activity
    // we dived from) is preserved for free; we just bring it to the front and close
    // this tab. If that tab was already closed, reopen it as a caller (up) instead.
    #diveOutToOpener() {
        if (this.#tabNavigator.focusOpenerAndClose()) {
            return;
        }
        if (this.#params.divedInFrom) {
            this.#diveOutToCallerDiffer(
                this.#params.divedInFrom.filePath, this.#params.divedInFrom.fileName);
        }
    }

    // Selects the call site for one of the given ids, when the page was opened by
    // diving out to a caller. The id namespace tells the direction apart without
    // colliding: a Call Activity's calledElement (a process id, FEAT-0023) or a
    // Business Rule Task's decisionRef (a decision id, FEAT-0005). Selecting drives
    // the properties panel and the dive-in overlay, so the call site is highlighted.
    #applyInitialCallActivitySelection() {
        const ids = this.#params.selectCalledProcessIds;
        if (!ids || ids.length === 0) {
            return;
        }
        const wanted = new Set(ids);
        const match = this.#elementRegistry.getAll().find((element) => {
            const businessObject = element.businessObject;
            if (!businessObject) {
                return false;
            }
            if (element.type === 'bpmn:CallActivity') {
                return wanted.has(this.#dialect.calledProcessId(businessObject));
            }
            if (element.type === 'bpmn:BusinessRuleTask') {
                return wanted.has(this.#dialect.calledDecisionId(businessObject));
            }
            return false;
        });
        if (!match) {
            return;
        }
        try {
            this.#bpmnJS.get('canvas').scrollToElement(match);
        } catch (error) {
            // Older canvas without scrollToElement, or element without bounds.
        }
        this.#selectIntoPropertiesPanel(match);
    }

    // Selects an element AND makes sure the properties panel reflects it.
    //
    // The bpmn-js properties panel subscribes to selection.changed only in a
    // post-mount effect, and after an import it shows the root regardless of the
    // canvas selection (it re-renders the root via root.added, fires no update of
    // its own). So a single early select() lands before the panel is listening
    // and is lost — the canvas shows the element selected while the panel still
    // shows the whole diagram, until the user clicks the element again.
    //
    // We can't observe when that effect subscribes, so we re-assert the selection
    // until the panel confirms (via propertiesPanel.updated) that it shows the
    // element — capped so we never loop forever, and abandoned if the user
    // selects something else meanwhile. Selecting an already-selected element
    // fires no event, so we clear first to force a fresh selection.changed.
    #selectIntoPropertiesPanel(match) {
        const eventBus = this.#bpmnJS.get('eventBus');
        let settled = false;
        let attempts = 0;

        const onPanelUpdated = (event) => {
            if (event && event.element && event.element.id === match.id) {
                settled = true;
                eventBus.off('propertiesPanel.updated', onPanelUpdated);
            }
        };
        eventBus.on('propertiesPanel.updated', onPanelUpdated);

        const assertSelection = () => {
            if (settled) {
                return;
            }
            // The user moved on, or we have tried long enough — give up quietly.
            if (attempts > 0 && this.#getCurrentSelectedElementId() !== match.id) {
                eventBus.off('propertiesPanel.updated', onPanelUpdated);
                return;
            }
            if (attempts >= BpmnDiffer.PANEL_SELECT_MAX_ATTEMPTS) {
                eventBus.off('propertiesPanel.updated', onPanelUpdated);
                return;
            }
            attempts++;
            try {
                if (this.#getCurrentSelectedElementId() === match.id) {
                    this.#selection.select(null);
                }
                this.#selection.select(match);
            } catch (error) {
                console.warn('cannot select the call activity', error);
            }
            setTimeout(assertSelection, BpmnDiffer.PANEL_SELECT_RETRY_MS);
        };
        assertSelection();
    }

    // Process ids defined by the diagram currently rendered — the ids a Call
    // Activity in another file would reference (calledElement), so the reverse
    // search can find this diagram's callers (FEAT-0023). Read lazily (after
    // import), since the modeler is created during show().
    #getCurrentProcessIds() {
        try {
            const definitions = this.#bpmnJS.getDefinitions();
            if (!definitions || !definitions.rootElements) {
                return [];
            }
            return definitions.rootElements
                .filter((element) => element.$type === 'bpmn:Process' && element.id)
                .map((element) => element.id);
        } catch (error) {
            console.warn('cannot read process ids from the current diagram', error);
            return [];
        }
    }

    #hideModelerPalette() {
        if (!this.#isEditMode()) {
            try {
                document.getElementsByClassName('djs-palette')[0].style.display = 'none';
            } catch (error) {
                console.warn('modeler pallete not found', error);
            }
        }
        // BUG-0011: the context-pad (edit-only actions, vetoed via EDIT_EVENTS) is
        // created lazily on first selection, so it is hidden via CSS (.djs-context-pad)
        // rather than here — see styles.css. FEAT-0031 re-shows it via the
        // .differ-edit-mode body class.
    }

    // Polls until the bpmn-js properties panel has mounted its scroll container, so
    // callers that select an element right after (the FEAT-0023 dive-out selection)
    // render into a live panel instead of a not-yet-mounted one. The container is
    // in the DOM even when the panel loads hidden, so this resolves regardless of
    // the panel's visibility.
    async #awaitPropertiesPanelMounted() {
        const panelContainer = await doWithAttempts(function () {
            return document.querySelector('.bio-properties-panel-scroll-container');
        });
        if (!panelContainer) {
            console.warn('cannot find properties panel container');
        }
    }
}

function main() {
    ConsoleLog.install();

    window.addEventListener('message', async function (msg) {
        // console.debug('message received', msg);
        if (msg.origin !== window.origin || msg.data.id !== BpmnDiffer.MSG_ID) {
            console.debug(`skip message: msg.origin = ${msg.origin}; msg.data.id = ${msg.data.id}`);
            return;
        }
        console.debug('showing bpmn differ...');
        const rawParams = msg.data.params;
        const platformClient = createPlatformClient(rawParams.platform,
            { changeId: rawParams.changeRequestId, headRef: rawParams.sourceRef });
        await new BpmnDiffer(rawParams, platformClient).show();
    });
}

main();
