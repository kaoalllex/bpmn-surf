'use strict';

// Loads extension scripts the same way the differ page does (plain <script>
// tags sharing one global scope): each file is executed in a single jsdom
// vm context, in the same order as utils.js#loadScripts.
// Production files are not modified in any way.
//
// jsdom was verified to match Chrome on the XML APIs the comparators rely on:
// DOMParser('text/xml'), getElementsByTagName with 'bpmn:' prefixes,
// document.getElementById on XML docs, querySelectorAll('[id]'), outerHTML.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');

// Differ-page leaf files in utils.js#loadScripts relative order,
// plus content-script files under test (models.js, file-type-detector.js)
// that are not part of loadScripts.
// Do NOT add bpmn-differ.js / dmn-differ.js here: they self-execute main() on load.
const SCOPE_FILES = [
    'src/core/handler-annotations.js',
    'src/core/diff-color-schemes.js',
    'src/core/review-rules.js',
    'src/core/github-changes-payload.js',
    'src/core/utils.js',
    'src/core/console-log.js',
    'src/differ/shared/diff-type.js',
    'src/differ/shared/camunda-dialect.js',
    'src/differ/shared/review-findings.js',
    'src/differ/shared/review-navigator.js',
    'src/differ/shared/review-notice.js',
    'src/differ/bpmn/condition-formatter.js',
    'src/differ/bpmn/bpmn-xml-comparator.js',
    'src/differ/bpmn/bpmn-xml-analyzer.js',
    'src/differ/bpmn/changes-table-view.js',
    'src/differ/bpmn/element-searcher.js',
    'src/differ/bpmn/properties-panel-highlighter.js',
    'src/differ/bpmn/properties-group-expander.js',
    'src/differ/bpmn/edit/edit-color-resolver.js',
    'src/differ/bpmn/edit/edit-xml-colorizer.js',
    'src/differ/bpmn/edit/edit-diff-painter.js',
    'src/differ/bpmn/edit/edit-session.js',
    'src/differ/platform/platform-client.js',
    'src/differ/platform/gitlab-platform-client.js',
    'src/differ/platform/github-platform-client.js',
    'src/differ/platform/platform-client-factory.js',
    'src/differ/shared/differ-params.js',
    'src/differ/shared/differ-tab-navigator.js',
    'src/differ/shared/branch-indicator.js',
    'src/differ/shared/differ-loading-overlay.js',
    'src/differ/shared/differ-empty-state.js',
    'src/differ/shared/feedback-report.js',
    'src/differ/shared/wrong-flag-link.js',
    'src/differ/navigation/call-activity-locator.js',
    'src/differ/navigation/decision-locator.js',
    'src/differ/navigation/caller-locator.js',
    'src/differ/navigation/decision-caller-locator.js',
    'src/differ/navigation/handler-locator.js',
    'src/differ/navigation/handler-analyzer.js',
    'src/differ/navigation/handler-navigator.js',
    'src/differ/navigation/correlation-locator.js',
    'src/differ/dmn/dmn-xml-comparator.js',
    'src/differ/dmn/dmn-xml-analyzer.js',
    'src/differ/dmn/dmn-diff-painter.js',
    'src/differ/bpmn/bpmn-differ-view.js',
    'src/differ/navigation/back-navigator.js',
    // content-script files, in src/hosts/content-scripts.json relative order.
    // repo-provider.js / ui-repo-provider.js must precede the gitlab-* providers
    // that extend them (extends is evaluated at load time).
    'src/core/config.js',
    'src/core/models.js',
    'src/content/providers/repo-provider.js',
    'src/content/providers/ui-repo-provider.js',
    'src/content/providers/platform-detection.js',
    'src/content/providers/gitlab/single-entry-cache.js',
    'src/content/providers/gitlab/gitlab-url-parser.js',
    'src/content/providers/gitlab/gitlab-dom-scraper.js',
    'src/content/providers/gitlab/master-commit-manager.js',
    'src/content/providers/gitlab/merged-mr-commit-resolver.js',
    'src/content/providers/gitlab/gitlab-repo-provider-base.js',
    'src/content/providers/gitlab/gitlab-repo-provider.js',
    'src/content/providers/gitlab/gitlab-ui-repo-provider.js',
    'src/content/providers/gitlab/gitlab-api-repo-provider.js',
    'src/content/providers/github/github-url-parser.js',
    'src/content/providers/github/github-dom-scraper.js',
    'src/content/providers/github/github-repo-provider-base.js',
    'src/content/providers/github/github-repo-provider.js',
    'src/content/providers/github/github-api-repo-provider.js',
    'src/content/providers/github/github-ui-repo-provider.js',
    'src/content/providers/fallback-repo-provider.js',
    'src/content/providers/repo-provider-factory.js',
    'src/content/file-type-detector.js',
    'src/content/diff-params-builder.js',
    'src/content/page-reloader.js',
    // popup / service-worker scope: pure helpers, no chrome.* (FEAT-0033/0035).
    // settings.js must follow host-patterns.js: parseSettingsExport() uses it.
    'src/hosts/host-patterns.js',
    'src/core/settings.js',
    // App last: it builds on every content-script class above.
    'src/content/camunda-bpmn-moddle-manager.js',
    'src/content/app.js'
];

// Global names extracted from the loaded scope and returned by createScope().
// Add a name here (and its file above, if new) to make it available in tests.
const EXPORTED_NAMES = [
    'DiffType',
    'DIFF_COLOR_SCHEMES', 'DEFAULT_DIFF_COLOR_SCHEME', 'applyDiffColorScheme', 'normalizeDiffColorScheme',
    'CAMUNDA_DIALECT', 'detectCamundaDialect', 'isFeelExpression',
    'REVIEW_LEVELS', 'reviewLevelRank', 'REVIEW_RULE_GROUPS', 'REVIEW_RULES', 'OTHER_CHANGE_RULE_ID',
    'REVIEW_ANALYZER_TITLES', 'REVIEW_SWITCH_ID', 'isReviewOn', 'normalizeReviewProfile', 'matchesReviewRule', 'matchingReviewRuleIds',
    'BPMN_TASK_TYPES', 'BPMN_ACTIVITY_TYPES', 'BPMN_EVENT_TYPES', 'BPMN_GATEWAY_TYPES', 'BPMN_FLOW_NODE_TYPES',
    'BPMN_DEFAULT_FLOW_OWNERS', 'BPMN_MESSAGE_SITE_TYPES', 'ReviewFindings', 'ReviewNavigator', 'ReviewNotice', 'BpmnXmlAnalyzer', 'DmnXmlAnalyzer',
    'ConditionFormatter',
    'FileType', 'FILE_TYPE_BPMN', 'FILE_TYPE_DMN',
    'FileTypeDetector',
    'detectPlatformKind', 'PLATFORM_KIND', 'setSiteKindOverride',
    'normalizeHostPattern', 'userOriginsFrom', 'needsGitlabComNotice', 'pruneUndetectedSites',
    'GitHubChangesPayload',
    'DEFAULT_HANDLER_ANNOTATIONS', 'normalizeHandlerAnnotations', 'isDefaultHandlerAnnotations',
    'buildSettingsExport', 'parseSettingsExport', 'SETTINGS_EXPORT_FORMAT', 'normalizeSiteKinds',
    'loadReviewProfile', 'saveReviewProfile', 'updateReviewProfile', 'saveImportedSettings',
    'saveHandlerAnnotations', 'saveColorScheme', 'saveSiteKinds',
    'PlatformClient',
    'GitLabPlatformClient',
    'GitHubPlatformClient',
    'createPlatformClient',
    'DifferParams',
    'DifferTabNavigator',
    'BranchIndicator',
    'DiffParamsBuilder',
    'CallActivityLocator',
    'DecisionLocator',
    'CallerLocator',
    'DecisionCallerLocator',
    'BackNavigator',
    'HandlerLocator',
    'HandlerAnalyzer',
    'HandlerNavigator',
    'CorrelationLocator',
    'BpmnXmlComparator',
    'ChangesTableView',
    'ElementSearcher',
    'PropertiesPanelHighlighter',
    'PropertiesGroupExpander',
    'EditColorResolver',
    'EditXmlColorizer',
    'EditDiffPainter',
    'EditSession',
    'DmnXmlComparator',
    'DmnDiffPainter',
    'BpmnDifferView',
    'DifferLoadingOverlay',
    'DifferEmptyState',
    'FeedbackReport',
    'WrongFlagLink',
    'SingleEntryCache',
    'MasterCommitManager',
    'GitLabUrlParser',
    'GitLabDomScraper',
    'MergedMrCommitResolver',
    'GitLabRepoProviderBase',
    'GitLabRepoProvider',
    'GitLabUIRepoProvider', 'UI_BUTTON_TYPE',
    'GitLabApiRepoProvider',
    'GitHubUrlParser',
    'GitHubDomScraper',
    'GitHubRepoProvider',
    'GitHubApiRepoProvider',
    'GitHubUIRepoProvider',
    'FallbackRepoProvider',
    'createRepoProvider', 'createUIRepoProvider',
    'PageReloader',
    'App',
    // utils.js functions under test
    'parseXml',
    'getFileNameFromPath', 'getFileNameWithoutExtensionFromPath', 'shortenCommitId',
    'capitalizeFirstLetter', 'isRelativeOrderChanged', 'getTitle', 'requireDefined', 'doWithAttempts',
    'findPropertiesGroupHeader', 'plural', 'openBlankTab',
    // the console ring subsystem (console-log.js)
    'ConsoleLog'
];

// Creates a fresh isolated scope per test file (or per test, if needed):
// returns { window, document, <all EXPORTED_NAMES> }.
// jsdom has no Web Locks: an exclusive lock per name, granted in request order, as one
// origin's LockManager gives. Pass one to several scopes to model contexts of one origin.
function createLockManager() {
    const tails = new Map();
    return {
        request(name, callback) {
            const run = (tails.get(name) ?? Promise.resolve()).then(() => callback());
            tails.set(name, run.catch(() => {}));
            return run;
        }
    };
}

function createScope({ url, locks = createLockManager() } = {}) {
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
        runScripts: 'outside-only',
        ...(url ? { url } : {})
    });
    Object.defineProperty(dom.window.navigator, 'locks', { value: locks, configurable: true });
    const context = dom.getInternalVMContext();

    for (const file of SCOPE_FILES) {
        const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
        new vm.Script(code, { filename: file }).runInContext(context);
    }

    // Top-level class/const declarations are global lexical bindings, not
    // globalThis properties, so they must be read from inside the context.
    const exported = vm.runInContext(`({ ${EXPORTED_NAMES.join(', ')} })`, context);

    return { window: dom.window, document: dom.window.document, ...exported };
}

function fixture(name) {
    return fs.readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8');
}

// Objects created inside the vm context have that realm's prototypes,
// so assert.deepEqual would fail on them. Convert before asserting:
// a realm Map<string, string[]> becomes a plain host object.
function mapToObject(map) {
    const obj = {};
    for (const [key, value] of map) {
        obj[key] = Array.from(value);
    }
    return obj;
}

module.exports = { createScope, createLockManager, fixture, mapToObject };
