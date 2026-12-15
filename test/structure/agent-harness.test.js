'use strict';

// One harness serves Claude Code and Codex (AGENTS.md, "Agent harness"): each agent reaches
// the same instructions, skills and guard hooks through its own wiring, so a hook or a
// skill added for one and forgotten for the other would leave that agent unguarded.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, read } = require('../support/source-tree.js');

const hookScripts = config => [...JSON.stringify(config.hooks.PreToolUse).matchAll(/\.claude\/hooks\/[\w-]+\.js/g)]
    .map(match => match[0]).sort();

describe('agent harness', () => {
    it('CLAUDE.md only imports AGENTS.md', () => {
        assert.match(read('CLAUDE.md'), /^@AGENTS\.md$/m);
        assert.ok(read('AGENTS.md').length < 32 * 1024, 'Codex reads at most 32 KiB of project instructions');
    });

    it('Codex finds the skills through a symlink to .claude/skills', () => {
        const link = path.join(ROOT, '.agents/skills');
        assert.ok(fs.lstatSync(link).isSymbolicLink());
        assert.equal(fs.realpathSync(link), fs.realpathSync(path.join(ROOT, '.claude/skills')));
    });

    it('every skill names itself and says when it applies', () => {
        const dirs = fs.readdirSync(path.join(ROOT, '.claude/skills'), { withFileTypes: true }).filter(entry => entry.isDirectory());
        assert.ok(dirs.length > 0);
        for (const { name } of dirs) {
            const frontmatter = read(`.claude/skills/${name}/SKILL.md`).match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
            assert.match(frontmatter, new RegExp(`^name: ${name}$`, 'm'), name);
            assert.match(frontmatter, /^description: \S/m, name);
        }
    });

    it('both agents run the same guard hooks', () => {
        const claude = hookScripts(JSON.parse(read('.claude/settings.json')));
        assert.ok(claude.length > 0);
        assert.deepEqual(hookScripts(JSON.parse(read('.codex/hooks.json'))), claude);
    });
});
