// Mixlab desktop shell: one window served over a private app:// scheme (needed for ES modules
// and the audio worklet), a preload bridge for reading the rekordbox XML and audio files,
// storage for recorded mixes, and permission for Web MIDI (controller) access.
const { app, BrowserWindow, ipcMain, dialog, session, shell, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const { pathToFileURL } = require('url');

const AUDIO = /\.(mp3|wav|aiff?|flac|m4a|aac|ogg|mp4|alac)$/i;
const ALLOWED = new Set(['midi', 'midiSysex', 'media', 'speaker-selection']);
const ROOT = path.join(__dirname, 'app');
const MIX_ID = /^[a-z0-9-]{6,40}$/;

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const mixDir = id => {
  if (typeof id !== 'string' || !MIX_ID.test(id)) throw new Error('Bad mix id');
  return path.join(app.getPath('userData'), 'mixes', id);
};

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 680,
    backgroundColor: '#0b0c0e', title: 'Mixlab', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadURL('app://mixlab/index.html');
}

app.whenReady().then(() => {
  protocol.handle('app', async req => {
    const u = new URL(req.url);
    const p = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname)));
    if (u.host !== 'mixlab' || !p.startsWith(ROOT + path.sep)) return new Response('Not found', { status: 404 });
    try { if (!(await fs.stat(p)).isFile()) throw 0; } catch { return new Response('Not found', { status: 404 }); }
    return net.fetch(pathToFileURL(p).toString());
  });
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(ALLOWED.has(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => ALLOWED.has(perm));

  ipcMain.handle('pick-xml', async () => {
    const r = await dialog.showOpenDialog({ title: 'Choose your rekordbox XML export', filters: [{ name: 'rekordbox XML', extensions: ['xml'] }], properties: ['openFile'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('read-text', async (e, p) => {
    if (typeof p !== 'string' || !/\.xml$/i.test(p)) throw new Error('Not an XML file');
    return fs.readFile(p, 'utf8');
  });
  ipcMain.handle('read-audio', async (e, p) => {
    if (typeof p !== 'string' || !AUDIO.test(p)) throw new Error('Not an audio file');
    const b = await fs.readFile(p);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  });
  ipcMain.handle('file-time', async (e, p) => {
    try { return (await fs.stat(p)).mtimeMs; } catch { return null; }
  });

  // Recorded mixes: userData/mixes/<id>/mix.json and audio.webm
  ipcMain.handle('mix-save', async (e, id, json, audio) => {
    const d = mixDir(id);
    if (typeof json !== 'string') throw new Error('Bad mix');
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, 'mix.json'), json, 'utf8');
    if (audio) await fs.writeFile(path.join(d, 'audio.webm'), Buffer.from(audio));
    return true;
  });
  ipcMain.handle('mix-load', async (e, id) => {
    const d = mixDir(id);
    const json = await fs.readFile(path.join(d, 'mix.json'), 'utf8');
    let audio = null;
    try { const b = await fs.readFile(path.join(d, 'audio.webm')); audio = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } catch {}
    return { json, audio };
  });
  ipcMain.handle('mix-delete', async (e, id) => { await fs.rm(mixDir(id), { recursive: true, force: true }); return true; });
  ipcMain.handle('mix-export', async (e, id, name) => {
    const src = path.join(mixDir(id), 'audio.webm');
    const safe = String(name || 'Mixlab mix').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
    const r = await dialog.showSaveDialog({ title: 'Save mix audio', defaultPath: path.join(app.getPath('music'), safe + '.webm'), filters: [{ name: 'WebM audio', extensions: ['webm'] }] });
    if (r.canceled || !r.filePath) return false;
    await fs.copyFile(src, r.filePath);
    return true;
  });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
