// .editorconfig (spec 30): indentation only for now. The file is read, never executed.
(function (root) {
    'use strict';
    function parse(text) {
        const out = { root: false, sections: [] };
        let section = null;
        for (const raw of String(text).split(/\r?\n/)) {
            const line = raw.trim();
            if (!line || line[0] === '#' || line[0] === ';') continue;
            const head = /^\[(.+)\]$/.exec(line);
            if (head) { section = { glob: head[1], props: {} }; out.sections.push(section); continue; }
            const at = line.indexOf('=');
            if (at < 0) continue;
            const key = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).trim().toLowerCase();
            if (section) section.props[key] = value;
            else if (key === 'root') out.root = value === 'true';
        }
        return out;
    }

    function matches(glob, relative) {
        if (glob.length > 200) return false;
        let source = '', depth = 0;
        for (let i = 0; i < glob.length; i++) {
            const c = glob[i];
            if (c === '*' && glob[i + 1] === '*') { source += '.*'; i++; }
            else if (c === '*') source += '[^/]*';
            else if (c === '?') source += '[^/]';
            else if (c === '{') { source += '(?:'; depth++; }
            else if (c === '}' && depth) { source += ')'; depth--; }
            else if (c === ',' && depth) source += '|';
            else if (c === '[' && glob.indexOf(']', i) > i) {
                const end = glob.indexOf(']', i);
                source += '[' + glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']';
                i = end;
            } else source += c.replace(/[.+^$()|\\\[\]{}]/, '\\$&');
        }
        // A pattern with no slash applies in every folder below the file.
        const prefix = glob.includes('/') ? '^' : '^(?:.*/)?';
        try { return new RegExp(prefix + source.replace(/^\//, '') + '$').test(relative); } catch (e) { return false; }
    }

    // records: [{ id, parentId, name, content }]. Returns { tabSize?, insertSpaces? } or null.
    function resolve(records, fileId) {
        const byId = new Map(records.map(r => [r.id, r]));
        const file = byId.get(fileId);
        if (!file) return null;
        const found = [];
        let dir = file.parentId, relative = file.name;
        for (let depth = 0; depth < 64; depth++) {
            const config = records.find(r => r.parentId === dir && r.name === '.editorconfig');
            if (config) {
                const parsed = parse(config.content || '');
                found.unshift({ parsed, relative });
                if (parsed.root) break;
            }
            const folder = byId.get(dir);
            if (!folder) break;
            relative = folder.name + '/' + relative;
            dir = folder.parentId;
        }
        const props = {};
        found.forEach(({ parsed, relative: path }) => parsed.sections.forEach(s => { if (matches(s.glob, path)) Object.assign(props, s.props); }));
        const out = {};
        if (props.indent_style === 'space' || props.indent_style === 'tab') out.insertSpaces = props.indent_style === 'space';
        const size = Number(props.indent_size === 'tab' || !props.indent_size ? props.tab_width : props.indent_size);
        if (Number.isInteger(size) && size > 0 && size <= 16) out.tabSize = size;
        return Object.keys(out).length ? out : null;
    }

    if (typeof module !== 'undefined' && module.exports) { module.exports = { parse, matches, resolve }; return; }

    const attached = new Set();
    function apply(entry) {
        const { editor, fileId } = entry;
        const model = editor.getModel();
        if (!model || typeof db === 'undefined' || !db) return;
        const request = db.transaction('filesystem', 'readonly').objectStore('filesystem').getAll();
        request.onsuccess = () => {
            entry.options = resolve(request.result || [], fileId);
            if (entry.options) model.updateOptions(entry.options);
            if (editor.hasTextFocus()) label(entry);
        };
    }
    function label(entry) {
        const status = document.getElementById('statusSpaces');
        if (!status) return;
        if (!entry.options) { status.removeAttribute('title'); window.updateSpacesText?.(); return; }
        const o = entry.editor.getModel().getOptions();
        status.textContent = `${o.insertSpaces ? 'Spaces' : 'Tabs'}: ${o.tabSize} (.editorconfig)`;
        status.title = 'Set by .editorconfig, which wins over this setting';
    }
    const applyAll = () => attached.forEach(apply);

    root.CodeMiniEditorConfig = {
        attach(editor, fileId) {
            const entry = { editor, fileId, options: null };
            attached.add(entry);
            editor.onDidDispose(() => attached.delete(entry));
            editor.onDidFocusEditorText(() => label(entry));
            apply(entry);
        }
    };
    window.addEventListener('load', () => {
        // Changing a setting resets every editor's options, and saving may change an .editorconfig.
        ['saveSetting', 'reloadSettings', 'performActiveSave'].forEach(name => {
            const original = window[name];
            if (typeof original !== 'function') return;
            window[name] = function (...args) {
                const result = original.apply(this, args);
                Promise.resolve(result).finally(() => setTimeout(applyAll, 100));
                return result;
            };
        });
    });
})(typeof window !== 'undefined' ? window : globalThis);
