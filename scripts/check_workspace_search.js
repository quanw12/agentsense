// Portable renderer fixture inside Electron; no native terminal or actual workspace.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agentsense-search-ui-'));
app.setPath('userData', profile);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: true, width: 1000, height: 900,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true } });
  try {
    await win.loadFile(path.join(__dirname, 'check_workspace_search.html'));
    const checks = await win.webContents.executeJavaScript('window.run_workspace_search_checks()');
    for (const check of checks) console.log('PASS', check);
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
