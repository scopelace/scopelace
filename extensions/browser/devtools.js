/* global chrome -- the browser extension API */
// Adds the "ScopeLace" tab to the browser's developer tools.
chrome.devtools.panels.create('ScopeLace', 'icons/icon-48.png', 'panel.html');
