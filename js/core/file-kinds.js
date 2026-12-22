// File kinds (spec 30): one place that names a file's language and the icon of well-known dot files.
(function (root) {
    'use strict';
    const EXT = { js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'typescript',
        py: 'python', html: 'html', htm: 'html', css: 'css', json: 'json', yaml: 'yaml', yml: 'yaml', xml: 'xml', md: 'markdown',
        java: 'java', cpp: 'cpp', c: 'c', sql: 'sql', php: 'php', rb: 'ruby', go: 'go', rs: 'rust', vue: 'vue', svelte: 'html',
        scss: 'scss', sass: 'scss', less: 'less', sh: 'shell', ini: 'ini' };
    // First match wins.
    const KINDS = [
        { test: /^\.(git|docker|npm|eslint|prettier|vercel|gcloud)?ignore$/, language: 'shell', icon: 'ri-eye-off-line', label: 'Ignore file' },
        { test: /^\.editorconfig$/, language: 'ini', icon: 'ri-equalizer-line', label: 'Editor settings' },
        { test: /^\.env(\..+)?$/, language: 'ini', icon: 'ri-key-2-line', label: 'Environment file' },
        { test: /^\.(npmrc|yarnrc|gitconfig|gitmodules)$/, language: 'ini', icon: 'ri-settings-3-line', label: 'Tool settings' },
        { test: /^\.(prettierrc|eslintrc|babelrc)(\.json)?$/, language: 'json', icon: 'ri-settings-3-line', label: 'Tool settings' },
        { test: /^dockerfile(\..+)?$/, language: 'dockerfile' },
        { test: /^\.(bashrc|bash_profile|zshrc|profile)$/, language: 'shell' }
    ];
    const kindOf = name => KINDS.find(k => k.test.test(String(name).toLowerCase())) || null;
    const api = {
        kindOf,
        languageFor(name) {
            const ext = String(name).split('.').pop().toLowerCase();
            return kindOf(name)?.language || (Object.hasOwn(EXT, ext) ? EXT[ext] : 'plaintext');
        }
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.CodeMiniFileKinds = api;
})(typeof window !== 'undefined' ? window : globalThis);
