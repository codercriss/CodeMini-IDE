// Screening off the main thread. One file per message; guard.js stops the worker if a file takes too long.
importScripts('guard-scan.js');
self.onmessage = (e) => {
    const { id, file, levels } = e.data;
    self.postMessage({ id, result: self.CodeMiniGuardScan.scanFile(file, levels) });
};
