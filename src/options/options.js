'use strict';

// Extension options page (FEAT-0040): the review profile — one switch for the whole
// review, then per group and per rule on/off and the level. Built from the rule catalogue alone, so a new group or rule
// shows up by itself. The profile holds overrides only; every change is saved at
// once, and ids this version does not know (written by a newer one) are kept.

const els = {
    reviewSwitch: document.getElementById('reviewSwitch'),
    rules: document.getElementById('rules'),
    search: document.getElementById('search'),
    resetBtn: document.getElementById('resetBtn'),
    status: document.getElementById('status'),
    groups: document.getElementById('groups')
};

const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1);

// One entry per control: brings it in line with a profile.
const refreshers = [];

function levelSelect(label, onChange) {
    const select = document.createElement('select');
    select.className = 'pu-site-kind';
    select.setAttribute('aria-label', label);
    select.add(new Option('', ''));
    for (const level of REVIEW_LEVELS) {
        select.add(new Option(capitalize(level), level));
    }
    select.addEventListener('change', () => onChange(select.value));
    return select;
}

function toggleBox(label, onChange) {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label', label);
    checkbox.addEventListener('change', () => onChange(checkbox.checked));
    return checkbox;
}

// Runs `write` (resolves to the stored profile) and shows what was stored; on a failure,
// the error and what storage still holds.
async function save(write) {
    // Cleared first so the live region announces every save, not only the first.
    els.status.textContent = '';
    try {
        refresh(await write());
        els.status.textContent = 'Saved';
    } catch (error) {
        els.status.textContent = String((error && error.message) || error);
        refresh(await loadReviewProfile());
    }
}

// Queued: each change reads what the previous one stored, so quick changes are not lost.
let saving = Promise.resolve();

// Applies `change(entry, profile)` to the overrides of one id of the stored profile.
function update(id, change) {
    saving = saving.then(() => save(() => updateReviewProfile(profile => {
        profile[id] = { ...profile[id] };
        change(profile[id], profile);
    })));
    return saving;
}

function groupEnabled(profile, groupId) {
    return profile[groupId]?.enabled ?? true;
}

function buildGroup(group) {
    const rules = REVIEW_RULES.filter(rule => rule.group === group.id);
    const section = document.createElement('section');
    section.className = 'op-group';

    const head = document.createElement('div');
    head.className = 'op-row op-group-head';
    const title = document.createElement('h2');
    title.className = 'op-title';
    title.textContent = group.title;
    head.appendChild(title);
    // "Other change" cannot be switched off, so a group of nothing else has no switch.
    if (rules.some(rule => rule.id !== OTHER_CHANGE_RULE_ID)) {
        const checkbox = toggleBox(`${group.title} on`,
            checked => update(group.id, entry => (checked ? delete entry.enabled : (entry.enabled = false))));
        head.appendChild(checkbox);
        refreshers.push(profile => { checkbox.checked = groupEnabled(profile, group.id); });
    }
    const select = levelSelect(`${group.title} level`,
        level => update(group.id, entry => (level ? (entry.level = level) : delete entry.level)));
    select.options[0].text = 'Rule defaults';
    head.appendChild(select);
    refreshers.push(profile => { select.value = profile[group.id]?.level ?? ''; });
    section.appendChild(head);

    const list = document.createElement('ul');
    list.className = 'pu-site-list';
    for (const rule of rules) {
        list.appendChild(buildRule(rule));
    }
    section.appendChild(list);
    return section;
}

function buildRule(rule) {
    const item = document.createElement('li');
    item.className = 'pu-site op-rule';
    item.dataset.search = `${rule.title}\n${rule.id}`.toLowerCase();

    const title = document.createElement('span');
    title.className = 'pu-site-host op-rule-title';
    title.textContent = rule.title;
    item.appendChild(title);

    if (rule.id !== OTHER_CHANGE_RULE_ID) {
        // Shows the effective state; stores an override only where it differs from the group.
        const checkbox = toggleBox(`${rule.title} on`, checked => update(rule.id, (entry, profile) =>
            (checked === groupEnabled(profile, rule.group) ? delete entry.enabled : (entry.enabled = checked))));
        item.appendChild(checkbox);
        refreshers.push(profile => { checkbox.checked = profile[rule.id]?.enabled ?? groupEnabled(profile, rule.group); });
    }
    const select = levelSelect(`${rule.title} level`,
        level => update(rule.id, entry => (level ? (entry.level = level) : delete entry.level)));
    item.appendChild(select);
    refreshers.push(profile => {
        const inherited = profile[rule.group]?.level ?? rule.defaultLevel;
        select.options[0].text = `Group default (${capitalize(inherited)})`;
        select.value = profile[rule.id]?.level ?? '';
    });
    return item;
}

function refresh(profile) {
    refreshers.forEach(apply => apply(profile));
}

function applySearch() {
    const query = els.search.value.trim().toLowerCase();
    for (const section of els.groups.querySelectorAll('.op-group')) {
        let shown = 0;
        for (const rule of section.querySelectorAll('.op-rule')) {
            const match = rule.dataset.search.includes(query);
            rule.classList.toggle('hidden', !match);
            shown += match ? 1 : 0;
        }
        section.classList.toggle('hidden', shown === 0);
    }
}

els.search.addEventListener('input', applySearch);

els.reviewSwitch.addEventListener('change', () => {
    const { checked } = els.reviewSwitch;
    update(REVIEW_SWITCH_ID, entry => (checked ? delete entry.enabled : (entry.enabled = false)));
});
refreshers.push(profile => {
    els.reviewSwitch.checked = isReviewOn(profile);
    els.rules.disabled = !isReviewOn(profile);
});

els.resetBtn.addEventListener('click', () => {
    saving = saving.then(() => save(() => saveReviewProfile({})));
});

for (const group of REVIEW_RULE_GROUPS) {
    els.groups.appendChild(buildGroup(group));
}
// An import in the popup, or another options tab, changes the profile under this page.
chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'sync' && changes[SETTINGS_STORAGE_KEY]) {
        refresh(normalizeReviewProfile(changes[SETTINGS_STORAGE_KEY].newValue?.reviewProfile));
    }
});

async function init() {
    refresh(await loadReviewProfile());
}

init();
