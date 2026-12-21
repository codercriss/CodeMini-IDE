const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'css', f), 'utf8');
const style = read('style.css');
const themes = read('themes.css');

function vars(css, sel) {
    const out = {};
    css.split(/^(?=\S)/m).forEach(block => {
        if (!block.startsWith(sel + ' {')) return;
        for (const m of block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{3,6})\b/g)) out[m[1]] = m[2];
    });
    return out;
}
function lum(hex) {
    let h = hex.slice(1);
    if (h.length === 3) h = [...h].map(c => c + c).join('');
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
        .map(c => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

const L = '[data-theme="light"]', D = '[data-theme="dark"]', V = '[data-theme-variant="plus"]';
const P = '[data-theme-pack^="codemini-premium"]', PL = '[data-theme-pack="codemini-premium-light"]';
const NEED = { '--text-accent': 4.5, '--text-success': 4.5, '--danger-text': 4.5, '--warning-fg': 3, '--control-border': 3, '--focus-ring': 3 };
[[L], [L, L + V], [D], [D, D + V], [D, P], [L, P, PL]].forEach(chain => {
    const v = Object.assign(vars(style, ':root'), vars(themes, ':root'), ...chain.map(s => vars(themes, s)));
    Object.entries(NEED).forEach(([token, need]) => {
        ['--bg-white', '--bg-panel'].forEach(bg => {
            assert(ratio(v[token], v[bg]) >= need, `${chain.at(-1)} ${token} on ${bg} is below ${need}`);
        });
    });
});
console.log('contrast checks passed');
