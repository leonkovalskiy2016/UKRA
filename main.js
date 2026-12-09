const { app, BrowserWindow, ipcMain, dialog, shell, session } = require('electron');
const path = require('path');
const fs = require('fs/promises');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (error) {
  console.warn('Automatic updates are unavailable in this development run:', error.message);
}

let mainWindow;
let mutationQueue = Promise.resolve();
let updateState = { state: 'idle', version: app.getVersion(), progress: 0 };
let updateCheckTimer = null;
let updatePromptOpen = false;

function sendUpdateState(nextState) {
  updateState = { ...updateState, ...nextState };
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('updates:status', updateState);
  }
  return updateState;
}

async function checkForUpdates(manual = false) {
  if (process.platform !== 'win32') {
    return sendUpdateState({ state: 'manual-only', message: 'На macOS оновлення поки встановлюються вручну.' });
  }
  if (!app.isPackaged || !autoUpdater) {
    return sendUpdateState({ state: 'development', message: 'Автооновлення працює у встановленій Windows-версії.' });
  }
  try {
    if (manual) sendUpdateState({ state: 'checking', message: 'Перевіряємо оновлення…' });
    await autoUpdater.checkForUpdates();
    return updateState;
  } catch (error) {
    console.error('Update check failed:', error);
    return sendUpdateState({ state: 'error', message: 'Не вдалося перевірити оновлення.' });
  }
}

function installDownloadedUpdate() {
  if (!autoUpdater || updateState.state !== 'downloaded') return false;
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
  return true;
}

function setupAutoUpdater() {
  if (process.platform !== 'win32' || !app.isPackaged || !autoUpdater) {
    sendUpdateState({
      state: process.platform === 'win32' ? 'development' : 'manual-only',
      message: process.platform === 'win32' ? 'Автооновлення працює у встановленій версії.' : 'На macOS оновлення поки встановлюються вручну.'
    });
    return;
  }

  const prereleaseChannel = app.getVersion().match(/-([a-z]+)(?:\.|$)/i)?.[1];
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = Boolean(prereleaseChannel);

  autoUpdater.on('checking-for-update', () => sendUpdateState({ state: 'checking', message: 'Перевіряємо оновлення…' }));
  autoUpdater.on('update-available', info => sendUpdateState({ state: 'available', version: info.version, progress: 0, message: `Завантажуємо UKRA ${info.version}…` }));
  autoUpdater.on('update-not-available', info => sendUpdateState({ state: 'not-available', version: info.version || app.getVersion(), progress: 0, message: 'У вас найновіша версія.' }));
  autoUpdater.on('download-progress', progress => sendUpdateState({ state: 'downloading', progress: Math.max(0, Math.min(100, Math.round(progress.percent || 0))), message: `Завантаження: ${Math.round(progress.percent || 0)}%` }));
  autoUpdater.on('error', error => {
    console.error('Automatic update failed:', error);
    sendUpdateState({ state: 'error', message: 'Автооновлення тимчасово недоступне.' });
  });
  autoUpdater.on('update-downloaded', async info => {
    sendUpdateState({ state: 'downloaded', version: info.version, progress: 100, message: `UKRA ${info.version} готова до встановлення.` });
    if (updatePromptOpen || !mainWindow || mainWindow.isDestroyed()) return;
    updatePromptOpen = true;
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Оновлення UKRA готове',
      message: `UKRA ${info.version} вже завантажена.`,
      detail: 'Перезапустити програму зараз? Стара встановлена версія буде автоматично замінена новою.',
      buttons: ['Перезапустити зараз', 'Пізніше'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    });
    updatePromptOpen = false;
    if (result.response === 0) installDownloadedUpdate();
  });

  const startChecks = () => {
    sendUpdateState({ state: 'idle', version: app.getVersion(), progress: 0, message: `Версія ${app.getVersion()}` });
    setTimeout(() => checkForUpdates(false), 5000);
    updateCheckTimer = setInterval(() => checkForUpdates(false), 6 * 60 * 60 * 1000);
  };
  if (mainWindow.webContents.isLoading()) mainWindow.webContents.once('did-finish-load', startChecks);
  else startChecks();
}

function storePath() {
  return path.join(app.getPath('userData'), 'projects.json');
}

async function readProjects() {
  try {
    const raw = await fs.readFile(storePath(), 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(error);
    return [];
  }
}

async function writeProjects(projects) {
  const target = storePath();
  const temporary = `${target}.${process.pid}.tmp`;
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(temporary, JSON.stringify(projects, null, 2), 'utf8');
  try {
    await fs.rename(temporary, target);
  } catch (error) {
    if (!['EEXIST', 'EPERM', 'EACCES'].includes(error.code)) {
      await fs.unlink(temporary).catch(() => {});
      throw error;
    }
    await fs.writeFile(target, JSON.stringify(projects, null, 2), 'utf8');
    await fs.unlink(temporary).catch(() => {});
  }
  return projects;
}

function mutateProjects(mutator) {
  const operation = mutationQueue.then(async () => {
    const projects = await readProjects();
    const result = await mutator(projects);
    await writeProjects(projects);
    return result;
  });
  mutationQueue = operation.catch(() => {});
  return operation;
}

function cleanProjectName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 80) || 'Без назви';
}

function projectNameKey(value) {
  return cleanProjectName(value).normalize('NFKC').toLocaleLowerCase('uk-UA');
}

function uniqueNameAgainstKeys(value, usedKeys) {
  const base = cleanProjectName(value);
  if (!usedKeys.has(projectNameKey(base))) return base;
  const root = base.replace(/\s+\(\d+\)$/u, '').trim() || base;
  for (let index = 2; index < 10000; index += 1) {
    const suffix = ` (${index})`;
    const candidate = root.slice(0, 80 - suffix.length) + suffix;
    if (!usedKeys.has(projectNameKey(candidate))) return candidate;
  }
  return `${Date.now()}`;
}

function uniqueProjectName(projects, value, excludeId = null) {
  const hasExclude = excludeId !== null && excludeId !== undefined;
  const usedKeys = new Set(projects
    .filter(project => !hasExclude || String(project.id) !== String(excludeId))
    .map(project => projectNameKey(project.name)));
  return uniqueNameAgainstKeys(value, usedKeys);
}

function ensureUniqueProjectNames(projects) {
  const usedKeys = new Set();
  projects.forEach(project => {
    project.name = uniqueNameAgainstKeys(project.name, usedKeys);
    usedKeys.add(projectNameKey(project.name));
  });
  return projects;
}

function normalizeImportedProject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const supportedTypes = ['code', 'sheet', 'document', 'board', 'canvas'];
  const type = supportedTypes.includes(value.type) ? value.type : null;
  if (!type) return null;
  const project = { ...value, name: cleanProjectName(value.name || 'Imported project'), type };
  if (type === 'code') {
    if (!Array.isArray(value.files) || !value.files.length) return null;
    project.language = typeof value.language === 'string' ? value.language : 'javascript';
    project.files = value.files.slice(0, 200).map(file => ({
      name: String(file?.name || 'untitled.txt').slice(0, 120),
      content: String(file?.content || '').slice(0, 5 * 1024 * 1024),
      language: typeof file?.language === 'string' ? file.language : project.language
    }));
  } else if (type === 'sheet') {
    project.cells = value.cells && typeof value.cells === 'object' && !Array.isArray(value.cells) ? value.cells : {};
    project.styles = value.styles && typeof value.styles === 'object' && !Array.isArray(value.styles) ? value.styles : {};
  } else if (type === 'document') {
    project.content = typeof value.content === 'string' ? value.content.slice(0, 5 * 1024 * 1024) : '<p><br></p>';
  } else if (type === 'board') {
    const columns = Array.isArray(value.columns) ? value.columns.slice(0, 20) : [];
    project.columns = columns.map((column, columnIndex) => ({
      id: String(column?.id || `column-${columnIndex}-${Date.now()}`),
      title: String(column?.title || 'Column').slice(0, 80),
      cards: (Array.isArray(column?.cards) ? column.cards : []).slice(0, 1000).map((card, cardIndex) => ({
        id: String(card?.id || `task-${cardIndex}-${Date.now()}`),
        title: String(card?.title || 'Task').slice(0, 100),
        details: String(card?.details || '').slice(0, 600),
        priority: ['low', 'medium', 'high'].includes(card?.priority) ? card.priority : 'medium',
        due: /^\d{4}-\d{2}-\d{2}$/.test(String(card?.due || '')) ? String(card.due) : ''
      }))
    }));
    if (!project.columns.length) project.columns = [
      { id: `todo-${Date.now()}`, title: 'To do', cards: [] },
      { id: `doing-${Date.now()}`, title: 'In progress', cards: [] },
      { id: `done-${Date.now()}`, title: 'Done', cards: [] }
    ];
  } else if (type === 'canvas') {
    project.artboard = {
      width: 1200,
      height: 750,
      background: /^#[0-9a-f]{6}$/i.test(String(value.artboard?.background || '')) ? String(value.artboard.background) : '#ffffff'
    };
    project.objects = (Array.isArray(value.objects) ? value.objects : []).slice(0, 1000).map((object, objectIndex) => ({
      id: String(object?.id || `object-${objectIndex}-${Date.now()}`),
      type: ['text', 'rect', 'ellipse', 'image', 'path'].includes(object?.type) ? object.type : 'rect',
      name: String(object?.name || object?.type || 'Layer').slice(0, 80),
      x: Math.min(1200, Math.max(-1200, Number(object?.x) || 0)),
      y: Math.min(750, Math.max(-750, Number(object?.y) || 0)),
      width: Math.min(2400, Math.max(10, Number(object?.width) || 100)),
      height: Math.min(1500, Math.max(10, Number(object?.height) || 100)),
      fill: /^#[0-9a-f]{6}$/i.test(String(object?.fill || '')) ? String(object.fill) : '#b7ff39',
      stroke: /^#[0-9a-f]{6}$/i.test(String(object?.stroke || '')) ? String(object.stroke) : '#151516',
      strokeWidth: Math.min(30, Math.max(0, Number(object?.strokeWidth) || 0)),
      opacity: Number.isFinite(Number(object?.opacity)) ? Math.min(1, Math.max(0, Number(object.opacity))) : 1,
      text: String(object?.text || '').slice(0, 10000),
      fontSize: Math.min(200, Math.max(8, Number(object?.fontSize) || 32)),
      fontFamily: ['Inter, sans-serif', 'Georgia, serif', 'Consolas, monospace'].includes(object?.fontFamily) ? object.fontFamily : 'Inter, sans-serif',
      src: typeof object?.src === 'string' && /^data:image\/(png|jpeg|webp);base64,/i.test(object.src) && object.src.length < 12 * 1024 * 1024 ? object.src : '',
      points: (Array.isArray(object?.points) ? object.points : []).slice(0, 10000).map(point => ({ x: Math.min(1, Math.max(0, Number(point?.x) || 0)), y: Math.min(1, Math.max(0, Number(point?.y) || 0)) })),
      pathTool: object?.pathTool === 'eraser' ? 'eraser' : 'pen'
    }));
    const strokes = Array.isArray(value.strokes) ? value.strokes.slice(0, 5000) : [];
    project.strokes = strokes.map(stroke => ({
      id: String(stroke?.id || `stroke-${Date.now()}-${Math.random()}`),
      tool: stroke?.tool === 'eraser' ? 'eraser' : 'pen',
      color: /^#[0-9a-f]{6}$/i.test(String(stroke?.color || '')) ? String(stroke.color) : '#111111',
      size: Math.min(60, Math.max(1, Number(stroke?.size) || 5)),
      points: (Array.isArray(stroke?.points) ? stroke.points : []).slice(0, 10000).map(point => ({ x: Math.min(1, Math.max(0, Number(point?.x) || 0)), y: Math.min(1, Math.max(0, Number(point?.y) || 0)) }))
    }));
  }
  return project;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#0b0b0d',
    title: 'UKRA',
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#7f7f86',
      height: 48
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile('index.html');
  mainWindow.once('ready-to-show', () => mainWindow.show());
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    return permission === 'media' && requestingOrigin.startsWith('file://');
  });
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const trusted = webContents === mainWindow?.webContents && webContents.getURL().startsWith('file://');
    callback(permission === 'media' && trusted);
  });
  ipcMain.handle('projects:list', () => mutateProjects(async projects => ensureUniqueProjectNames(projects)));
  ipcMain.handle('projects:save', (_event, project) => mutateProjects(async projects => {
    const now = new Date().toISOString();
    const next = { ...project, name: uniqueProjectName(projects, project?.name, project?.id), updatedAt: now };
    const index = projects.findIndex(item => item.id === next.id);
    if (index >= 0) projects[index] = next;
    else projects.unshift({ ...next, createdAt: next.createdAt || now });
    return next;
  }));
  ipcMain.handle('projects:delete', (_event, id) => mutateProjects(async projects => {
    const index = projects.findIndex(project => project.id === id);
    if (index >= 0) projects.splice(index, 1);
    return projects;
  }));
  ipcMain.handle('projects:export', async (_event, project) => {
    const safeName = project.name.replace(/[<>:"/\\|?*]/g, '-');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export UKRA project',
      defaultPath: `${safeName}.ukra`,
      filters: [{ name: 'UKRA Project', extensions: ['ukra'] }]
    });
    if (result.canceled || !result.filePath) return false;
    await fs.writeFile(result.filePath, JSON.stringify(project, null, 2), 'utf8');
    return true;
  });
  ipcMain.handle('projects:import', async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Import UKRA project',
        properties: ['openFile'],
        filters: [{ name: 'UKRA Project', extensions: ['ukra', 'json'] }]
      });
      if (result.canceled || !result.filePaths[0]) return null;
      const stats = await fs.stat(result.filePaths[0]);
      if (!stats.isFile() || stats.size > 20 * 1024 * 1024) return null;
      const imported = normalizeImportedProject(JSON.parse(await fs.readFile(result.filePaths[0], 'utf8')));
      if (!imported) return null;
      imported.id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      imported.name = `${imported.name} copy`;
      return imported;
    } catch (error) {
      console.error('Failed to import project:', error);
      return null;
    }
  });
  ipcMain.handle('sheet:exportCsv', async (_event, payload) => {
    if (!payload || typeof payload.name !== 'string' || typeof payload.csv !== 'string') return false;

    const safeName = payload.name
      .trim()
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
      .replace(/[. ]+$/g, '')
      .slice(0, 120) || 'UKRA Sheet';
    const defaultName = safeName.toLowerCase().endsWith('.csv') ? safeName : `${safeName}.csv`;

    try {
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Export UKRA Sheet as CSV',
        defaultPath: defaultName,
        filters: [{ name: 'CSV file', extensions: ['csv'] }]
      });
      if (result.canceled || !result.filePath) return false;
      await fs.writeFile(result.filePath, `\uFEFF${payload.csv}`, 'utf8');
      return true;
    } catch (error) {
      console.error('Failed to export CSV:', error);
      return false;
    }
  });
  ipcMain.handle('sheet:importCsv', async () => {
    const maxBytes = 5 * 1024 * 1024;

    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Import data into UKRA Sheet',
        properties: ['openFile'],
        filters: [
          { name: 'Delimited text', extensions: ['csv', 'tsv', 'txt'] },
          { name: 'CSV file', extensions: ['csv'] }
        ]
      });
      if (result.canceled || !result.filePaths[0]) return null;

      const filePath = result.filePaths[0];
      const stats = await fs.stat(filePath);
      if (!stats.isFile() || stats.size > maxBytes) return null;

      const text = await fs.readFile(filePath, 'utf8');
      return text.startsWith('\uFEFF') ? text.slice(1) : text;
    } catch (error) {
      console.error('Failed to import CSV:', error);
      return null;
    }
  });
  ipcMain.handle('document:export', async (_event, payload) => {
    if (!payload || typeof payload.name !== 'string' || !['txt', 'html'].includes(payload.format) || typeof payload.content !== 'string') return false;
    if (Buffer.byteLength(payload.content, 'utf8') > 5 * 1024 * 1024) return false;
    const safeName = payload.name.trim().replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-').replace(/[. ]+$/g, '').slice(0, 120) || 'UKRA Document';
    const extension = payload.format;
    const result = await dialog.showSaveDialog(mainWindow, {
      title: `Export UKRA Document as ${extension.toUpperCase()}`,
      defaultPath: `${safeName}.${extension}`,
      filters: [{ name: extension === 'html' ? 'HTML document' : 'Text document', extensions: [extension] }]
    });
    if (result.canceled || !result.filePath) return false;
    const title = safeName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const output = extension === 'html'
      ? `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${title}</title><style>body{max-width:760px;margin:60px auto;padding:0 24px;font:17px/1.7 Georgia,serif;color:#171719}h1,h2{font-family:system-ui,sans-serif}blockquote{border-left:3px solid #8b6cff;padding-left:16px;color:#666}</style></head><body>${payload.content}</body></html>`
      : payload.content;
    await fs.writeFile(result.filePath, `\uFEFF${output}`, 'utf8');
    return true;
  });
  ipcMain.handle('canvas:exportPng', async (_event, payload) => {
    if (!payload || typeof payload.name !== 'string' || typeof payload.dataUrl !== 'string' || !payload.dataUrl.startsWith('data:image/png;base64,')) return false;
    const base64 = payload.dataUrl.slice('data:image/png;base64,'.length);
    if (base64.length > 28 * 1024 * 1024) return false;
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length < 8 || bytes.length > 20 * 1024 * 1024 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return false;
    const safeName = payload.name.trim().replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-').replace(/[. ]+$/g, '').slice(0, 120) || 'UKRA Canvas';
    const result = await dialog.showSaveDialog(mainWindow, { title: 'Export UKRA Canvas', defaultPath: `${safeName}.png`, filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (result.canceled || !result.filePath) return false;
    await fs.writeFile(result.filePath, bytes);
    return true;
  });
  ipcMain.handle('design:importImage', async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, { title: 'Add image to UKRA Design', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
      if (result.canceled || !result.filePaths[0]) return null;
      const filePath = result.filePaths[0];
      const stats = await fs.stat(filePath);
      if (!stats.isFile() || stats.size > 8 * 1024 * 1024) return null;
      const extension = path.extname(filePath).toLowerCase();
      const mime = extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : 'image/jpeg';
      const data = await fs.readFile(filePath);
      return { dataUrl: `data:${mime};base64,${data.toString('base64')}`, name: path.basename(filePath, extension).slice(0, 80) };
    } catch (error) {
      console.error('Failed to import design image:', error);
      return null;
    }
  });
  ipcMain.handle('app:focus', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.show();
    mainWindow?.focus();
    mainWindow?.webContents.focus();
    return true;
  });
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('updates:status', () => updateState);
  ipcMain.handle('updates:check', () => checkForUpdates(true));
  ipcMain.handle('updates:install', () => installDownloadedUpdate());
  ipcMain.handle('app:openDataFolder', () => shell.openPath(path.dirname(storePath())));
  createWindow();
  setupAutoUpdater();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (updateCheckTimer) clearInterval(updateCheckTimer);
});
