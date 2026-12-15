'use strict';

// A stateful chrome.* for the popup and options pages served by the static server.
// The state — granted origins, chrome.storage.sync/local, every permission call and
// the runtime.openOptionsPage calls — lives in sessionStorage, so it survives a
// reload of the page the way the browser's own would; `seed` is applied only on the
// first load. `granted` answers
// permissions.request. storage.onChanged fires for this page's own writes (the browser
// fires it in every extension page, so a test writes from the page to stand for another).
function installedStub({ seed, granted }) {
    const KEY = '__chromeStub';
    if (!sessionStorage.getItem(KEY)) {
        sessionStorage.setItem(KEY, JSON.stringify({
            origins: [], sync: {}, local: {}, requests: [], removals: [], optionsPageOpens: 0, ...seed
        }));
    }
    const load = () => JSON.parse(sessionStorage.getItem(KEY));
    const update = (change) => {
        const state = load();
        change(state);
        sessionStorage.setItem(KEY, JSON.stringify(state));
    };
    const pick = (area, key) => {
        const stored = load()[area];
        if (key === undefined || key === null) {
            return { ...stored };
        }
        return Object.fromEntries([].concat(key).filter(k => k in stored).map(k => [k, stored[k]]));
    };
    const listeners = [];
    const area = (name) => ({
        get: async (key) => pick(name, key),
        set: async (items) => {
            const before = load()[name];
            update(state => Object.assign(state[name], items));
            const changes = Object.fromEntries(Object.entries(items)
                .map(([key, value]) => [key, { oldValue: before[key], newValue: value }]));
            listeners.forEach(listener => listener(JSON.parse(JSON.stringify(changes)), name));
        },
        remove: async (keys) => update(state => [].concat(keys).forEach(k => delete state[name][k]))
    });
    window.chrome = {
        runtime: {
            getManifest: () => ({ version: '9.9.9' }),
            openOptionsPage: async () => update(state => { state.optionsPageOpens++; })
        },
        permissions: {
            getAll: async () => ({ origins: load().origins }),
            request: async ({ origins }) => {
                update(state => {
                    state.requests.push(origins);
                    if (granted) {
                        state.origins = [...new Set([...state.origins, ...origins])];
                    }
                });
                return granted;
            },
            remove: async ({ origins }) => {
                update(state => {
                    state.removals.push(origins);
                    state.origins = state.origins.filter(o => !origins.includes(o));
                });
                return true;
            }
        },
        storage: { sync: area('sync'), local: area('local'), onChanged: { addListener: fn => listeners.push(fn) } }
    };
}

async function installChromeStub(page, { seed = {}, granted = true } = {}) {
    await page.addInitScript(installedStub, { seed, granted });
}

const stubState = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('__chromeStub')));

module.exports = { installChromeStub, stubState };
