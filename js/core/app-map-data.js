// App Map entries (spec 28): data only. Names match the labels on screen. No key text here:
// name a keybinding id instead.
(function (root) {
    'use strict';
    const out = [];
    const add = (id, kind, name, summary, where, extra) =>
        out.push(Object.assign({ id, kind, name, summary, where, status: 'shipped', since: '1.6.0', aliases: [] }, extra));

    const bar = (id, name, target, summary, aliases, keybinding) =>
        add('sidebar.' + id, 'sidebar', name, summary, 'Activity bar > ' + name, { open: { type: 'click', target: '#' + target }, selector: '#' + target, aliases, keybinding });
    bar('explorer', 'Explorer', 'folderIconItem', 'Browse, create and manage your files.', ['files', 'folders'], 'view.toggleSidebar');
    bar('search', 'Search', 'searchIconItem', 'Find and replace across files.', ['find', 'replace'], 'view.searchFiles');
    bar('stacks', 'My Stacks', 'stackIconItem', 'Keep groups of related work.', ['stacks'], undefined);
    bar('extensions', 'Extensions', 'extensionIconItem', 'Add and manage extensions and themes.', ['plugins', 'themes'], 'view.extensions');
    bar('terminal', 'Terminal', 'terminalIconItem', 'Run commands in the built-in terminal.', ['shell', 'command line'], 'view.toggleTerminal');

    // reveal: false means opening it may start something, so the map only points at it.
    const menu = (id, name, target, summary, aliases, reveal) =>
        add('menu.' + id, 'sidebar', name, summary, 'Activity bar > Menu > ' + name, { open: reveal === false ? undefined : { type: 'click', target: '#' + target }, selector: '#' + target, aliases });
    menu('source', 'Source Control', 'menuSource', 'Commit changes and browse history.', ['git', 'commit']);
    menu('tasks', 'Tasks', 'menuTasks', 'Run build and test commands.', ['build', 'npm scripts']);
    menu('tests', 'Test Explorer', 'menuTests', 'Find and run your tests.', ['testing', 'unit tests']);
    menu('database', 'Database', 'menuDatabase', 'Look through databases.', ['sql']);
    menu('collab', 'Live Collab', 'menuCollab', 'Work on files with other people.', ['share', 'collaborate']);
    menu('share', 'Share', 'menuShare', 'Send and receive copies of files.', ['send', 'receive', 'package']);
    menu('keys', 'My Keys', 'menuKeys', 'Keep API keys in an encrypted vault.', ['api key', 'secrets', 'vault']);
    menu('svg', 'SVG Editor', 'menuSvgEditor', 'Draw and edit SVG images.', ['drawing', 'icons']);
    menu('deploy', 'Deploy Project', 'menuDeploy', 'Publish your project.', ['publish', 'hosting'], false);
    menu('build', 'Custom Build', 'menuBuild', 'Set up a custom build.', ['bundle'], false);

    const panel = (id, name, target, summary, aliases) =>
        add('panel.' + id, 'panel', name, summary, 'Bottom panel > ' + name, { selector: `.bottom-panel-tab[data-target="${target}"]`, aliases });
    panel('problems', 'Problems', 'problemsPanelContent', 'Errors and warnings in your files.', ['errors', 'warnings']);
    panel('console', 'Console', 'consolePanelContent', 'Output from the code you run.', ['output', 'logs']);
    panel('debug', 'Debug Console', 'debugPanelContent', 'Messages and evaluation while debugging.', ['debugger']);
    panel('tasks', 'Tasks', 'tasksPanelContent', 'Output of the tasks you run.', ['task output']);
    panel('tests', 'Test Output', 'testPanelContent', 'Output of test runs.', ['test log']);

    [['general', 'General', ['auto save', 'trust']], ['notebook', 'Notebook', ['cells']], ['console', 'Console', ['repl']],
        ['terminal', 'Terminal', ['shell']], ['editor', 'Editor', ['font size', 'word wrap', 'minimap']],
        ['theme', 'Theme', ['dark mode', 'colors']], ['accessibility', 'Accessibility', ['reduce motion', 'contrast', 'screen reader']],
        ['keybinds', 'Keybindings', ['shortcuts', 'hotkeys']], ['application', 'Application', ['reset layout', 'reset settings', 'trash']],
        ['security', 'Security', ['workspace trust']], ['guard', 'CDM Guard', ['safety check', 'protection']], ['updates', 'Updates', ['version']], ['about', 'About', []]
    ].forEach(([tab, name, aliases]) => add('setting.' + tab, 'setting', name + ' settings', `The ${name} tab in Settings.`,
        'Settings > ' + name, { open: { type: 'settings', tab }, aliases }));

    const recipe = (id, name, aliases, answer, steps) =>
        add('recipe.' + id, 'recipe', name, answer, steps[0].where, { aliases, answer, steps: steps.map(({ where, ...s }) => s) });
    recipe('run-notebook-cell', 'Run a notebook cell', ['execute cell'], 'Click into the cell, then use Run Cell or the play button.',
        [{ text: 'Open a notebook file.', where: 'Notebook' }, { text: 'Click inside the cell.' }, { text: 'Run the cell.', keybinding: 'notebook.runCell' }]);
    recipe('reset-layout', 'Reset the layout', ['restore activity bar', 'missing icon'], 'Use Reset Layout in Application settings. Your data is not touched.',
        [{ text: 'Open Settings, then Application.', where: 'Settings > Application', target: 'setting.application' }, { text: 'Press Reset Layout.' }]);

    if (typeof module !== 'undefined' && module.exports) module.exports = out;
    else root.CodeMiniAppMapData = out;
})(typeof window !== 'undefined' ? window : globalThis);
