'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { createScope } = require('#scope');

const scope = createScope();
const { GitLabPlatformClient } = scope;
Object.defineProperty(scope.window, 'crypto', { value: webcrypto, configurable: true }); // jsdom lacks SubtleCrypto

// Results are built inside the jsdom vm realm, so their prototypes differ from
// the host realm and deepStrictEqual would reject them — round-trip to plain
// host objects before comparing (see scope.js note on cross-realm values).
const plain = (value) => JSON.parse(JSON.stringify(value));

const PLATFORM = {
    projectUrl: 'https://gitlab.example/group/proj',
    hostUrl: 'https://gitlab.example',
    projectId: 42
};

// Builds a client whose content loader returns `payload` (verbatim or stringified)
// and records every URL it was asked for.
function withLoader(payload) {
    const calls = [];
    const load = async (url) => {
        calls.push(url);
        return typeof payload === 'string' || payload === null ? payload : JSON.stringify(payload);
    };
    return { client: new GitLabPlatformClient(PLATFORM, load), calls };
}

// Runs `fn` with the scope's console.warn recorded, and returns the warnings.
async function warningsOf(fn) {
    const warnings = [];
    const original = scope.window.console.warn;
    scope.window.console.warn = (...args) => warnings.push(args.join(' '));
    try {
        await fn();
    } finally {
        scope.window.console.warn = original;
    }
    return warnings;
}

describe('GitLabPlatformClient URL builders', () => {
    const client = new GitLabPlatformClient(PLATFORM);

    it('builds a raw file URL at a ref', () => {
        assert.equal(
            client.rawFileUrl('abc123', 'src/process.bpmn'),
            'https://gitlab.example/group/proj/-/raw/abc123/src/process.bpmn'
        );
    });

    it('builds a blob file URL anchored to a line', () => {
        assert.equal(
            client.blobFileUrl('abc123', 'src/A.kt', 18),
            'https://gitlab.example/group/proj/-/blob/abc123/src/A.kt#L18'
        );
    });

    it('omits the line anchor when no line is given', () => {
        assert.equal(
            client.blobFileUrl('abc123', 'src/A.kt'),
            'https://gitlab.example/group/proj/-/blob/abc123/src/A.kt'
        );
    });

    it('builds a code-search page URL at /search with a project_id (BUG-0038)', () => {
        // <project>/-/search 404s; the project-scoped page is <host>/search.
        assert.equal(
            client.searchPageUrl('calledElement="Some Process"', 'feature/x'),
            'https://gitlab.example/search' +
            '?search=calledElement%3D%22Some+Process%22&project_id=42&scope=blobs' +
            '&repository_ref=feature%2Fx'
        );
    });

    it('omits the ref from the search page URL when there is none', () => {
        const url = client.searchPageUrl('topicName', null);
        assert.ok(!url.includes('repository_ref'), url);
        assert.ok(url.startsWith('https://gitlab.example/search?search=topicName'), url);
    });

    it('links a file in the MR diffs the way GitLab’s file tree does', async () => {
        assert.equal(await client.prFileDiffUrl(7, 'src/Score Car.kt'),
            'https://gitlab.example/group/proj/-/merge_requests/7/diffs?file_path=src%2FScore%20Car.kt' +
            '#' + require('node:crypto').createHash('sha1').update('src/Score Car.kt').digest('hex'));
    });
});

describe('GitLabPlatformClient.searchCode', () => {
    it('queries the blobs search API at the ref and term', async () => {
        const { client, calls } = withLoader([]);
        await client.searchCode('main', 'process id="Foo"');
        assert.equal(
            calls[0],
            'https://gitlab.example/api/v4/projects/42/search' +
            '?scope=blobs&ref=main&search=process%20id%3D%22Foo%22&per_page=100'
        );
    });

    it('takes a smaller page when requested', async () => {
        const { client, calls } = withLoader([]);
        await client.searchCode('main', 'Order', { perPage: 10 });
        assert.match(calls[0], /&per_page=10$/);
    });

    it('normalises GitLab items (path/startline/data) to { path, line, snippet }', async () => {
        const { client } = withLoader([
            { path: 'src/A.kt', startline: 23, data: 'correlateMessage("X")' },
            { path: 'src/B.kt', startline: 5, data: 'class B' }
        ]);
        const hits = plain(await client.searchCode('main', 'X'));
        assert.deepEqual(hits, [
            { path: 'src/A.kt', line: 23, snippet: 'correlateMessage("X")' },
            { path: 'src/B.kt', line: 5, snippet: 'class B' }
        ]);
    });

    it('rejects when the loader yields nothing', async () => {
        const { client } = withLoader(null);
        await assert.rejects(client.searchCode('main', 'X'), /no response/);
    });

    it('warns when a full page may hide further hits', async () => {
        const { client } = withLoader([{ path: 'a.kt', startline: 1, data: 'X' }, { path: 'b.kt', startline: 1, data: 'X' }]);
        const warnings = await warningsOf(() => client.searchCode('main', 'X', { perPage: 2 }));
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /blob search for 'X' at ref 'main': a full page of 2 hits/);
    });

    it('does not warn below the page size', async () => {
        const { client } = withLoader([{ path: 'a.kt', startline: 1, data: 'X' }]);
        assert.deepEqual(await warningsOf(() => client.searchCode('main', 'X', { perPage: 2 })), []);
    });
});

describe('GitLabPlatformClient.prChangedFiles', () => {
    it('classifies an added file (new_file) from new_path', async () => {
        const { client } = withLoader({ changes: [
            { old_path: 'src/New.kt', new_path: 'src/New.kt', new_file: true }
        ] });
        assert.deepEqual(plain(await client.prChangedFiles(2)), [
            { path: 'src/New.kt', oldPath: 'src/New.kt', status: 'added' }
        ]);
    });

    it('classifies a deleted file (deleted_file) from old_path', async () => {
        const { client } = withLoader({ changes: [
            { old_path: 'src/Gone.kt', new_path: 'src/Gone.kt', deleted_file: true }
        ] });
        assert.deepEqual(plain(await client.prChangedFiles(2)), [
            { path: 'src/Gone.kt', oldPath: 'src/Gone.kt', status: 'removed' }
        ]);
    });

    it('classifies a renamed file as changed, keeping new and old paths', async () => {
        const { client } = withLoader({ changes: [
            { old_path: 'src/Old.kt', new_path: 'src/New.kt', renamed_file: true }
        ] });
        assert.deepEqual(plain(await client.prChangedFiles(2)), [
            { path: 'src/New.kt', oldPath: 'src/Old.kt', status: 'changed' }
        ]);
    });

    it('classifies a modified file as changed', async () => {
        const { client } = withLoader({ changes: [
            { old_path: 'src/Mod.kt', new_path: 'src/Mod.kt' }
        ] });
        assert.deepEqual(plain(await client.prChangedFiles(2)), [
            { path: 'src/Mod.kt', oldPath: 'src/Mod.kt', status: 'changed' }
        ]);
    });

    it('queries the MR changes API for the change id', async () => {
        const { client, calls } = withLoader({ changes: [] });
        await client.prChangedFiles(99);
        assert.equal(
            calls[0],
            'https://gitlab.example/api/v4/projects/42/merge_requests/99/changes'
        );
    });

    it('rejects when the changes are unavailable, so a scan never reads as complete', async () => {
        const { client } = withLoader(null);
        await assert.rejects(client.prChangedFiles(2), /cannot load MR changes/);
    });

    it('returns [] when the response carries no changes key', async () => {
        const { client } = withLoader({});
        assert.deepEqual(plain(await client.prChangedFiles(2)), []);
    });

    it('warns when GitLab cut the file list (overflow)', async () => {
        const { client } = withLoader({ overflow: true, changes_count: '1000+', changes: [
            { old_path: 'a.kt', new_path: 'a.kt' }
        ] });
        let files;
        const warnings = await warningsOf(async () => { files = await client.prChangedFiles(2); });
        assert.equal(files.incomplete, true);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /MR !2 changes: GitLab cut the file list at 1 files \(changes_count 1000\+\)/);
    });

    it('does not warn for a complete file list', async () => {
        const { client } = withLoader({ overflow: false, changes_count: '1', changes: [{ old_path: 'a.kt', new_path: 'a.kt' }] });
        let files;
        assert.deepEqual(await warningsOf(async () => { files = await client.prChangedFiles(2); }), []);
        assert.equal(files.incomplete, false);
    });
});
