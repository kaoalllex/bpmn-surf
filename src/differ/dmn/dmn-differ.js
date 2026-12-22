// Orchestrates the DMN differ page: wires the view, the dmn-js viewer,
// the diagram versions and the decision table diff highlighting together
class DmnDiffer {
    static MSG_ID = 'msg_dmn_71e23e639965407fb9c87f100a56c898';

    static OLD_VERSION_XMLNS = "http://www.omg.org/spec/DMN/20151101/dmn.xsd";
    static NEW_VERSION_XMLNS = "https://www.omg.org/spec/DMN/20191111/MODEL/";

    #rawParams;
    #params = null;
    #colors = null;
    #platformClient = null;
    #versions = null;
    // Camunda 8 decides how callers name this decision (FEAT-0038).
    #dialect = CAMUNDA_DIALECT.C7;
    #branchIndicator = null;
    #viewport = null;
    #view = null;

    #dmnJS = null;
    #xmlComparator = null;
    #diffPainter = null;
    #reviewNavigator = null;
    // FEAT-0040: the review of the decision on screen — both comparison directions
    // and the findings, computed once per decision id (Switch branch reuses them).
    #reviewed = null;
    // The compared documents' dialect ids [base, head], for Wrong flag?.
    #reviewDialects = [];
    #showHidden = false;
    #decisionCallerLocator = null;
    #backNavigator = null;
    #tabNavigator = null;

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
        // console.debug('dmn div created');

        this.#dmnJS = new DmnJS({
            container: '#' + DmnDifferView.CANVAS_ID
        });
        // console.debug('dmn js created');

        try {
            await this.#loadVersions();
            this.#dialect = detectCamundaDialect(this.#versions.branchXml, this.#versions.mrXml);
        } catch (error) {
            // loadFileContent has already retried once; a second failure would
            // otherwise leave the loading spinner up for good.
            console.error('cannot load the file', error);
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

        if (this.#versions.mrXml) {
            await this.#showMr();
        } else {
            await this.#showBranch();
        }

        // console.debug('making canvas visible...');
        this.#view.showCanvas();

        console.debug('ready!');
    }

    #init() {
        this.#params = new DifferParams(this.#rawParams);
        this.#colors = DIFF_COLOR_SCHEMES[this.#params.colorScheme];
        applyDiffColorScheme(document.documentElement.style, this.#colors);
        // The back navigation (FEAT-0005) calls the platform API to find callers.
        this.#params.requirePlatformInfo();

        this.#versions = new DiagramVersions(this.#params, this.#platformClient);
        this.#branchIndicator = new BranchIndicator(
            this.#params.targetLabel, this.#params.sourceLabel, !!this.#params.localFileContent);
        this.#viewport = new DmnTableViewport();
        this.#xmlComparator = new DmnXmlComparator();
        this.#diffPainter = new DmnDiffPainter(this.#colors);
        // FEAT-0005: reverse search for the BPMN files whose Business Rule Task
        // calls this decision (decisionRef="<id>"), for the back navigation.
        this.#decisionCallerLocator = new DecisionCallerLocator(this.#platformClient, () => this.#dialect);
        // Shared opener-tab navigation (open a nested differ, step back up).
        this.#tabNavigator = new DifferTabNavigator();
        // Register this tab in the cross-tab registry so any other tab navigating
        // to the same DMN decision reuses it instead of opening a duplicate
        // (BUG-0017; e.g. a BPMN Business Rule Task → DMN, FEAT-0005).
        this.#tabNavigator.registerTab(this.#params.identityKey());
        this.#view = new DmnDifferView(this.#params, this.#branchIndicator, this.#viewport, {
            onDownload: () => this.#downloadShownBranchFile(),
            onSwitchBranch: () => this.#switchBranch(),
            onFeedback: () => this.#openFeedbackIssue(),
            onShowAll: () => {
                this.#showHidden = true;
                this.#reviewed.review.setShowHidden(true);
                return this.#branchIndicator.isTargetBranchShown() ? this.#showBranch() : this.#showMr();
            }
        });
        // Back navigation (FEAT-0005, the DMN direction of FEAT-0023): dive out to
        // the diagram we came from, plus a picker of any BPMN diagram that calls
        // this decision (reverse blob-search, lazy). Stepping up to a caller asks
        // it to auto-select the Business Rule Task that calls one of our decisions.
        this.#backNavigator = new BackNavigator({
            callerLocator: this.#decisionCallerLocator,
            divedInFrom: this.#params.divedInFrom,
            getProcessIdsFunc: () => this.#getCurrentDecisionIds(),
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

    async #loadVersions() {
        console.debug('loading branch dmn xml...');
        await this.#versions.loadBranchXml();

        if (this.#params.sourceRef) {
            console.debug('loading mr dmn xml...');
            await this.#versions.loadMrXml();
        } else if (this.#params.localFileContent) {
            console.debug('using local file context as mr');
            this.#versions.useLocalFileContentAsMr();
        } else {
            console.debug('mr commit id is undefined');
        }

        if (!this.#versions.branchXml && !this.#versions.mrXml) {
            console.error(
                'dmn file is unavailable in both versions;',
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

    // Switches to a side where the file does not exist: marks the absence in the
    // branch label and covers the canvas with a blank placeholder (dmn-js has no
    // clear()), keeping the toolbar usable to switch back (UX-0003).
    #showAbsentSide(targetSide) {
        this.#view.setShownFile(this.#shownFileFor(targetSide));
        this.#branchIndicator.setAbsentLabel(targetSide);
        this.#view.showEmptyState('');
        this.#view.hideReviewNotice();
        this.#view.setDownloadButtonEnabled(false);
    }

    async #showMr() {
        console.debug('showing mr dmn xml file...');
        const mrXml = requireDefined(this.#versions.mrXml, 'mrDmnXml');
        const imported = await this.#showXml(mrXml);
        this.#view.setShownFile(this.#shownFileFor(false));
        this.#branchIndicator.setShownLabel(this.#params.sourceLabel);

        if (!imported) {
            return;
        }
        if (this.#versions.branchXml && this.#hasDecisionTable()) {
            this.#highlightDiffs(mrXml, this.#versions.branchXml, DiffType.ADD);
        } else {
            console.debug(this.#params.sourceRef || this.#params.localFileContent
                ? 'file not present in the target version'
                : 'branch view: nothing to compare with');
        }
    }

    async #showBranch() {
        console.debug('showing branch dmn xml file...');
        const branchXml = requireDefined(this.#versions.branchXml, 'branchDmnXml');
        const imported = await this.#showXml(branchXml);
        this.#view.setShownFile(this.#shownFileFor(true));
        this.#branchIndicator.setShownLabel(this.#params.targetLabel);

        if (!imported) {
            return;
        }
        if (this.#versions.mrXml && this.#hasDecisionTable()) {
            this.#highlightDiffs(branchXml, this.#versions.mrXml, DiffType.REMOVE);
        } else {
            console.debug(this.#params.sourceRef || this.#params.localFileContent
                ? 'file not present in the source version'
                : 'branch view: nothing to compare with');
        }
    }

    async #showXml(dmnXml) {
        // This side has a diagram/file — hide the absent-side placeholder and
        // re-enable Download (disabled while an absent side is shown).
        this.#view.hideEmptyState();
        this.#view.hideReviewNotice();
        this.#view.setDownloadButtonEnabled(true);

        const scrollTop = this.#viewport.scrollTop;
        // console.debug('scroll top: ' + scrollTop);

        this.#viewport.reset();
        try {
            // replace xmlns because the viewer dont want to show the old versions of dmn
            const fixedXml = dmnXml.replace(DmnDiffer.OLD_VERSION_XMLNS, DmnDiffer.NEW_VERSION_XMLNS);
            const result = await this.#dmnJS.importXML(fixedXml);
            // const { warnings } = result;
            // console.debug('dmn schema loaded succesfully', warnings);
        } catch (err) {
            console.error('dmn loading error', ConsoleLog.describeImportError(err));
            // A failed parse keeps the previous side's views: nothing here may be compared.
            this.#view.showEmptyState('This file is not a valid diagram and cannot be shown.');
            return false;
        }
        if (!this.#hasDecisionTable()) {
            // A DRD-only file (decisions without a table): the table viewport and
            // the comparator both need a table, so say so instead of hanging.
            console.debug('dmn file has no decision table');
            this.#view.showEmptyState('This file has no decision table to compare');
            return false;
        }
        // Without a DRD the viewer opens the first decision, which may be a literal expression
        if (!['drd', 'decisionTable'].includes(this.#dmnJS.getActiveView()?.type)) {
            await this.#dmnJS.open(this.#dmnJS.getViews().find(view => view.type === 'decisionTable'));
        }
        this.#switchToViewTableMode();
        this.#viewport.fit();
        this.#viewport.scrollTop = scrollTop;
        return true;
    }

    #hasDecisionTable() {
        return this.#dmnJS.getViews().some(view => view.type === 'decisionTable');
    }

    #highlightDiffs(myXml, otherXml, diffTypeForMissing) {
        // console.debug('highlight diffs...');
        const view = this.#dmnJS.getActiveView();
        const { diffs, review } = this.#reviewDecision(view?.type === 'decisionTable' ? view.element.id : undefined,
            diffTypeForMissing === DiffType.ADD ? 'head' : 'base');
        const diff = diffTypeForMissing === DiffType.ADD ? diffs.head : diffs.base;
        if (diff.changedOtherDecisionIds.length > 0) {
            console.info(`other decisions differ (not shown): ${diff.changedOtherDecisionIds.join(', ')}`);
        }
        this.#diffPainter.paint(diff, diffTypeForMissing, (id, key) => review.levelOf(id, key));
        this.#diffPainter.markFlags(review.findingsOnSide(this.#shownSide()));
        this.#reviewNavigator.setFlagged(review.flagged());
        this.#view.showReviewNotice(ReviewNotice.linesFor(review.summary(), review.statuses(), 'decision'));
    }

    // Compares both directions and reviews the changes; a failed review leaves every
    // change at Normal and a visible 'failed' status, and the diff still renders.
    // decisionId is shown on shownSide; the reverse pass compares its counterpart, never
    // another decision that happens to come first on the other side.
    #reviewDecision(decisionId, shownSide) {
        if (this.#reviewed && this.#reviewed.decisionId === decisionId) {
            return this.#reviewed;
        }
        const { mrXml, branchXml } = this.#versions;
        const [shownXml, otherXml] = shownSide === 'head' ? [mrXml, branchXml] : [branchXml, mrXml];
        const shown = this.#xmlComparator.compare(shownXml, otherXml, decisionId);
        const reverse = shown.counterpartId
            ? this.#xmlComparator.compare(otherXml, shownXml, shown.counterpartId)
            : DmnXmlComparator.emptyDiff();
        const diffs = shownSide === 'head' ? { head: shown, base: reverse } : { head: reverse, base: shown };
        this.#reviewDialects = [detectCamundaDialect(branchXml).id, detectCamundaDialect(mrXml).id];
        const review = new ReviewFindings(this.#params.reviewProfile);
        // "Show all" holds for every decision of the file, not only the one it was clicked on.
        review.setShowHidden(this.#showHidden);
        this.#reviewed = { decisionId, diffs, review };
        // Switched off (FEAT-0047): a review without results has every change at Normal and nothing to say.
        if (!isReviewOn(this.#params.reviewProfile)) {
            return this.#reviewed;
        }
        try {
            const { claims, layoutChanged, order, aliases } = new DmnXmlAnalyzer(this.#xmlComparator).run({
                baseXml: branchXml, headXml: mrXml, decisionId, headDiff: diffs.head, baseDiff: diffs.base
            });
            review.add(DmnXmlAnalyzer.ID, claims, { layoutChanged, order, aliases });
            review.setStatus(DmnXmlAnalyzer.ID, 'done');
        } catch (error) {
            console.warn('cannot review the changes', error);
            review.setStatus(DmnXmlAnalyzer.ID, 'failed');
        }
        return this.#reviewed;
    }

    #wrongFlagLinkFor(finding) {
        return WrongFlagLink.createElement(finding,
            { extensionVersion: this.#params.extensionVersion, dialects: this.#reviewDialects });
    }

    #shownSide() {
        return this.#branchIndicator.isTargetBranchShown() ? 'base' : 'head';
    }

    // Brings a flagged finding on screen: the side that has it, then its cell.
    async #revealFinding(finding) {
        if (finding.side !== 'both' && finding.side !== this.#shownSide()) {
            await (finding.side === 'base' ? this.#showBranch() : this.#showMr());
        }
        this.#diffPainter.reveal(this.#reviewed?.review.idOnSide(finding.elementId, this.#shownSide()) ?? finding.elementId);
    }

    // Header file descriptor for a side (FEAT-0026): its path + display name plus
    // the GitLab blob URL built from that side's ref, so the clickable path opens
    // the file in the exact shown version. A side with no repo ref (local file
    // used as the source), or where the file is absent (new/deleted in the MR),
    // yields url:null → an inactive, non-link path (the blob URL would 404 there).
    // FEAT-0024: open a GitHub issue prefilled with this diff's context and the
    // tail of this tab's console. Nothing is sent — the user sees the whole body
    // in GitHub's own form and edits or abandons it there.
    #openFeedbackIssue() {
        const url = FeedbackReport.buildUrl(FEEDBACK_URL, {
            extensionVersion: this.#params.extensionVersion,
            platformKind: this.#params.platform.kind,
            hostUrl: this.#params.platform.hostUrl,
            changeRequestId: this.#params.changeRequestId,
            fileName: this.#params.fileName,
            fileType: 'DMN',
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

    // Commit/ref of the decision version currently shown (for resolving the BPMN
    // files that call this decision, FEAT-0005).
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

    // The DMN XML of the version currently shown.
    #getShownXml() {
        return this.#branchIndicator.isTargetBranchShown()
            ? this.#versions.branchXml
            : this.#versions.mrXml;
    }

    // Decision ids defined by the DMN currently shown — the ids a Business Rule
    // Task in a BPMN file would reference (decisionRef), so the reverse search can
    // find this decision's callers (FEAT-0005). Read from the shown XML rather
    // than the viewer (which renders one decision at a time).
    #getCurrentDecisionIds() {
        const xml = this.#getShownXml();
        if (!xml) {
            return [];
        }
        try {
            const doc = parseXml(xml);
            return Array.from(doc.getElementsByTagName('decision'))
                .map((node) => node.getAttribute('id'))
                .filter(Boolean);
        } catch (error) {
            console.warn('cannot read decision ids from the current dmn', error);
            return [];
        }
    }

    // Opens another diagram's differ in a new tab, carrying the platform/refs plus
    // the navigation hints in `extra`. The differ kind is chosen by extension, so
    // stepping up to a BPMN caller opens the BPMN differ (FEAT-0005). If that
    // diagram is already open in any tab, reuse it instead of opening a duplicate
    // (BUG-0017).
    async #openDifferForFile(filePath, fileName, extra) {
        // Same shape as BpmnDiffer#openDifferForFile (FEAT-0031 whole-branch
        // review): the key must come from the params the nested tab will publish,
        // not from this tab's own. The DMN differ has no edit mode, so this.#params
        // never carries `mode` and the two forms are behaviourally identical here —
        // kept in sync anyway so the two orchestrators do not diverge for no reason.
        const params = this.#params.toNestedDifferParams(filePath, fileName, extra);
        if (await this.#tabNavigator.focusExistingDifferTab(
                DifferParams.identityKeyFor(params, filePath))) {
            return;
        }
        await this.#tabNavigator.openNestedDiffer(params, fileName);
    }

    // Dive OUT (up): open a calling BPMN diagram, asking it to auto-select the
    // Business Rule Task from which it calls this decision — so the call site is
    // highlighted (the BPMN side matches by decisionRef, FEAT-0005).
    #diveOutToCallerDiffer(filePath, fileName) {
        return this.#openDifferForFile(filePath, fileName, {
            selectCalledProcessIds: this.#getCurrentDecisionIds()
        });
    }

    // Dive out to the diagram we dived in FROM (FEAT-0023): its tab is still open
    // and untouched, so its state is preserved for free; we just bring it to the
    // front and close this tab. If that tab was already closed, reopen it as a
    // caller (up) instead.
    #diveOutToOpener() {
        if (this.#tabNavigator.focusOpenerAndClose()) {
            return;
        }
        if (this.#params.divedInFrom) {
            this.#diveOutToCallerDiffer(
                this.#params.divedInFrom.filePath, this.#params.divedInFrom.fileName);
        }
    }

    async #switchToViewTableMode() {
        const switchToTableButton = document.querySelector('.dmn-icon-decision-table');
        if (switchToTableButton) {
            switchToTableButton.click();
        }

        const viewDrdButton = await doWithAttempts(function () {
            return document.querySelector('.view-drd');
        }, 2, 50);
        if (viewDrdButton) {
            viewDrdButton.style.display = 'none';
        }
    }
}

function main() {
    ConsoleLog.install();

    window.addEventListener('message', async function (msg) {
        // console.debug('message received', msg);
        if (msg.origin !== window.origin || msg.data.id !== DmnDiffer.MSG_ID) {
            console.debug(`skip message: msg.origin = ${msg.origin}; msg.data.id = ${msg.data.id}`);
            return;
        }
        console.debug('showing dmn differ...');
        const rawParams = msg.data.params;
        const platformClient = createPlatformClient(rawParams.platform,
            { changeId: rawParams.changeRequestId, headRef: rawParams.sourceRef });
        await new DmnDiffer(rawParams, platformClient).show();
    });
}

main();
