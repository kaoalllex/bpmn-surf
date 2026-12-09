const { describe, it } = require('node:test');
const assert = require('node:assert');
const { createScope } = require('#scope');

const { buildSettingsExport, parseSettingsExport, SETTINGS_EXPORT_FORMAT, normalizeSiteKinds } = createScope();

// The storage helpers (loadSettings / loadHandlerAnnotations / saveHandlerAnnotations)
// are thin chrome.storage.sync wrappers and are exercised by hand in the popup;
// what is worth pinning here is the file two people exchange.

describe('buildSettingsExport', () => {
    it('writes bare hostnames so the file reads back through normalizeHostPattern', () => {
        const file = buildSettingsExport({
            hosts: ['https://gitlab.mycompany.com/*', 'https://gitlab.com/*'],
            handlerAnnotations: { className: ['ExternalTaskBean'] },
            version: '1.2.0'
        });
        assert.deepEqual(file.hosts, ['gitlab.mycompany.com', 'gitlab.com']);
        assert.equal(file.format, SETTINGS_EXPORT_FORMAT);
        assert.equal(file.exportedBy, 'bpmn-surf 1.2.0');
        assert.deepEqual(file.handlerAnnotations, {
            topic: ['ExternalTaskSubscription', 'JobWorker'],
            className: ['ExternalTaskBean']
        });
    });

    it('round-trips through parseSettingsExport', () => {
        const file = buildSettingsExport({
            hosts: ['https://gitlab.mycompany.com/*'],
            handlerAnnotations: { topic: ['ExternalTaskSubscription'], className: ['ExternalTaskBean'] },
            version: '1.2.0'
        });
        const parsed = parseSettingsExport(JSON.stringify(file));
        assert.deepEqual(parsed.hosts, ['https://gitlab.mycompany.com/*']);
        assert.deepEqual(parsed.handlerAnnotations.className, ['ExternalTaskBean']);
    });
});

describe('parseSettingsExport', () => {
    const file = (over) => JSON.stringify({ format: SETTINGS_EXPORT_FORMAT, hosts: [], ...over });

    it('turns hostnames into match patterns and drops unusable ones', () => {
        const parsed = parseSettingsExport(file({
            hosts: ['gitlab.mycompany.com', 'https://gitlab.com/mr/1', 'http://insecure.example', '*', '']
        }));
        assert.deepEqual(parsed.hosts, ['https://gitlab.mycompany.com/*', 'https://gitlab.com/*']);
    });

    it('imports github.com like any other host', () => {
        const parsed = parseSettingsExport(file({ hosts: ['github.com', 'gitlab.mycompany.com'] }));
        assert.deepEqual(parsed.hosts, ['https://github.com/*', 'https://gitlab.mycompany.com/*']);
    });

    it('de-duplicates hosts that normalise to the same pattern', () => {
        const parsed = parseSettingsExport(file({
            hosts: ['gitlab.com', 'https://gitlab.com/', 'https://gitlab.com/-/profile']
        }));
        assert.deepEqual(parsed.hosts, ['https://gitlab.com/*']);
    });

    it('falls back to the default annotations when the file omits them', () => {
        assert.deepEqual(parseSettingsExport(file()).handlerAnnotations, {
            topic: ['ExternalTaskSubscription', 'JobWorker'],
            className: []
        });
    });

    it('rejects a file it cannot vouch for, naming the reason', () => {
        assert.throws(() => parseSettingsExport('not json'), /not a JSON file/);
        assert.throws(() => parseSettingsExport('[]'), /not a settings file/);
        assert.throws(() => parseSettingsExport('null'), /not a settings file/);
        assert.throws(() => parseSettingsExport(file({ format: 99 })), /unsupported format 99/);
        assert.throws(() => parseSettingsExport('{}'), /unsupported format undefined/);
    });
});

describe('site kinds in the settings file', () => {
    it('exports the choice for exported hosts only and reads it back', () => {
        const file = buildSettingsExport({
            hosts: ['https://ghe.acme.io/*', 'https://gitlab.com/*'],
            handlerAnnotations: {},
            siteKinds: { 'ghe.acme.io': 'github', 'gone.acme.io': 'gitlab' },
            version: '1.4.0'
        });
        assert.deepEqual(file.siteKinds, { 'ghe.acme.io': 'github' });
        assert.deepEqual(parseSettingsExport(JSON.stringify(file)).siteKinds, { 'ghe.acme.io': 'github' });
    });

    it('drops invalid entries and reads an older file without the field', () => {
        const base = { format: SETTINGS_EXPORT_FORMAT, hosts: ['a.acme.io', 'b.acme.io'] };
        assert.deepEqual(parseSettingsExport(JSON.stringify(base)).siteKinds, {});
        const bad = { ...base, siteKinds: { 'a.acme.io': 'bitbucket', 'b.acme.io': 'gitlab', 'x.acme.io': 'github', 'bad host': 'gitlab' } };
        assert.deepEqual(parseSettingsExport(JSON.stringify(bad)).siteKinds, { 'b.acme.io': 'gitlab' });
    });

    it('keeps only a known kind under a bare lowercase hostname', () => {
        assert.deepEqual(normalizeSiteKinds({
            'ok.acme.io': 'github', 'bad host': 'gitlab', 'Upper.acme.io': 'gitlab',
            'https://url.acme.io/*': 'gitlab', 'x.acme.io': 'bitbucket'
        }), { 'ok.acme.io': 'github' });
        assert.deepEqual(normalizeSiteKinds(undefined), {});
        assert.deepEqual(normalizeSiteKinds('gitlab'), {});
    });
});

describe('colour scheme in the settings file', () => {
    const base = { hosts: [], handlerAnnotations: {}, version: '1.0.0' };
    const file = (over) => JSON.stringify({ format: SETTINGS_EXPORT_FORMAT, hosts: [], ...over });

    it('keeps the export format at 1 so older versions still accept new files', () => {
        assert.equal(SETTINGS_EXPORT_FORMAT, 1);
    });

    it('exports the scheme, an unknown id as default', () => {
        assert.equal(buildSettingsExport({ ...base, colorScheme: 'blue-orange' }).colorScheme, 'blue-orange');
        assert.equal(buildSettingsExport({ ...base, colorScheme: 'neon' }).colorScheme, 'default');
        assert.equal(buildSettingsExport(base).colorScheme, 'default');
    });

    it('parses the scheme; absent or not a scheme id reads as default', () => {
        assert.equal(parseSettingsExport(file()).colorScheme, 'default');
        assert.equal(parseSettingsExport(file({ colorScheme: 'high-contrast' })).colorScheme, 'high-contrast');
        assert.equal(parseSettingsExport(file({ colorScheme: 'toString' })).colorScheme, 'default');
    });
});

describe('review profile', () => {
    const base = { hosts: ['https://gitlab.example.com/*'], handlerAnnotations: {}, version: '1.0.0' };
    const file = (over) => JSON.stringify({ format: SETTINGS_EXPORT_FORMAT, hosts: ['gitlab.example.com'], ...over });

    it('stores the review profile as normalized overrides', async () => {
        const scope = createScope();
        const sync = { settings: { colorScheme: 'blue-orange' } };
        scope.window.chrome = { storage: { sync: {
            get: async () => JSON.parse(JSON.stringify(sync)),
            set: async (items) => Object.assign(sync, items)
        } } };
        const saved = await scope.saveReviewProfile({ 'labels.name': { level: 'hidden' }, bad: 5 });
        const expected = { 'labels.name': { level: 'hidden' } };
        assert.deepEqual(JSON.parse(JSON.stringify(saved)), expected);
        assert.deepEqual(JSON.parse(JSON.stringify(sync.settings)), { colorScheme: 'blue-orange', reviewProfile: expected });
        assert.deepEqual(JSON.parse(JSON.stringify(await scope.loadReviewProfile())), expected);
    });

    it('exports and imports the review profile', () => {
        const reviewProfile = { 'labels.name': { level: 'hidden' }, 'handlers.changed': { enabled: false } };
        const exported = buildSettingsExport({ ...base, reviewProfile });
        assert.deepEqual(JSON.parse(JSON.stringify(exported.reviewProfile)), reviewProfile);
        assert.deepEqual(JSON.parse(JSON.stringify(parseSettingsExport(JSON.stringify(exported)).reviewProfile)), reviewProfile);
    });

    it('imports an older file with the default profile', () => {
        assert.deepEqual(JSON.parse(JSON.stringify(parseSettingsExport(file()).reviewProfile)), {});
    });

    it('imports the rest of a file whose profile is malformed', () => {
        const parsed = parseSettingsExport(file({ reviewProfile: [] }));
        assert.deepEqual(JSON.parse(JSON.stringify(parsed.reviewProfile)), {});
        assert.deepEqual(parsed.hosts, ['https://gitlab.example.com/*']);
    });
});
