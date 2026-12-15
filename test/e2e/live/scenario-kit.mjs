// Helpers for acceptance runs on the live sandboxes and for the recordings made from
// them (the `acceptance-scenarios` and `acceptance-videos` skills): a visible pointer,
// an orange frame on what a step is about, a caption, one screenshot per step with a
// line in the run log, and the webm → mp4 conversion. record-demo.mjs uses the pointer
// and the frame too.
//
// FAST=1 is the dry run: no pauses, so a script is checked in a minute before a take.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

export const FAST = process.env.FAST === '1';
export const pause = ms => new Promise(r => setTimeout(r, FAST ? 0 : ms));

// A visible pointer: headless Chromium draws none, and a click nobody sees is a
// jump cut. Idempotent, so it is safe to call after every navigation.
export async function cursor(page) {
    await page.evaluate(() => {
        if (document.getElementById('demo-cursor')) return;
        const c = document.createElement('div');
        c.id = 'demo-cursor';
        c.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 25.5 L14.5 24 L11 15.8 L18.5 15.8 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
        Object.assign(c.style, { position: 'fixed', left: '-40px', top: '-40px', zIndex: 2147483647, pointerEvents: 'none' });
        document.documentElement.appendChild(c);
        addEventListener('mousemove', e => { c.style.left = e.clientX - 2 + 'px'; c.style.top = e.clientY - 2 + 'px'; }, true);
        addEventListener('mousedown', e => {
            const r = document.createElement('div');
            Object.assign(r.style, {
                position: 'fixed', left: e.clientX - 18 + 'px', top: e.clientY - 18 + 'px', width: '36px', height: '36px',
                borderRadius: '50%', background: 'rgba(255, 170, 0, .45)', zIndex: 2147483646, pointerEvents: 'none',
                transition: 'transform .45s ease-out, opacity .45s ease-out'
            });
            document.documentElement.appendChild(r);
            requestAnimationFrame(() => { r.style.transform = 'scale(1.8)'; r.style.opacity = '0'; });
            setTimeout(() => r.remove(), 600);
        }, true);
    });
}

const last = new WeakMap();

export async function glideTo(page, locator) {
    await locator.waitFor({ state: 'visible', timeout: 20000 });
    const box = await locator.boundingBox();
    const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const size = page.viewportSize();
    const from = last.get(page) || { x: size.width / 2, y: size.height - 120 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.move(to.x, to.y, { steps: FAST ? 1 : 22 });
    last.set(page, to);
    await pause(250);
}

export async function click(page, locator) {
    await glideTo(page, locator);
    await page.mouse.down();
    await page.mouse.up();
    // Step aside so the pointer does not cover what the click revealed.
    const at = last.get(page);
    last.set(page, { x: at.x + 30, y: at.y + 34 });
    await page.mouse.move(at.x + 30, at.y + 34, { steps: FAST ? 1 : 8 });
}

// An orange ring around what a step is about, drawn into the page. A thing off
// screen fails here: a picture of something else must not pass as evidence.
export async function frame(page, ...locators) {
    const boxes = await Promise.all(locators.map(l => l.boundingBox()));
    const size = page.viewportSize();
    boxes.forEach((b, i) => {
        if (!b || b.x + b.width < 0 || b.y + b.height < 0 || b.x > size.width || b.y > size.height) {
            throw new Error(`frame: ${locators[i]} is not on screen`);
        }
    });
    const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
    const w = Math.max(...boxes.map(b => b.x + b.width)) - x, h = Math.max(...boxes.map(b => b.y + b.height)) - y;
    await page.evaluate(({ x, y, w, h }) => {
        const ring = document.createElement('div');
        ring.className = 'demo-frame';
        ring.style.cssText = `position:fixed;left:${x - 7}px;top:${y - 7}px;width:${w + 8}px;height:${h + 8}px;`
            + 'border:3px solid #f97316;border-radius:10px;z-index:2147483647;pointer-events:none';
        document.body.appendChild(ring);
    }, { x, y, w, h });
}
export const unframe = page => page.evaluate(() => document.querySelectorAll('.demo-frame').forEach(r => r.remove()));

// A caption banner for a video, top by default; `bottom` when it would hide what the step is
// about. `corner`: the small label of a step screenshot, top left under a toolbar row.
export async function caption(page, text, { bottom = false, corner = false } = {}) {
    await page.evaluate(({ text, bottom, corner }) => {
        let el = document.getElementById('demo-caption');
        if (!el) {
            el = document.createElement('div');
            el.id = 'demo-caption';
            document.documentElement.appendChild(el);
        }
        el.textContent = text;
        el.style.cssText = (corner
            ? 'position:fixed;left:12px;top:58px;max-width:60vw;padding:5px 10px;font:600 14px/1.3 system-ui,sans-serif;'
            : `position:fixed;left:50%;transform:translateX(-50%);${bottom ? 'bottom' : 'top'}:12px;max-width:90vw;`
                + 'padding:8px 16px;font:600 20px/1.35 system-ui,sans-serif;text-align:center;')
            + 'border-radius:8px;background:rgba(17,17,17,.85);color:#fff;z-index:2147483647;pointer-events:none';
    }, { text, bottom, corner });
}
export const uncaption = page => page.evaluate(() => document.getElementById('demo-caption')?.remove());

// An extension page (the options page: `src/options/options.html`) of the staged extension.
export async function extensionPage(context, path) {
    const worker = context.serviceWorkers().find(w => w.url().endsWith('/src/background/service-worker.js'));
    const page = await context.newPage();
    // URL#origin of a chrome-extension: URL is 'null'
    await page.goto(`${worker.url().split('/').slice(0, 3).join('/')}/${path}`);
    return page;
}

/**
 * One scenario's run: `step()` captions the page, frames what the step is about,
 * saves `<out>/<scenario>/<NN>-<slug>.png` and appends what the step showed to
 * `<out>/run-log.md`. The runner reports what it saw; the verdict is someone else's.
 */
export function createRun({ out, scenario }) {
    const dir = join(out, scenario);
    mkdirSync(dir, { recursive: true });
    const log = join(out, 'run-log.md');
    if (!existsSync(log)) writeFileSync(log, '# Run log\n');
    appendFileSync(log, `\n## ${scenario} · ${new Date().toISOString()}\n\n`);
    let n = 0;
    return {
        // `step`: the scenario's step number, when it differs from the capture's
        async step(page, { title, slug, step = n + 1, frame: targets = [], shows = '' }) {
            n += 1;
            const name = `${String(n).padStart(2, '0')}-${slug}.png`;
            await caption(page, `${scenario} · Step ${step} · ${title}`, { corner: true });
            // a ring per target: one ring around distant targets frames everything between them
            for (const target of targets) await frame(page, target);
            // the caption must not cover what the step is about: bottom left when it would
            await page.evaluate(() => {
                const label = document.getElementById('demo-caption');
                const covers = () => {
                    const c = label.getBoundingClientRect();
                    return [...document.querySelectorAll('.demo-frame')].some(f => {
                        const r = f.getBoundingClientRect();
                        return c.left < r.right && r.left < c.right && c.top < r.bottom && r.top < c.bottom;
                    });
                };
                if (covers()) {
                    label.style.top = 'auto';
                    label.style.bottom = '12px';
                    if (covers()) { label.style.bottom = ''; label.style.top = '58px'; }
                }
            });
            // the pointer and a click's ripple are for the video, not for the evidence
            await page.waitForTimeout(650);
            await page.evaluate(() => { const c = document.getElementById('demo-cursor'); if (c) c.style.visibility = 'hidden'; });
            await page.screenshot({ path: join(dir, name) });
            await page.evaluate(() => { const c = document.getElementById('demo-cursor'); if (c) c.style.visibility = ''; });
            await unframe(page);
            await uncaption(page);
            appendFileSync(log, `- **Step ${step}** ${title} — \`${relative(out, join(dir, name))}\` — ${page.url()}\n`
                + (shows ? `  - shows: ${shows}\n` : ''));
            return name;
        },
        note(text) {
            appendFileSync(log, `- note: ${text}\n`);
        }
    };
}

// The page's recording as an mp4 that plays `speed` times faster; the page must be closed first.
export async function toMp4(page, mp4, speed = 1.3) {
    const webm = await page.video().path();
    mkdirSync(dirname(mp4), { recursive: true });
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', webm, '-an', '-vf', `setpts=PTS/${speed},format=yuv420p`,
        '-c:v', 'libx264', '-crf', '20', mp4]);
    return mp4;
}
