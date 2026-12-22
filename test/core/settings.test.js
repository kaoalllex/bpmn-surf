const { describe, it } = require('node:test');
const assert = require('node:assert');
const { createScope, createLockManager } = require('#scope');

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
        const reviewProfile = { all: { enabled: false }, 'labels.name': { level: 'hidden' }, 'handlers.changed': { enabled: false } };
        const exported = buildSettingsExport({ ...base, reviewProfile });
        assert.deepEqual(JSON.parse(JSON.stringify(exported.reviewProfile)), reviewProfile);
        assert.deepEqual(JSON.parse(JSON.stringify(parseSettingsExport(JSON.stringify(exported)).reviewProfile)), reviewProfile);
    });

    it('imports an older file with the default profile', () => {
        assert.deepEqual(JSON.parse(JSON.stringify(parseSettingsExport(file()).reviewProfile)), {});
    });

    const storage = (initial) => {
        const state = { settings: initial, writes: 0, failGets: 0, failSet: false };
        return { state, sync: {
            get: async () => {
                if (state.failGets > 0) {
                    state.failGets--;
                    throw new Error('sync read failed');
                }
                return JSON.parse(JSON.stringify({ settings: state.settings }));
            },
            set: async (items) => {
                if (state.failSet) {
                    throw new Error('QUOTA_BYTES_PER_ITEM quota exceeded');
                }
                state.writes++;
                state.settings = JSON.parse(JSON.stringify(items.settings));
            }
        } };
    };
    const existing = { colorScheme: 'blue-orange', handlerAnnotations: { topic: ['T'], className: ['C'] },
        siteKinds: { 'gitlab.example.com': 'gitlab' }, reviewProfile: { 'future.rule': { level: 'warning' } } };

    it('writes nothing when the settings cannot be read', async () => {
        const writes = [
            scope => scope.saveReviewProfile({ 'labels.name': { level: 'hidden' } }),
            scope => scope.updateReviewProfile(profile => { profile['labels.name'] = { level: 'hidden' }; }),
            scope => scope.saveHandlerAnnotations({ topic: ['X'] }),
            scope => scope.saveColorScheme('default'),
            scope => scope.saveSiteKinds({ 'github.com': 'github' }),
            scope => scope.saveImportedSettings({ handlerAnnotations: {}, siteKinds: {}, colorScheme: 'default', reviewProfile: {} })
        ];
        for (const write of writes) {
            const scope = createScope();
            const { state, sync } = storage(JSON.parse(JSON.stringify(existing)));
            state.failGets = 1;
            scope.window.chrome = { storage: { sync } };
            await assert.rejects(write(scope), /sync read failed/);
            assert.equal(state.writes, 0);
            assert.deepEqual(state.settings, existing);
        }
    });

    it('edits the stored profile in one read and one write', async () => {
        const scope = createScope();
        const { state, sync } = storage(JSON.parse(JSON.stringify(existing)));
        scope.window.chrome = { storage: { sync } };
        const saved = await scope.updateReviewProfile(profile => { profile['labels.name'] = { level: 'critical' }; });
        const expected = { 'future.rule': { level: 'warning' }, 'labels.name': { level: 'critical' } };
        assert.deepEqual(JSON.parse(JSON.stringify(saved)), expected);
        assert.deepEqual(state.settings, { ...existing, reviewProfile: expected });
        assert.equal(state.writes, 1);
    });

    it('keeps both of two writes made at once from two contexts', async () => {
        for (const order of [[0, 1], [1, 0]]) {
            const locks = createLockManager();
            const { state, sync } = storage({});
            const writers = [createScope({ locks }), createScope({ locks })];
            writers.forEach(scope => { scope.window.chrome = { storage: { sync } }; });
            const writes = [
                () => writers[0].saveReviewProfile({ 'routing.condition': { level: 'hidden' } }),
                () => writers[1].saveColorScheme('blue-orange')
            ];
            await Promise.all(order.map(i => writes[i]()));
            assert.deepEqual(state.settings, { reviewProfile: { 'routing.condition': { level: 'hidden' } }, colorScheme: 'blue-orange' });
        }
        const locks = createLockManager();
        const { state, sync } = storage({});
        const [a, b] = [createScope({ locks }), createScope({ locks })];
        [a, b].forEach(scope => { scope.window.chrome = { storage: { sync } }; });
        await Promise.all([
            a.updateReviewProfile(profile => { profile['labels.name'] = { level: 'hidden' }; }),
            b.updateReviewProfile(profile => { profile['routing.condition'] = { level: 'warning' }; })
        ]);
        assert.deepEqual(state.settings.reviewProfile, { 'labels.name': { level: 'hidden' }, 'routing.condition': { level: 'warning' } });
    });

    it('replaces a stored value that is not a settings object', async () => {
        for (const malformed of ['x', [], 5]) {
            const scope = createScope();
            const { state, sync } = storage(malformed);
            scope.window.chrome = { storage: { sync } };
            await scope.saveReviewProfile({ 'labels.name': { level: 'hidden' } });
            assert.deepEqual(state.settings, { reviewProfile: { 'labels.name': { level: 'hidden' } } });
        }
    });

    it('imports every field in one write, merging the site types', async () => {
        const scope = createScope();
        const { state, sync } = storage(JSON.parse(JSON.stringify(existing)));
        scope.window.chrome = { storage: { sync } };
        await scope.saveImportedSettings({ handlerAnnotations: { topic: ['N'] }, siteKinds: { 'github.com': 'github' },
            colorScheme: 'default', reviewProfile: { 'labels.name': { level: 'hidden' } } });
        assert.equal(state.writes, 1);
        assert.deepEqual(state.settings, {
            colorScheme: 'default', handlerAnnotations: { topic: ['N'], className: [] },
            siteKinds: { 'gitlab.example.com': 'gitlab', 'github.com': 'github' },
            reviewProfile: { 'labels.name': { level: 'hidden' } }
        });

        state.failSet = true;
        const before = JSON.parse(JSON.stringify(state.settings));
        await assert.rejects(scope.saveImportedSettings({ handlerAnnotations: {}, siteKinds: {}, colorScheme: 'blue-orange',
            reviewProfile: {} }), /quota/);
        assert.deepEqual(state.settings, before);
    });

    it('imports the rest of a file whose profile is malformed', () => {
        const parsed = parseSettingsExport(file({ reviewProfile: [] }));
        assert.deepEqual(JSON.parse(JSON.stringify(parsed.reviewProfile)), {});
        assert.deepEqual(parsed.hosts, ['https://gitlab.example.com/*']);
    });
});
