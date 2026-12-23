// Command ids (spec 32). A command id is the same as its keybinding id. The actions stay in the
// palette list (quick-open.js); run(id) is how a shortcut, or anything else, reaches them.
(function (root) {
    'use strict';
    // [id, palette name]
    const LIST = [
        ['file.new', 'New File'], ['file.newFolder', 'New Folder'],
        ['view.toggleTerminal', 'Open Terminal'], ['view.toggleSidebar', 'Toggle Sidebar'],
        ['view.searchFiles', 'Search Across Files'], ['view.extensions', 'Extensions'],
        ['view.nowIsland', 'Show Now Island'], ['view.settings', 'Settings'], ['view.profile', 'Profile'],
        ['editor.format', 'Format Document'], ['editor.split', 'Split Editor'],
        ['tab.close', 'Close Tab'], ['tab.closeAll', 'Close All Tabs'], ['view.zenMode', 'Toggle Zen Mode'],
        ['diff.compareWith', 'Compare Active File With...'], ['diff.compareSaved', 'Compare Active File with Saved'],
        ['settings.keybindings', 'Open Keyboard Shortcuts'], ['settings.snippets', 'Configure Snippets'],
        ['settings.json', 'Open Settings (JSON)'], ['settings.workspaceJson', 'Open Workspace Settings (JSON)'],
        ['view.welcome', 'Welcome: Open'], ['share.send', 'Share: Send Files'], ['config.init', 'Initialize .codemini'], ['history.show', 'Show Local History for Active File']
    ];
    const byName = new Map(LIST.map(([id, name]) => [name, id]));
    const api = {
        LIST,
        idFor: name => byName.get(name),
        run(id) {
            const source = root.CodeMiniQuickOpen && root.CodeMiniQuickOpen.commands;
            const command = source && source().find(c => c.id === id);
            if (command) command.run();
            return !!command;
        }
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.CodeMiniCommands = api;
})(typeof window !== 'undefined' ? window : globalThis);
