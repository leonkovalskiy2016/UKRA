const languages = {
  javascript: { label: 'JavaScript', ext: 'js', file: 'main.js', template: "// Вітаємо в UKRA\nfunction hello(name) {\n  return `Привіт, ${name}!`;\n}\n\nconsole.log(hello('світе'));\n" },
  typescript: { label: 'TypeScript', ext: 'ts', file: 'main.ts', template: "// Вітаємо в UKRA\nfunction hello(name: string): string {\n  return `Привіт, ${name}!`;\n}\n\nconsole.log(hello('світе'));\n" },
  python: { label: 'Python', ext: 'py', file: 'main.py', template: "# Вітаємо в UKRA\ndef hello(name):\n    return f'Привіт, {name}!'\n\nprint(hello('світе'))\n" },
  html: { label: 'HTML', ext: 'html', file: 'index.html', template: "<!doctype html>\n<html lang=\"uk\">\n  <head>\n    <meta charset=\"UTF-8\">\n    <title>Мій проєкт</title>\n  </head>\n  <body>\n    <h1>Привіт, світе!</h1>\n  </body>\n</html>\n" },
  css: { label: 'CSS', ext: 'css', file: 'styles.css', template: "/* Вітаємо в UKRA */\n:root {\n  color-scheme: dark;\n}\n\nbody {\n  font-family: sans-serif;\n}\n" },
  cpp: { label: 'C++', ext: 'cpp', file: 'main.cpp', template: "#include <iostream>\n\nint main() {\n  std::cout << \"Привіт, світе!\" << std::endl;\n  return 0;\n}\n" },
  csharp: { label: 'C#', ext: 'cs', file: 'Program.cs', template: "using System;\n\nclass Program {\n  static void Main() {\n    Console.WriteLine(\"Привіт, світе!\");\n  }\n}\n" },
  java: { label: 'Java', ext: 'java', file: 'Main.java', template: "public class Main {\n  public static void main(String[] args) {\n    System.out.println(\"Привіт, світе!\");\n  }\n}\n" },
  go: { label: 'Go', ext: 'go', file: 'main.go', template: "package main\n\nimport \"fmt\"\n\nfunc main() {\n  fmt.Println(\"Привіт, світе!\")\n}\n" },
  rust: { label: 'Rust', ext: 'rs', file: 'main.rs', template: "fn main() {\n    println!(\"Привіт, світе!\");\n}\n" },
  lua: { label: 'Lua', ext: 'lua', file: 'main.lua', template: "-- Вітаємо в UKRA\nprint('Привіт, світе!')\n" }
};

const projectTypes = {
  code: { icon: '&lt;/&gt;', label: 'Code project' },
  sheet: { icon: '▦', label: 'UKRA Sheet' },
  document: { icon: 'Aa', label: 'Document' },
  board: { icon: '✓', label: 'Task board' },
  canvas: { icon: '✦', label: 'Design' }
};

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = {
  projects: [], activeProject: null, activeFile: 0, filter: 'all', query: '', sort: 'recent',
  modalType: 'code', selectedCell: null, saveTimer: null, openMenuId: null,
  pendingDelete: null, renameTarget: null, sheetUndo: [], sheetRedo: [],
  worker: null, workerTimer: null, workerLines: 0, workerBytes: 0, workerLineOffset: 0,
  taskEditing: null, dragTask: null,
  selectedObjectId: null, designInteraction: null, designZoom: .75, designAutoFit: true, designResizeObserver: null, designUndo: [], designRedo: []
};

const SETTINGS_KEY = 'ukra-settings-v1';
const defaultSettings = Object.freeze({
  design: 'standard',
  theme: 'system',
  accent: 'lime',
  compact: false,
  animations: true,
  autosave: true
});

function loadSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    const settings = { ...defaultSettings, ...stored };
    if (!['standard', 'native'].includes(settings.design)) settings.design = defaultSettings.design;
    if (!['system', 'dark', 'light'].includes(settings.theme)) settings.theme = defaultSettings.theme;
    if (!['lime', 'blue', 'pink'].includes(settings.accent)) settings.accent = defaultSettings.accent;
    return settings;
  } catch {
    return { ...defaultSettings };
  }
}

let appSettings = loadSettings();
const systemThemeQuery = window.matchMedia('(prefers-color-scheme: light)');
let updateReady = false;
let currentAppVersion = '';

function id() { return `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
function escapeHtml(value = '') { return String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' })[char]); }
function cleanProjectName(value) { return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 80); }
function projectNameKey(value) { return cleanProjectName(value).normalize('NFKC').toLocaleLowerCase('uk-UA'); }
function projectNameExists(value, excludeId = null) {
  const key = projectNameKey(value);
  return Boolean(key) && state.projects.some(project => String(project.id) !== String(excludeId) && projectNameKey(project.name) === key);
}
function availableProjectName(value, excludeId = null) {
  const base = cleanProjectName(value) || 'Без назви';
  if (!projectNameExists(base, excludeId)) return base;
  const root = base.replace(/\s+\(\d+\)$/u, '').trim() || base;
  for (let index = 2; index < 10000; index += 1) {
    const suffix = ` (${index})`;
    const candidate = root.slice(0, 80 - suffix.length) + suffix;
    if (!projectNameExists(candidate, excludeId)) return candidate;
  }
  return `${Date.now()}`;
}
function normalizeFileName(value) { return String(value).replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-').trim().slice(0, 80); }
function languageForFile(name, fallback = 'javascript') {
  const extension = name.includes('.') ? name.split('.').pop().toLocaleLowerCase() : '';
  return Object.entries(languages).find(([, info]) => info.ext === extension)?.[0] || fallback;
}
function fileNameExists(name, excludeIndex = -1) {
  return (state.activeProject?.files || []).some((file, index) => index !== excludeIndex && file.name.toLocaleLowerCase() === name.toLocaleLowerCase());
}
function uniqueCopyName(name) {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  let candidate = `${base}-copy${extension}`, counter = 2;
  while (fileNameExists(candidate)) candidate = `${base}-copy-${counter++}${extension}`;
  return candidate;
}
function relativeDate(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60000) return 'щойно';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} хв тому`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} год тому`;
  return new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short' }).format(new Date(iso));
}

function showToast(message) {
  $('#toast p').textContent = message;
  $('#toast').classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => $('#toast').classList.remove('show'), 1900);
}

function settingsUseLightTheme() {
  return appSettings.theme === 'light' || (appSettings.theme === 'system' && systemThemeQuery.matches);
}

function syncSettingsControls() {
  const theme = $('#settingsTheme');
  if (!theme) return;
  theme.value = appSettings.theme;
  $('#settingsCompact').checked = appSettings.compact;
  $('#settingsAnimations').checked = appSettings.animations;
  $('#settingsAutosave').checked = appSettings.autosave;
  $$('.design-choice').forEach(button => button.classList.toggle('selected', button.dataset.uiDesign === appSettings.design));
  $$('.accent-choices button').forEach(button => {
    const selected = button.dataset.accent === appSettings.accent;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-checked', String(selected));
    button.setAttribute('role', 'radio');
  });
}

function applySettings({ persist = true } = {}) {
  const light = settingsUseLightTheme();
  document.body.classList.toggle('light', light);
  document.body.classList.toggle('ui-native', appSettings.design === 'native');
  document.body.classList.toggle('compact-ui', appSettings.compact);
  document.body.classList.toggle('reduce-motion', !appSettings.animations);
  document.body.dataset.accent = appSettings.accent;
  $('#themeToggle').setAttribute('aria-checked', String(light));
  $('#themeToggle').title = appSettings.theme === 'system' ? 'Системна тема' : light ? 'Світла тема' : 'Темна тема';
  if (!appSettings.autosave) {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
  }
  if (persist) localStorage.setItem(SETTINGS_KEY, JSON.stringify(appSettings));
  syncSettingsControls();
  const homeOpen = $('#homeView')?.classList.contains('active');
  if (homeOpen) $('main').style.height = `calc(100vh - ${$('.topbar').offsetHeight}px)`;
}

function setTheme(light) {
  appSettings.theme = light ? 'light' : 'dark';
  applySettings();
}

function setSetting(key, value) {
  appSettings = { ...appSettings, [key]: value };
  applySettings();
}

function applyUpdateStatus(status = {}) {
  const text = $('#updateStatusText');
  const button = $('#checkUpdatesButton');
  const track = $('#updateProgressTrack');
  const bar = $('#updateProgressBar');
  if (!text || !button || !track || !bar) return;
  const messages = {
    idle: currentAppVersion ? `Встановлено версію ${currentAppVersion}.` : 'Автоматичні оновлення увімкнено.',
    checking: 'Перевіряємо наявність нової версії…',
    available: status.version ? `Знайдено UKRA ${status.version}. Завантаження почалося.` : 'Знайдено нову версію.',
    downloading: status.message || `Завантаження: ${status.progress || 0}%`,
    downloaded: status.version ? `UKRA ${status.version} готова. Перезапустіть програму.` : 'Оновлення готове до встановлення.',
    'not-available': 'У вас найновіша версія.',
    error: status.message || 'Не вдалося перевірити оновлення.',
    development: status.message || 'Автооновлення працює у встановленій Windows-версії.',
    'manual-only': status.message || 'Для цієї системи оновлення встановлюються вручну.'
  };
  text.textContent = status.message || messages[status.state] || messages.idle;
  updateReady = status.state === 'downloaded';
  const busy = ['checking', 'available', 'downloading'].includes(status.state);
  button.disabled = busy || ['development', 'manual-only'].includes(status.state);
  button.textContent = updateReady ? 'Перезапустити' : status.state === 'downloading' ? `${status.progress || 0}%` : status.state === 'manual-only' ? 'Вручну' : 'Перевірити';
  button.classList.toggle('update-ready', updateReady);
  const showProgress = ['available', 'downloading'].includes(status.state);
  track.hidden = !showProgress;
  bar.style.width = `${showProgress ? Math.max(2, Number(status.progress) || 2) : 0}%`;
}

async function initUpdateUI() {
  if (!window.ukra?.getAppVersion) return;
  currentAppVersion = await window.ukra.getAppVersion();
  $('#appVersionLabel').textContent = `v${currentAppVersion}`;
  window.ukra.onUpdateStatus(applyUpdateStatus);
  applyUpdateStatus(await window.ukra.getUpdateStatus());
}

function showView(viewId) {
  $$('.view').forEach(view => view.classList.toggle('active', view.id === viewId));
  const home = viewId === 'homeView';
  $('.topbar').style.display = home ? '' : 'none';
  $('main').style.height = home ? `calc(100vh - ${$('.topbar').offsetHeight}px)` : '100vh';
  if (viewId !== 'codeView') stopCodeWorker();
}

function syncProjectFilters() {
  $$('.filter').forEach(button => button.classList.toggle('active', button.dataset.filter === state.filter));
  $$('[data-native-filter]').forEach(button => button.classList.toggle('active', button.dataset.nativeFilter === state.filter));
}

function renderProjects() {
  syncProjectFilters();
  const query = state.query.trim().toLocaleLowerCase('uk');
  const visible = state.projects
    .filter(project => state.filter === 'all' || project.type === state.filter)
    .filter(project => !query || String(project.name).toLocaleLowerCase('uk').includes(query))
    .sort((a, b) => {
      const pinned = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinned) return pinned;
      if (state.sort === 'name') return a.name.localeCompare(b.name, 'uk');
      if (state.sort === 'type') return a.type.localeCompare(b.type) || a.name.localeCompare(b.name, 'uk');
      return new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt);
    });
  const pinnedCount = state.projects.filter(project => project.pinned).length;
  $('#projectCount').textContent = `${state.projects.length} ${state.projects.length === 1 ? 'проєкт' : 'проєктів'}${pinnedCount ? ` · ${pinnedCount} закріплено` : ''}`;
  $('#projectGrid').innerHTML = visible.map(project => `
    <article class="project-card ${state.openMenuId === project.id ? 'menu-open' : ''}" data-id="${escapeHtml(String(project.id))}">
      <div class="card-icon ${project.type}">${projectTypes[project.type]?.icon || '◇'}</div>
      <button class="pin-button ${project.pinned ? 'active' : ''}" data-action="pin" data-project="${escapeHtml(String(project.id))}" title="${project.pinned ? 'Відкріпити' : 'Закріпити'}">${project.pinned ? '★' : '☆'}</button>
      <button class="card-menu" data-menu="${escapeHtml(String(project.id))}" title="Дії">···</button>
      <div class="card-actions">
        <button data-action="rename" data-project="${escapeHtml(String(project.id))}">✎ Перейменувати</button>
        <button data-action="duplicate" data-project="${escapeHtml(String(project.id))}">⧉ Дублювати</button>
        <button class="danger" data-action="delete" data-project="${escapeHtml(String(project.id))}">⌫ Видалити</button>
      </div>
      <h3>${escapeHtml(project.name)}</h3>
      <p>${project.type === 'code' ? escapeHtml(languages[project.language]?.label || 'Code') : escapeHtml(projectTypes[project.type]?.label || project.type)} · ${relativeDate(project.updatedAt || project.createdAt)}</p>
    </article>`).join('');
  $('#emptyState').classList.toggle('hidden', visible.length > 0);
  $('#emptyState h3').textContent = query && !visible.length ? 'Нічого не знайдено' : 'Тут з’являться ваші ідеї';
  $('#emptyState p').textContent = query && !visible.length ? 'Спробуйте іншу назву або фільтр.' : 'Створіть код, таблицю, документ, дошку або Canvas.';
}

function closeProjectMenu() {
  state.openMenuId = null;
  $$('.project-card.menu-open').forEach(card => card.classList.remove('menu-open'));
}

function syncModalState() {
  document.body.classList.toggle('modal-open', $$('.modal-backdrop.open').length > 0);
}

async function openModal() {
  await window.ukra.focusWindow();
  window.focus();
  $('#createModal').inert = false;
  $('#createModal').classList.add('open');
  $('#createModal').setAttribute('aria-hidden', 'false');
  $('#projectNameInput').value = '';
  syncModalState();
  const focusNameInput = () => $('#projectNameInput').focus({ preventScroll: true });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    focusNameInput();
  }));
  setTimeout(focusNameInput, 160);
}
function closeModal() {
  $('#createModal').classList.remove('open');
  $('#createModal').setAttribute('aria-hidden', 'true');
  $('#createModal').inert = true;
  syncModalState();
}

function openSettingsModal() {
  closeProjectMenu();
  syncSettingsControls();
  $('#settingsModal').inert = false;
  $('#settingsModal').classList.add('open');
  $('#settingsModal').setAttribute('aria-hidden', 'false');
  syncModalState();
  requestAnimationFrame(() => $('#closeSettingsButton').focus({ preventScroll: true }));
}

function closeSettingsModal() {
  $('#settingsModal').classList.remove('open');
  $('#settingsModal').setAttribute('aria-hidden', 'true');
  $('#settingsModal').inert = true;
  syncModalState();
}

function resetSettings() {
  appSettings = { ...defaultSettings };
  applySettings();
  showToast('Налаштування скинуто');
}

function openDeleteModal(target, kind = 'project', index = null) {
  closeProjectMenu();
  state.pendingDelete = kind === 'project' ? { kind, id: target.id } : { kind, index };
  $('#deleteModalTitle').textContent = kind === 'project' ? 'Видалити проєкт?' : 'Видалити файл?';
  $('#deleteDescription').textContent = kind === 'project'
    ? `Проєкт «${target.name}» буде видалено з цього комп’ютера. Цю дію неможливо скасувати.`
    : `Файл «${target.name}» буде видалено з проєкту. Цю дію неможливо скасувати.`;
  $('#deleteModal').inert = false;
  $('#deleteModal').classList.add('open');
  $('#deleteModal').setAttribute('aria-hidden', 'false');
  syncModalState();
  requestAnimationFrame(() => $('#cancelDeleteButton').focus({ preventScroll: true }));
}
function closeDeleteModal() {
  state.pendingDelete = null;
  $('#deleteModal').classList.remove('open');
  $('#deleteModal').setAttribute('aria-hidden', 'true');
  $('#deleteModal').inert = true;
  syncModalState();
}
function openRenameModal(target) {
  closeProjectMenu();
  state.renameTarget = target;
  const fileMode = target.kind === 'file' || target.kind === 'new-file';
  const columnMode = target.kind === 'column' || target.kind === 'new-column';
  $('#renameModalTitle').textContent = target.kind === 'new-file' ? 'Новий файл' : target.kind === 'new-column' ? 'Нова колонка' : fileMode ? 'Назва файлу' : columnMode ? 'Назва колонки' : 'Назва проєкту';
  $('#renameModalCopy').textContent = target.kind === 'new-file' ? 'Створіть чистий файл у поточному проєкті.' : target.kind === 'new-column' ? 'Додайте новий етап роботи.' : 'Зміна застосовується одразу та зберігається локально.';
  $('#renameInputLabel').textContent = fileMode ? 'Назва з розширенням' : columnMode ? 'Назва колонки' : 'Назва проєкту';
  $('#renameInput').value = target.value || '';
  $('#renameModal').inert = false;
  $('#renameModal').classList.add('open');
  $('#renameModal').setAttribute('aria-hidden', 'false');
  syncModalState();
  requestAnimationFrame(() => { $('#renameInput').focus({ preventScroll: true }); $('#renameInput').select(); });
}
function closeRenameModal() {
  state.renameTarget = null;
  $('#renameModal').classList.remove('open');
  $('#renameModal').setAttribute('aria-hidden', 'true');
  $('#renameModal').inert = true;
  syncModalState();
}
async function confirmRename() {
  const target = state.renameTarget;
  const fileMode = target?.kind === 'file' || target?.kind === 'new-file';
  const value = fileMode ? normalizeFileName($('#renameInput').value) : target?.kind === 'project' ? cleanProjectName($('#renameInput').value) : $('#renameInput').value.trim().slice(0, 80);
  if (!target || !value) { $('#renameInput').focus(); return; }
  if (target.kind === 'project') {
    const project = state.projects.find(item => item.id === target.id);
    if (!project) return closeRenameModal();
    if (projectNameExists(value, project.id)) {
      showToast('Проєкт із такою назвою вже існує');
      $('#renameInput').focus();
      $('#renameInput').select();
      return;
    }
    project.name = value;
    const saved = await window.ukra.saveProject(project);
    state.projects[state.projects.findIndex(item => item.id === target.id)] = saved;
    renderProjects();
    showToast('Проєкт перейменовано');
  } else if (target.kind === 'file') {
    if (fileNameExists(value, target.index)) { showToast('Файл із такою назвою вже існує'); return $('#renameInput').focus(); }
    persistEditorToState();
    state.activeProject.files[target.index].name = value;
    state.activeProject.files[target.index].language = languageForFile(value, state.activeProject.files[target.index].language);
    state.activeFile = target.index;
    loadActiveFile();
    scheduleSave();
    showToast('Файл перейменовано');
  } else if (target.kind === 'new-file') {
    if (fileNameExists(value)) { showToast('Файл із такою назвою вже існує'); return $('#renameInput').focus(); }
    persistEditorToState();
    const language = languageForFile(value, $('#languageSelect').value || state.activeProject.language);
    state.activeProject.files.push({ name: value, content: '', language });
    state.activeFile = state.activeProject.files.length - 1;
    loadActiveFile();
    scheduleSave();
    showToast('Файл створено');
  } else if (target.kind === 'new-column') {
    state.activeProject.columns.push({ id: id(), title: value.slice(0, 80), cards: [] });
    renderBoard(); scheduleSave(); showToast('Колонку додано');
  } else if (target.kind === 'column') {
    const column = state.activeProject.columns.find(item => item.id === target.id);
    if (column) { column.title = value.slice(0, 80); renderBoard(); scheduleSave(); showToast('Колонку перейменовано'); }
  }
  closeRenameModal();
}

async function toggleProjectPin(project) {
  project.pinned = !project.pinned;
  const saved = await window.ukra.saveProject(project);
  state.projects[state.projects.findIndex(item => item.id === project.id)] = saved;
  state.openMenuId = null;
  renderProjects();
  showToast(project.pinned ? 'Проєкт закріплено' : 'Проєкт відкріплено');
}

async function duplicateProject(project) {
  const now = new Date().toISOString();
  const copy = JSON.parse(JSON.stringify(project));
  copy.id = id();
  copy.name = availableProjectName(`${project.name} — копія`);
  copy.pinned = false;
  copy.createdAt = now;
  copy.updatedAt = now;
  const saved = await window.ukra.saveProject(copy);
  state.projects.unshift(saved);
  state.openMenuId = null;
  renderProjects();
  showToast('Копію створено');
}
function selectModalType(type) {
  state.modalType = type;
  $$('.type-option').forEach(option => option.classList.toggle('selected', option.dataset.type === type));
  $('#languageField').style.display = type === 'code' ? '' : 'none';
}

async function createProject() {
  const name = cleanProjectName($('#projectNameInput').value);
  if (!name) { $('#projectNameInput').focus(); $('#projectNameInput').animate([{ transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'none' }], { duration: 220 }); return; }
  if (projectNameExists(name)) {
    showToast('Проєкт із такою назвою вже існує');
    $('#projectNameInput').focus();
    $('#projectNameInput').select();
    return;
  }
  const now = new Date().toISOString();
  let project;
  if (state.modalType === 'code') {
    const language = $('#newProjectLanguage').value;
    const info = languages[language];
    project = { id: id(), name, type: 'code', language, files: [{ name: info.file, content: info.template, language }], createdAt: now, updatedAt: now };
  } else if (state.modalType === 'sheet') {
    project = { id: id(), name, type: 'sheet', cells: {}, styles: {}, createdAt: now, updatedAt: now };
  } else if (state.modalType === 'document') {
    project = { id: id(), name, type: 'document', content: '<p><br></p>', createdAt: now, updatedAt: now };
  } else if (state.modalType === 'board') {
    project = { id: id(), name, type: 'board', columns: [
      { id: id(), title: 'To do', cards: [] }, { id: id(), title: 'In progress', cards: [] }, { id: id(), title: 'Done', cards: [] }
    ], createdAt: now, updatedAt: now };
  } else {
    project = { id: id(), name, type: 'canvas', artboard: { width: 1200, height: 750, background: '#ffffff' }, objects: [], createdAt: now, updatedAt: now };
  }
  project = await window.ukra.saveProject(project);
  state.projects.unshift(project);
  closeModal();
  renderProjects();
  openProject(project);
  showToast('Проєкт створено');
}

function openProject(project) {
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  state.activeProject = JSON.parse(JSON.stringify(project));
  if (project.type === 'code') openCodeProject();
  else if (project.type === 'sheet') openSheetProject();
  else if (project.type === 'document') openDocumentProject();
  else if (project.type === 'board') openBoardProject();
  else if (project.type === 'canvas') openCanvasProject();
  else { showToast('Невідомий тип проєкту'); showView('homeView'); }
}

function openCodeProject() {
  state.activeFile = 0;
  $('#codeProjectName').textContent = state.activeProject.name;
  closeFindPanel();
  closeConsole();
  renderCodeFiles();
  loadActiveFile();
  showView('codeView');
}

function renderCodeFiles() {
  const files = state.activeProject.files || [];
  $('#fileList').innerHTML = files.map((file, index) => `<button class="file-item ${index === state.activeFile ? 'active' : ''}" data-file="${index}">${escapeHtml(file.name)}</button>`).join('');
  $('#fileTabs').innerHTML = files.map((file, index) => `<button class="file-tab ${index === state.activeFile ? 'active' : ''}" data-file="${index}">${escapeHtml(file.name)}</button>`).join('');
}

function loadActiveFile() {
  stopCodeWorker();
  const file = state.activeProject.files[state.activeFile];
  if (!file) return;
  $('#codeEditor').value = file.content;
  $('#languageSelect').value = file.language || state.activeProject.language;
  updateEditorUI();
  renderCodeFiles();
}

function persistEditorToState() {
  const file = state.activeProject?.files?.[state.activeFile];
  if (file) file.content = $('#codeEditor').value;
}

function updateEditorUI() {
  const editor = $('#codeEditor');
  const lines = editor.value.split('\n').length;
  $('#lineNumbers').textContent = Array.from({ length: lines }, (_, index) => index + 1).join('\n');
  $('#codeStats').textContent = `${lines} ${lines === 1 ? 'line' : 'lines'} · ${editor.value.length} chars`;
  const before = editor.value.slice(0, editor.selectionStart).split('\n');
  $('#cursorStatus').textContent = `Ln ${before.length}, Col ${before.at(-1).length + 1}`;
  const lang = $('#languageSelect').value;
  $('#languageStatus').textContent = languages[lang]?.label || lang;
}

function activeProjectNameField(project = state.activeProject) {
  const fields = { sheet: '#sheetProjectName', document: '#documentProjectName', board: '#boardProjectName', canvas: '#canvasProjectName' };
  return fields[project?.type] ? $(fields[project.type]) : null;
}

async function saveActiveProject(message = true) {
  if (!state.activeProject) return;
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  const savingId = state.activeProject.id;
  const nameField = activeProjectNameField();
  let rejectedDuplicateName = false;
  if (nameField) {
    const requestedName = cleanProjectName(nameField.value) || 'Без назви';
    if (projectNameExists(requestedName, savingId)) {
      const storedName = state.projects.find(project => String(project.id) === String(savingId))?.name || state.activeProject.name || 'Без назви';
      nameField.value = storedName;
      state.activeProject.name = storedName;
      rejectedDuplicateName = true;
      showToast('Ця назва вже використовується іншим проєктом');
    } else nameField.value = requestedName;
  }
  if (state.activeProject.type === 'code') persistEditorToState();
  else if (state.activeProject.type === 'sheet') collectSheetData();
  else if (state.activeProject.type === 'document') collectDocumentData();
  else if (state.activeProject.type === 'board') state.activeProject.name = $('#boardProjectName').value.trim() || 'Без назви';
  else if (state.activeProject.type === 'canvas') state.activeProject.name = $('#canvasProjectName').value.trim() || 'Без назви';
  const saved = await window.ukra.saveProject(JSON.parse(JSON.stringify(state.activeProject)));
  if (state.activeProject?.id === savingId) {
    state.activeProject = saved;
    const savedNameField = activeProjectNameField(saved);
    if (savedNameField) savedNameField.value = saved.name;
  }
  const index = state.projects.findIndex(project => project.id === saved.id);
  if (index >= 0) state.projects[index] = JSON.parse(JSON.stringify(saved));
  if (message && !rejectedDuplicateName) showToast('Зміни збережено');
}

function scheduleSave() {
  clearTimeout(state.saveTimer);
  const projectId = state.activeProject?.id;
  if (!projectId || !appSettings.autosave) return;
  state.saveTimer = setTimeout(() => {
    state.saveTimer = null;
    const workspaceOpen = ['codeView', 'sheetView', 'documentView', 'boardView', 'canvasView'].some(view => $(`#${view}`).classList.contains('active'));
    if (workspaceOpen && state.activeProject?.id === projectId) saveActiveProject(false);
  }, 900);
}

async function leaveProject() {
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  if (state.activeProject) await saveActiveProject(false);
  state.activeProject = null;
  state.selectedCell = null;
  closeFindPanel();
  closeConsole();
  closeTaskModal();
  renderProjects();
  showView('homeView');
}

function addFile() {
  const language = $('#languageSelect').value || state.activeProject.language;
  const defaultName = `new-file.${languages[language].ext}`;
  openRenameModal({ kind: 'new-file', value: defaultName });
}

function renameActiveFile() {
  const file = state.activeProject?.files?.[state.activeFile];
  if (file) openRenameModal({ kind: 'file', index: state.activeFile, value: file.name });
}

function duplicateActiveFile() {
  const file = state.activeProject?.files?.[state.activeFile];
  if (!file) return;
  persistEditorToState();
  const name = uniqueCopyName(file.name);
  state.activeProject.files.splice(state.activeFile + 1, 0, { ...file, name });
  state.activeFile += 1;
  loadActiveFile();
  scheduleSave();
  showToast('Файл дубльовано');
}

function requestDeleteActiveFile() {
  const files = state.activeProject?.files || [];
  if (files.length <= 1) return showToast('У проєкті має залишитися хоча б один файл');
  openDeleteModal(files[state.activeFile], 'file', state.activeFile);
}

function openFindPanel(focusTarget = 'find') {
  $('#codeFindPanel').classList.add('open');
  $('#codeFindPanel').setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => {
    const input = focusTarget === 'replace' ? $('#replaceInput') : $('#findInput');
    input.focus();
    input.select();
  });
}

function closeFindPanel() {
  $('#codeFindPanel').classList.remove('open');
  $('#codeFindPanel').setAttribute('aria-hidden', 'true');
}

function findCode(direction = 1) {
  const editor = $('#codeEditor');
  const needle = $('#findInput').value;
  if (!needle) return;
  const haystack = editor.value.toLocaleLowerCase();
  const query = needle.toLocaleLowerCase();
  let index;
  if (direction > 0) {
    index = haystack.indexOf(query, editor.selectionEnd);
    if (index < 0) index = haystack.indexOf(query);
  } else {
    const before = editor.selectionStart - 1;
    index = before < 0 ? haystack.lastIndexOf(query) : haystack.lastIndexOf(query, before);
    if (index < 0) index = haystack.lastIndexOf(query);
  }
  if (index < 0) return showToast('Збігів не знайдено');
  editor.focus();
  editor.setSelectionRange(index, index + needle.length);
  updateEditorUI();
}

function replaceCodeSelection() {
  const editor = $('#codeEditor');
  const needle = $('#findInput').value;
  const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
  if (needle && selected.toLocaleLowerCase() === needle.toLocaleLowerCase()) {
    editor.setRangeText($('#replaceInput').value, editor.selectionStart, editor.selectionEnd, 'end');
    editor.dispatchEvent(new Event('input'));
  }
  findCode(1);
}

function replaceAllCode() {
  const editor = $('#codeEditor');
  const needle = $('#findInput').value;
  if (!needle) return;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matches = editor.value.match(new RegExp(escaped, 'gi')) || [];
  if (!matches.length) return showToast('Збігів не знайдено');
  editor.value = editor.value.replace(new RegExp(escaped, 'gi'), () => $('#replaceInput').value);
  editor.dispatchEvent(new Event('input'));
  showToast(`Замінено: ${matches.length}`);
}

function openConsole() {
  $('#codeConsole').classList.add('open');
  $('#codeConsole').setAttribute('aria-hidden', 'false');
}

function closeConsole() {
  $('#codeConsole').classList.remove('open');
  $('#codeConsole').setAttribute('aria-hidden', 'true');
}

function clearConsole() {
  $('#consoleOutput').innerHTML = '';
}

function appendConsole(type, value) {
  const line = document.createElement('div');
  line.className = `console-line ${type}`;
  line.textContent = value;
  $('#consoleOutput').appendChild(line);
  $('#consoleOutput').scrollTop = $('#consoleOutput').scrollHeight;
}

function stopCodeWorker() {
  clearTimeout(state.workerTimer);
  state.workerTimer = null;
  if (state.worker) state.worker.terminate();
  state.worker = null;
}

function runActiveCode() {
  persistEditorToState();
  stopCodeWorker();
  clearConsole();
  openConsole();
  const file = state.activeProject.files[state.activeFile];
  const language = file.language || state.activeProject.language;
  if (language !== 'javascript') {
    appendConsole('info', `Run зараз доступний для JavaScript. ${languages[language]?.label || language} можна редагувати й експортувати.`);
    return;
  }
  appendConsole('info', `Running ${file.name}…`);
  state.workerLines = 0;
  state.workerBytes = 0;
  const prefix = `
    const __format = value => {
      if (typeof value === 'string') return value;
      if (typeof value === 'undefined') return 'undefined';
      if (typeof value === 'function') return '[Function]';
      try { return JSON.stringify(value, null, 2); } catch { return String(value); }
    };
    const __send = (type, values) => self.postMessage({ type, value: values.map(__format).join(' ') });
    self.console = {
      log: (...values) => __send('log', values),
      info: (...values) => __send('info', values),
      warn: (...values) => __send('warn', values),
      error: (...values) => __send('error', values)
    };
    (async () => { try {
  `;
  const suffix = `
    self.postMessage({ type: 'success', value: 'Finished successfully' });
    self.postMessage({ type: 'done' });
    } catch (error) {
      self.postMessage({ type: 'error', value: error?.stack || String(error) });
      self.postMessage({ type: 'done' });
    } })();
  `;
  const url = URL.createObjectURL(new Blob([prefix, file.content, suffix], { type: 'text/javascript' }));
  state.workerLineOffset = prefix.split('\n').length - 1;
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  state.worker = worker;
  worker.onmessage = event => {
    const data = event.data;
    if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;
    if (data.type === 'done') return stopCodeWorker();
    if (!['log', 'info', 'warn', 'error', 'success'].includes(data.type)) return;
    const value = typeof data.value === 'string' ? data.value : String(data.value ?? '');
    state.workerLines += 1;
    state.workerBytes += value.length;
    if (value.length > 65536 || state.workerLines > 500 || state.workerBytes > 1024 * 1024) {
      stopCodeWorker();
      appendConsole('warn', 'Output limit reached. Виконання зупинено, щоб UKRA залишалася стабільною.');
      return;
    }
    appendConsole(data.type, value);
  };
  worker.onerror = event => {
    const line = event.lineno ? Math.max(1, event.lineno - state.workerLineOffset) : '?';
    appendConsole('error', `${event.message} (line ${line})`);
    stopCodeWorker();
  };
  state.workerTimer = setTimeout(() => {
    appendConsole('warn', 'Execution stopped after 3 seconds. Можливо, код містить нескінченний цикл.');
    stopCodeWorker();
  }, 3000);
}

function openSheetProject() {
  $('#sheetProjectName').value = state.activeProject.name;
  state.selectedCell = null;
  state.sheetUndo = [];
  state.sheetRedo = [];
  buildSheet();
  updateSheetHistoryButtons();
  showView('sheetView');
}

function columnName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function columnIndex(name) {
  return [...name].reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;
}

function parseAddress(address) {
  const match = address.match(/^([A-Z]+)(\d+)$/);
  return match ? { col: columnIndex(match[1]), row: Number(match[2]) } : null;
}

function buildSheet() {
  const rows = 60, columns = 26;
  let html = '<div class="sheet-grid"><div class="cell header row-header corner"></div>';
  for (let column = 0; column < columns; column++) html += `<div class="cell header">${columnName(column)}</div>`;
  for (let row = 1; row <= rows; row++) {
    html += `<div class="cell row-header">${row}</div>`;
    for (let column = 0; column < columns; column++) {
      const address = `${columnName(column)}${row}`;
      const value = state.activeProject.cells?.[address] ?? '';
      const classes = state.activeProject.styles?.[address] || '';
      html += `<div class="cell data ${escapeHtml(classes)}" contenteditable="true" spellcheck="false" data-cell="${address}" data-raw="${escapeHtml(value)}">${escapeHtml(displayCellValue(value))}</div>`;
    }
  }
  html += '</div>';
  $('#spreadsheet').innerHTML = html;
}

function numericValue(address, visited = new Set()) {
  if (visited.has(address)) return 0;
  visited.add(address);
  const raw = state.activeProject.cells?.[address] ?? document.querySelector(`[data-cell="${address}"]`)?.dataset.raw ?? '';
  const evaluated = evaluateFormula(raw, visited);
  const number = Number(String(evaluated).replace(',', '.'));
  return Number.isFinite(number) ? number : 0;
}

function rangeAddresses(start, end) {
  const a = parseAddress(start), b = parseAddress(end), result = [];
  for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row); row++) for (let col = Math.min(a.col, b.col); col <= Math.max(a.col, b.col); col++) result.push(`${columnName(col)}${row}`);
  return result;
}

function evaluateFormula(raw, visited = new Set()) {
  if (typeof raw !== 'string' || !raw.startsWith('=')) return raw;
  const formula = raw.slice(1).trim().toUpperCase();
  const fn = formula.match(/^(SUM|AVG|MIN|MAX)\(([A-Z]+\d+):([A-Z]+\d+)\)$/);
  if (fn) {
    const values = rangeAddresses(fn[2], fn[3]).map(address => numericValue(address, new Set(visited)));
    if (!values.length) return 0;
    if (fn[1] === 'SUM') return values.reduce((a, b) => a + b, 0);
    if (fn[1] === 'AVG') return values.reduce((a, b) => a + b, 0) / values.length;
    if (fn[1] === 'MIN') return Math.min(...values);
    if (fn[1] === 'MAX') return Math.max(...values);
  }
  const single = formula.match(/^([A-Z]+\d+)$/);
  if (single) return numericValue(single[1], visited);
  return '#FORMULA';
}

function displayCellValue(raw) { const value = evaluateFormula(raw); return typeof value === 'number' ? Math.round(value * 100000) / 100000 : value; }

function selectCell(cell) {
  if (state.selectedCell) state.selectedCell.classList.remove('selected');
  state.selectedCell = cell;
  cell.classList.add('selected');
  $('#formulaBar').value = cell.dataset.raw || '';
  $('#cellStatus').textContent = cell.dataset.cell;
}

function commitCell(cell, raw, record = true) {
  const oldRaw = cell.dataset.raw || '';
  const changed = oldRaw !== raw;
  if (record && changed) recordSheetChange({ kind: 'cells', before: { [cell.dataset.cell]: oldRaw }, after: { [cell.dataset.cell]: raw } });
  cell.dataset.raw = raw;
  cell.textContent = displayCellValue(raw);
  state.activeProject.cells ||= {};
  if (raw) state.activeProject.cells[cell.dataset.cell] = raw;
  else delete state.activeProject.cells[cell.dataset.cell];
  refreshFormulaCells();
  if (changed) scheduleSave();
}

function updateSheetHistoryButtons() {
  $('#undoSheetButton').disabled = state.sheetUndo.length === 0;
  $('#redoSheetButton').disabled = state.sheetRedo.length === 0;
}

function recordSheetChange(entry) {
  state.sheetUndo.push(entry);
  if (state.sheetUndo.length > 100) state.sheetUndo.shift();
  state.sheetRedo = [];
  updateSheetHistoryButtons();
}

function setCellRaw(address, raw) {
  state.activeProject.cells ||= {};
  if (raw) state.activeProject.cells[address] = raw;
  else delete state.activeProject.cells[address];
  const cell = document.querySelector(`[data-cell="${address}"]`);
  if (cell) { cell.dataset.raw = raw; cell.textContent = displayCellValue(raw); }
}

function applySheetHistory(entry, side) {
  if (entry.kind === 'snapshot') {
    state.activeProject.cells = JSON.parse(JSON.stringify(entry[side]));
    buildSheet();
    state.selectedCell = null;
  } else if (entry.kind === 'styles') {
    state.activeProject.styles ||= {};
    Object.entries(entry[side]).forEach(([address, styles]) => {
      if (styles) state.activeProject.styles[address] = styles;
      else delete state.activeProject.styles[address];
      const cell = document.querySelector(`[data-cell="${address}"]`);
      if (cell) {
        cell.classList.remove('bold', 'italic', 'center', 'right');
        if (styles) cell.classList.add(...styles.split(' ').filter(Boolean));
      }
    });
  } else {
    Object.entries(entry[side]).forEach(([address, raw]) => setCellRaw(address, raw));
    refreshFormulaCells();
    if (state.selectedCell === document.activeElement) state.selectedCell.textContent = state.selectedCell.dataset.raw || '';
  }
  scheduleSave();
}

function undoSheet() {
  const entry = state.sheetUndo.pop();
  if (!entry) return;
  applySheetHistory(entry, 'before');
  state.sheetRedo.push(entry);
  updateSheetHistoryButtons();
}

function redoSheet() {
  const entry = state.sheetRedo.pop();
  if (!entry) return;
  applySheetHistory(entry, 'after');
  state.sheetUndo.push(entry);
  updateSheetHistoryButtons();
}

function focusSheetCell(address) {
  const cell = document.querySelector(`[data-cell="${address}"]`);
  if (!cell) return;
  cell.focus();
  cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function moveFromCell(cell, rowDelta, colDelta) {
  const current = parseAddress(cell.dataset.cell);
  const row = Math.min(60, Math.max(1, current.row + rowDelta));
  const col = Math.min(25, Math.max(0, current.col + colDelta));
  const target = `${columnName(col)}${row}`;
  if (target === cell.dataset.cell) return false;
  focusSheetCell(target);
  return true;
}

function refreshFormulaCells() {
  $$('.cell.data').forEach(cell => { if (cell.dataset.raw.startsWith('=')) cell.textContent = displayCellValue(cell.dataset.raw); });
}

function collectSheetData() {
  const focusedCell = document.activeElement?.closest?.('.cell.data');
  if (focusedCell) commitCell(focusedCell, focusedCell.textContent.replace(/\r\n?/g, '\n'));
  else if (document.activeElement === $('#formulaBar') && state.selectedCell) commitCell(state.selectedCell, $('#formulaBar').value);
  state.activeProject.name = $('#sheetProjectName').value.trim() || 'Без назви';
  state.activeProject.cells ||= {};
  state.activeProject.styles ||= {};
  $$('.cell.data').forEach(cell => {
    const raw = cell.dataset.raw || '';
    if (raw) state.activeProject.cells[cell.dataset.cell] = raw; else delete state.activeProject.cells[cell.dataset.cell];
    const classes = ['bold', 'italic', 'center', 'right'].filter(name => cell.classList.contains(name)).join(' ');
    if (classes) state.activeProject.styles[cell.dataset.cell] = classes; else delete state.activeProject.styles[cell.dataset.cell];
  });
}

function applyCellFormat(format) {
  if (!state.selectedCell) return;
  const address = state.selectedCell.dataset.cell;
  const before = ['bold', 'italic', 'center', 'right'].filter(name => state.selectedCell.classList.contains(name)).join(' ');
  if (['bold', 'italic'].includes(format)) state.selectedCell.classList.toggle(format);
  if (['left', 'center', 'right'].includes(format)) {
    state.selectedCell.classList.remove('center', 'right');
    if (format !== 'left') state.selectedCell.classList.add(format);
  }
  const after = ['bold', 'italic', 'center', 'right'].filter(name => state.selectedCell.classList.contains(name)).join(' ');
  if (before !== after) recordSheetChange({ kind: 'styles', before: { [address]: before }, after: { [address]: after } });
  collectSheetData(); scheduleSave();
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildCsv() {
  const cells = state.activeProject.cells || {};
  let lastRow = 0, lastCol = 0;
  Object.entries(cells).forEach(([address, raw]) => {
    if (!raw) return;
    const position = parseAddress(address);
    if (!position) return;
    lastRow = Math.max(lastRow, position.row);
    lastCol = Math.max(lastCol, position.col);
  });
  if (!lastRow) return '';
  const rows = [];
  for (let row = 1; row <= lastRow; row++) {
    const values = [];
    for (let col = 0; col <= lastCol; col++) values.push(csvEscape(displayCellValue(cells[`${columnName(col)}${row}`] || '')));
    rows.push(values.join(','));
  }
  return rows.join('\r\n');
}

function detectDelimiter(text) {
  const score = delimiter => {
    const counts = [];
    let quoted = false, count = 0;
    for (let index = 0; index < Math.min(text.length, 50000) && counts.length < 10; index++) {
      const char = text[index];
      if (char === '"') {
        if (quoted && text[index + 1] === '"') index++;
        else quoted = !quoted;
      } else if (!quoted && char === delimiter) count++;
      else if (!quoted && (char === '\n' || char === '\r')) {
        if (char === '\r' && text[index + 1] === '\n') index++;
        counts.push(count); count = 0;
      }
    }
    counts.push(count);
    const positive = counts.filter(value => value > 0);
    if (!positive.length) return 0;
    const frequencies = new Map();
    positive.forEach(value => frequencies.set(value, (frequencies.get(value) || 0) + 1));
    const consistency = Math.max(...frequencies.values());
    const columns = Math.max(...positive) + 1;
    return consistency * 1000 + positive.length * 100 + columns;
  };
  const candidates = ['\t', ';', ','];
  return candidates.map(delimiter => ({ delimiter, score: score(delimiter) })).sort((a, b) => b.score - a.score)[0].delimiter;
}

function parseDelimited(text, delimiter = detectDelimiter(text)) {
  const rows = [[]];
  let value = '', quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { value += '"'; index++; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      rows.at(-1).push(value); value = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[index + 1] === '\n') index++;
      rows.at(-1).push(value); value = '';
      rows.push([]);
    } else value += char;
  }
  rows.at(-1).push(value);
  if (rows.length > 1 && rows.at(-1).length === 1 && rows.at(-1)[0] === '') rows.pop();
  return rows;
}

async function exportCsv() {
  collectSheetData();
  const success = await window.ukra.exportSheetCsv({ name: state.activeProject.name, csv: buildCsv() });
  if (success) showToast('CSV збережено');
}

async function importCsv() {
  const text = await window.ukra.importSheetCsv();
  if (text === null) return;
  const matrix = parseDelimited(text).slice(0, 60).map(row => row.slice(0, 26));
  const before = JSON.parse(JSON.stringify(state.activeProject.cells || {}));
  const after = {};
  matrix.forEach((row, rowIndex) => row.forEach((value, colIndex) => { if (value !== '') after[`${columnName(colIndex)}${rowIndex + 1}`] = value; }));
  state.activeProject.cells = after;
  recordSheetChange({ kind: 'snapshot', before, after: JSON.parse(JSON.stringify(after)) });
  buildSheet();
  state.selectedCell = null;
  scheduleSave();
  showToast(`Імпортовано ${matrix.length} рядків`);
}

function pasteSheetMatrix(cell, text) {
  const matrix = parseDelimited(text, '\t');
  if (matrix.length === 1 && matrix[0].length === 1) return false;
  const start = parseAddress(cell.dataset.cell);
  const before = {}, after = {};
  matrix.slice(0, 60 - start.row + 1).forEach((row, rowIndex) => {
    row.slice(0, 26 - start.col).forEach((value, colIndex) => {
      const address = `${columnName(start.col + colIndex)}${start.row + rowIndex}`;
      before[address] = state.activeProject.cells?.[address] || '';
      after[address] = value;
      setCellRaw(address, value);
    });
  });
  recordSheetChange({ kind: 'cells', before, after });
  refreshFormulaCells();
  scheduleSave();
  showToast('Дані вставлено');
  return true;
}

function sanitizeDocumentHtml(raw) {
  const template = document.createElement('template');
  template.innerHTML = String(raw || '').slice(0, 5 * 1024 * 1024);
  const output = document.createElement('div');
  const allowed = new Set(['P', 'BR', 'H1', 'H2', 'STRONG', 'EM', 'U', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE']);
  const blocked = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'FORM', 'INPUT', 'IMG', 'VIDEO', 'AUDIO']);
  const cleanNode = (node, parent) => {
    if (node.nodeType === Node.TEXT_NODE) return parent.appendChild(document.createTextNode(node.textContent));
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    let tag = node.tagName;
    if (blocked.has(tag)) return;
    if (tag === 'DIV') tag = 'P';
    if (tag === 'B') tag = 'STRONG';
    if (tag === 'I') tag = 'EM';
    if (!allowed.has(tag)) return [...node.childNodes].forEach(child => cleanNode(child, parent));
    const clean = document.createElement(tag.toLowerCase());
    [...node.childNodes].forEach(child => cleanNode(child, clean));
    parent.appendChild(clean);
  };
  [...template.content.childNodes].forEach(node => cleanNode(node, output));
  return output.innerHTML || '<p><br></p>';
}

function openDocumentProject() {
  $('#documentProjectName').value = state.activeProject.name;
  $('#documentEditor').innerHTML = sanitizeDocumentHtml(state.activeProject.content);
  updateDocumentStats();
  showView('documentView');
  requestAnimationFrame(() => $('#documentEditor').focus());
}

function collectDocumentData() {
  state.activeProject.name = $('#documentProjectName').value.trim() || 'Без назви';
  state.activeProject.content = sanitizeDocumentHtml($('#documentEditor').innerHTML);
}

function updateDocumentStats() {
  const text = $('#documentEditor').innerText.replace(/\s+/g, ' ').trim();
  const words = text ? text.split(' ').length : 0;
  $('#documentWordCount').textContent = `${words} ${words === 1 ? 'слово' : 'слів'}`;
  $('#documentCharCount').textContent = `${text.length} символів`;
}

function applyDocumentCommand(command, value = null) {
  $('#documentEditor').focus();
  document.execCommand(command, false, value);
  updateDocumentStats();
  scheduleSave();
}

async function exportDocument(format) {
  collectDocumentData();
  const content = format === 'html' ? state.activeProject.content : $('#documentEditor').innerText;
  const success = await window.ukra.exportDocument({ name: state.activeProject.name, format, content });
  if (success) showToast(`Документ збережено як ${format.toUpperCase()}`);
}

function ensureBoardProject() {
  if (!Array.isArray(state.activeProject.columns) || !state.activeProject.columns.length) {
    state.activeProject.columns = [
      { id: id(), title: 'To do', cards: [] }, { id: id(), title: 'In progress', cards: [] }, { id: id(), title: 'Done', cards: [] }
    ];
  }
  state.activeProject.columns.forEach(column => { if (!Array.isArray(column.cards)) column.cards = []; });
}

function openBoardProject() {
  ensureBoardProject();
  $('#boardProjectName').value = state.activeProject.name;
  renderBoard();
  showView('boardView');
}

function renderBoard() {
  ensureBoardProject();
  const priorityLabels = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH' };
  $('#kanbanBoard').innerHTML = state.activeProject.columns.map(column => `
    <section class="board-column" data-column-id="${escapeHtml(column.id)}">
      <header class="board-column-header"><h3>${escapeHtml(column.title)}</h3><small>${column.cards.length}</small>
        <button data-board-action="rename-column" data-column-id="${escapeHtml(column.id)}" title="Перейменувати">✎</button>
        <button data-board-action="delete-column" data-column-id="${escapeHtml(column.id)}" title="Видалити">⌫</button>
      </header>
      <div class="board-card-list" data-drop-column="${escapeHtml(column.id)}">
        ${column.cards.length ? column.cards.map(card => `
          <article class="board-card" draggable="true" data-task-id="${escapeHtml(card.id)}" data-column-id="${escapeHtml(column.id)}">
            <h4>${escapeHtml(card.title)}</h4>${card.details ? `<p>${escapeHtml(card.details)}</p>` : ''}
            <div class="board-card-meta"><span class="priority-chip priority-${escapeHtml(card.priority)}">${priorityLabels[card.priority] || 'MEDIUM'}</span>${card.due ? `<span class="due-chip">${escapeHtml(card.due)}</span>` : ''}
              <span class="board-card-actions"><button data-board-action="edit-task" data-task-id="${escapeHtml(card.id)}" data-column-id="${escapeHtml(column.id)}">✎</button><button data-board-action="delete-task" data-task-id="${escapeHtml(card.id)}" data-column-id="${escapeHtml(column.id)}">×</button></span>
            </div>
          </article>`).join('') : '<div class="board-empty">Перетягніть завдання сюди</div>'}
      </div>
      <button class="column-add-task" data-board-action="add-task" data-column-id="${escapeHtml(column.id)}">+ Додати завдання</button>
    </section>`).join('');
  const count = state.activeProject.columns.reduce((sum, column) => sum + column.cards.length, 0);
  $('#boardTaskCount').textContent = `${count} ${count === 1 ? 'task' : 'tasks'}`;
}

function findBoardTask(columnId, taskId) {
  const column = state.activeProject.columns.find(item => item.id === columnId);
  return { column, task: column?.cards.find(card => card.id === taskId) };
}

function openTaskModal(columnId = state.activeProject.columns[0]?.id, taskId = null) {
  const found = taskId ? findBoardTask(columnId, taskId) : { column: null, task: null };
  state.taskEditing = { columnId, taskId };
  $('#taskModalTitle').textContent = taskId ? 'Редагувати завдання' : 'Нове завдання';
  $('#taskColumnSelect').innerHTML = state.activeProject.columns.map(column => `<option value="${escapeHtml(column.id)}">${escapeHtml(column.title)}</option>`).join('');
  $('#taskColumnSelect').value = columnId;
  $('#taskTitleInput').value = found.task?.title || '';
  $('#taskDetailsInput').value = found.task?.details || '';
  $('#taskPrioritySelect').value = found.task?.priority || 'medium';
  $('#taskDueInput').value = found.task?.due || '';
  $('#taskModal').inert = false;
  $('#taskModal').classList.add('open'); $('#taskModal').setAttribute('aria-hidden', 'false'); syncModalState();
  requestAnimationFrame(() => $('#taskTitleInput').focus());
}

function closeTaskModal() {
  state.taskEditing = null;
  $('#taskModal').classList.remove('open'); $('#taskModal').setAttribute('aria-hidden', 'true'); syncModalState();
  $('#taskModal').inert = true;
}

function saveBoardTask() {
  const editing = state.taskEditing;
  const title = $('#taskTitleInput').value.trim().slice(0, 100);
  if (!editing || !title) return $('#taskTitleInput').focus();
  const targetColumnId = $('#taskColumnSelect').value;
  const data = { title, details: $('#taskDetailsInput').value.trim().slice(0, 600), priority: $('#taskPrioritySelect').value, due: $('#taskDueInput').value };
  if (editing.taskId) {
    const source = findBoardTask(editing.columnId, editing.taskId);
    if (!source.task) return closeTaskModal();
    Object.assign(source.task, data);
    if (targetColumnId !== editing.columnId) {
      source.column.cards = source.column.cards.filter(card => card.id !== editing.taskId);
      state.activeProject.columns.find(column => column.id === targetColumnId)?.cards.push(source.task);
    }
  } else {
    state.activeProject.columns.find(column => column.id === targetColumnId)?.cards.push({ id: id(), ...data });
  }
  closeTaskModal(); renderBoard(); scheduleSave(); showToast(editing.taskId ? 'Завдання оновлено' : 'Завдання створено');
}

function deleteBoardTask(columnId, taskId) {
  const column = state.activeProject.columns.find(item => item.id === columnId);
  if (!column) return;
  column.cards = column.cards.filter(card => card.id !== taskId);
  renderBoard(); scheduleSave(); showToast('Завдання видалено');
}

function deleteBoardColumn(columnId) {
  if (state.activeProject.columns.length <= 1) return showToast('Має залишитися хоча б одна колонка');
  const column = state.activeProject.columns.find(item => item.id === columnId);
  if (column?.cards.length) return showToast('Спочатку перемістіть або видаліть завдання');
  state.activeProject.columns = state.activeProject.columns.filter(item => item.id !== columnId);
  renderBoard(); scheduleSave(); showToast('Колонку видалено');
}

function moveBoardTask(taskId, sourceColumnId, targetColumnId) {
  const source = state.activeProject.columns.find(column => column.id === sourceColumnId);
  const target = state.activeProject.columns.find(column => column.id === targetColumnId);
  const task = source?.cards.find(card => card.id === taskId);
  if (!task || !target || source === target) return;
  source.cards = source.cards.filter(card => card.id !== taskId); target.cards.push(task);
  renderBoard(); scheduleSave();
}

function ensureDesignProject() {
  const legacyStrokes = Array.isArray(state.activeProject.strokes) ? state.activeProject.strokes : [];
  state.activeProject.artboard ||= { width: 1200, height: 750, background: '#ffffff' };
  state.activeProject.artboard.width = 1200;
  state.activeProject.artboard.height = 750;
  state.activeProject.artboard.background ||= '#ffffff';
  if (!Array.isArray(state.activeProject.objects)) state.activeProject.objects = [];
  let migrated = false;
  if (legacyStrokes.length) {
    const existingIds = new Set(state.activeProject.objects.map(object => String(object.id)));
    const legacyObjects = legacyStrokes.filter(stroke => !existingIds.has(String(stroke.id))).map((stroke, index) => ({
      id: stroke.id || id(), type: 'path', name: 'Legacy path ' + (index + 1),
      x: 0, y: 0, width: 1200, height: 750, fill: stroke.color || '#111111',
      stroke: stroke.color || '#111111', strokeWidth: stroke.size || 5, opacity: 1,
      points: stroke.points || [], pathTool: stroke.tool || 'pen'
    }));
    state.activeProject.objects = [...legacyObjects, ...state.activeProject.objects];
    delete state.activeProject.strokes;
    migrated = true;
  }
  if (state.activeProject.canvasVersion !== 2) {
    state.activeProject.canvasVersion = 2;
    migrated = true;
  }
  return migrated;
}

function designObjectById(objectId = state.selectedObjectId) {
  return state.activeProject?.objects?.find(object => object.id === objectId);
}

function cloneDesignObject(object) {
  return { ...object, points: Array.isArray(object.points) ? object.points.map(point => ({ ...point })) : object.points };
}

function designSnapshot() {
  return {
    objects: (state.activeProject.objects || []).map(cloneDesignObject),
    artboard: { ...(state.activeProject.artboard || { width: 1200, height: 750, background: '#ffffff' }) }
  };
}

function pushDesignHistory(snapshot) {
  state.designUndo.push(snapshot);
  if (state.designUndo.length > 80) state.designUndo.shift();
  state.designRedo = [];
}

function recordDesignHistory() {
  pushDesignHistory(designSnapshot());
}

function restoreDesignSnapshot(snapshot) {
  state.activeProject.objects = snapshot.objects.map(cloneDesignObject);
  state.activeProject.artboard = { ...snapshot.artboard };
  if (!designObjectById()) state.selectedObjectId = null;
  renderDesignEditor();
  scheduleSave();
}

function undoCanvas() {
  const snapshot = state.designUndo.pop();
  if (!snapshot) return;
  state.designRedo.push(designSnapshot());
  restoreDesignSnapshot(snapshot);
}

function redoCanvas() {
  const snapshot = state.designRedo.pop();
  if (!snapshot) return;
  state.designUndo.push(designSnapshot());
  restoreDesignSnapshot(snapshot);
}

function designLayerLabel(object) {
  if (object.type === 'text') return (object.text || 'Text').split('\n')[0].slice(0, 32);
  if (object.type === 'rect') return object.name || 'Rectangle';
  if (object.type === 'ellipse') return object.name || 'Ellipse';
  if (object.type === 'image') return object.name || 'Image';
  return object.name || 'Path';
}

function createDesignObjectElement(object) {
  const element = document.createElement('div');
  element.className = 'design-object ' + object.type + (object.id === state.selectedObjectId ? ' selected' : '');
  element.dataset.objectId = object.id;
  Object.assign(element.style, {
    left: object.x + 'px', top: object.y + 'px', width: object.width + 'px', height: object.height + 'px',
    opacity: String(Number.isFinite(object.opacity) ? object.opacity : 1),
    background: object.type === 'text' ? 'transparent' : object.type === 'image' || object.type === 'path' ? 'transparent' : object.fill,
    border: object.type === 'image' || object.type === 'path' ? 'none' : (object.strokeWidth || 0) + 'px solid ' + (object.stroke || '#151516'),
    borderRadius: object.type === 'ellipse' ? '50%' : '0'
  });
  if (object.type === 'text') {
    element.textContent = object.text || 'Text';
    element.style.color = object.fill || '#151516';
    element.style.fontSize = (object.fontSize || 32) + 'px';
    element.style.fontFamily = object.fontFamily || 'Inter, sans-serif';
    element.style.border = 'none';
    element.style.webkitTextStroke = (object.strokeWidth || 0) + 'px ' + (object.stroke || 'transparent');
  } else if (object.type === 'image') {
    const image = document.createElement('img');
    image.src = object.src || '';
    image.alt = object.name || 'Image';
    element.appendChild(image);
  } else if (object.type === 'path') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 1200 750');
    svg.setAttribute('width', '1200');
    svg.setAttribute('height', '750');
    const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    polyline.setAttribute('points', (object.points || []).map(point => (point.x * 1200) + ',' + (point.y * 750)).join(' '));
    polyline.setAttribute('fill', 'none');
    polyline.setAttribute('stroke', object.pathTool === 'eraser' ? state.activeProject.artboard.background : (object.stroke || object.fill || '#111111'));
    polyline.setAttribute('stroke-width', String(object.strokeWidth || 5));
    polyline.setAttribute('stroke-linecap', 'round');
    polyline.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(polyline);
    element.appendChild(svg);
  }
  return element;
}

function renderDesignLayers() {
  const host = $('#designLayers');
  host.replaceChildren();
  const icons = { text: 'T', rect: '□', ellipse: '○', image: '▧', path: '✎' };
  state.activeProject.objects.forEach(object => {
    const button = document.createElement('button');
    button.className = 'design-layer' + (object.id === state.selectedObjectId ? ' active' : '');
    button.dataset.layerId = object.id;
    const icon = document.createElement('span'); icon.className = 'layer-icon'; icon.textContent = icons[object.type] || '◇';
    const name = document.createElement('span'); name.className = 'layer-name'; name.textContent = designLayerLabel(object);
    button.append(icon, name); host.appendChild(button);
  });
}

function renderDesignInspector() {
  const object = designObjectById();
  $('#designProperties').hidden = !object;
  $('#designSelectionStatus').textContent = object ? designLayerLabel(object) : 'No selection';
  if (!object) return;
  $('#designX').value = Math.round(object.x);
  $('#designY').value = Math.round(object.y);
  $('#designWidth').value = Math.round(object.width);
  $('#designHeight').value = Math.round(object.height);
  $('#designFill').value = /^#[0-9a-f]{6}$/i.test(object.fill || '') ? object.fill : '#b7ff39';
  $('#designStroke').value = /^#[0-9a-f]{6}$/i.test(object.stroke || '') ? object.stroke : '#151516';
  $('#designStrokeWidth').value = object.strokeWidth || 0;
  $('#designOpacity').value = Math.round((Number.isFinite(object.opacity) ? object.opacity : 1) * 100);
  $('#designOpacityValue').textContent = $('#designOpacity').value + '%';
  $('#designTextRow').hidden = object.type !== 'text';
  $('#designFontRow').hidden = object.type !== 'text';
  $('#designFontSizeRow').hidden = object.type !== 'text';
  if (object.type === 'text') {
    $('#designText').value = object.text || '';
    $('#designFontSize').value = object.fontSize || 32;
    $('#designFontFamily').value = object.fontFamily || 'Inter, sans-serif';
  }
}

function renderDesignSelection() {
  const box = $('#designSelection');
  const object = designObjectById();
  box.hidden = !object || object.type === 'path';
  if (!object || object.type === 'path') return;
  Object.assign(box.style, {
    left: object.x + 'px', top: object.y + 'px',
    width: object.width + 'px', height: object.height + 'px'
  });
}

function fitDesignToStage() {
  const stage = $('#designStage');
  if (!stage || !$('#canvasView').classList.contains('active') || !stage.clientWidth || !stage.clientHeight) return;
  const style = getComputedStyle(stage);
  const availableWidth = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const availableHeight = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const fit = Math.min(availableWidth / 1200, availableHeight / 750, 1.25);
  state.designZoom = Math.max(.25, Math.floor(fit * 100) / 100);
  renderDesignEditor();
}

function renderDesignEditor() {
  ensureDesignProject();
  const artboard = $('#designArtboard');
  artboard.style.background = state.activeProject.artboard.background;
  artboard.style.transform = 'scale(' + state.designZoom + ')';
  $('#designArtboardWrap').style.width = (1200 * state.designZoom) + 'px';
  $('#designArtboardWrap').style.height = (750 * state.designZoom) + 'px';
  const objects = $('#designObjects');
  objects.replaceChildren(...state.activeProject.objects.map(createDesignObjectElement));
  $('#designBackground').value = state.activeProject.artboard.background;
  $('#designZoom').value = Math.round(state.designZoom * 100);
  $('#designZoomValue').textContent = Math.round(state.designZoom * 100) + '%';
  $('#fitDesignButton').classList.toggle('active', state.designAutoFit);
  $('#designObjectCount').textContent = state.activeProject.objects.length + (state.activeProject.objects.length === 1 ? ' object' : ' objects');
  renderDesignSelection();
  renderDesignInspector();
  renderDesignLayers();
  const selectedIndex = state.activeProject.objects.findIndex(object => object.id === state.selectedObjectId);
  $('#designLayerBackButton').disabled = selectedIndex <= 0;
  $('#designLayerForwardButton').disabled = selectedIndex < 0 || selectedIndex >= state.activeProject.objects.length - 1;
  $('#undoCanvasButton').disabled = state.designUndo.length === 0;
  $('#redoCanvasButton').disabled = state.designRedo.length === 0;
}

function openCanvasProject() {
  const migrated = ensureDesignProject();
  state.selectedObjectId = null;
  state.designInteraction = null;
  state.designUndo = [];
  state.designRedo = [];
  state.designAutoFit = true;
  $('#canvasProjectName').value = state.activeProject.name;
  showView('canvasView');
  requestAnimationFrame(fitDesignToStage);
  if (migrated) scheduleSave();
}

function selectDesignObject(objectId) {
  state.selectedObjectId = designObjectById(objectId) ? objectId : null;
  renderDesignEditor();
}

function newDesignObject(type, overrides = {}) {
  const count = state.activeProject.objects.length + 1;
  const base = {
    id: id(), type, name: type.charAt(0).toUpperCase() + type.slice(1) + ' ' + count,
    x: 430, y: 285, width: type === 'text' ? 340 : 220, height: type === 'text' ? 72 : 160,
    fill: type === 'text' ? '#151516' : '#b7ff39', stroke: '#151516', strokeWidth: type === 'text' ? 0 : 1,
    opacity: 1, text: type === 'text' ? 'Your text' : '', fontSize: 44, fontFamily: 'Inter, sans-serif'
  };
  return Object.assign(base, overrides);
}

function addDesignObject(type, overrides = {}) {
  recordDesignHistory();
  const object = newDesignObject(type, overrides);
  state.activeProject.objects.push(object);
  state.selectedObjectId = object.id;
  renderDesignEditor();
  scheduleSave();
}

async function importDesignImage() {
  try {
    const result = await window.ukra.importDesignImage();
    if (!result?.dataUrl) return;
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = result.dataUrl; });
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('Invalid image');
    const scale = Math.min(1, 480 / image.naturalWidth, 440 / image.naturalHeight);
    const width = Math.max(40, image.naturalWidth * scale);
    const height = Math.max(40, image.naturalHeight * scale);
    addDesignObject('image', { name: result.name || 'Image', src: result.dataUrl, width, height, x: 600 - width / 2, y: 375 - height / 2, strokeWidth: 0 });
  } catch {
    showToast('Не вдалося прочитати зображення');
  }
}

function duplicateDesignObject() {
  const object = designObjectById();
  if (!object) return;
  recordDesignHistory();
  const copy = cloneDesignObject(object);
  copy.id = id(); copy.name = designLayerLabel(object) + ' copy'; copy.x = Math.min(1200 - copy.width, copy.x + 24); copy.y = Math.min(750 - copy.height, copy.y + 24);
  state.activeProject.objects.push(copy);
  state.selectedObjectId = copy.id;
  renderDesignEditor(); scheduleSave();
}

function deleteDesignObject() {
  if (!state.selectedObjectId) return;
  recordDesignHistory();
  state.activeProject.objects = state.activeProject.objects.filter(object => object.id !== state.selectedObjectId);
  state.selectedObjectId = null;
  renderDesignEditor(); scheduleSave();
}

function moveDesignLayer(offset) {
  const index = state.activeProject.objects.findIndex(object => object.id === state.selectedObjectId);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= state.activeProject.objects.length) return;
  recordDesignHistory();
  const [object] = state.activeProject.objects.splice(index, 1);
  state.activeProject.objects.splice(target, 0, object);
  renderDesignEditor();
  scheduleSave();
}

function applyDesignProperties() {
  const object = designObjectById();
  if (!object) return;
  recordDesignHistory();
  object.x = Math.min(1200 - 10, Math.max(-object.width + 10, Number($('#designX').value) || 0));
  object.y = Math.min(750 - 10, Math.max(-object.height + 10, Number($('#designY').value) || 0));
  object.width = Math.min(2400, Math.max(10, Number($('#designWidth').value) || 10));
  object.height = Math.min(1500, Math.max(10, Number($('#designHeight').value) || 10));
  object.fill = $('#designFill').value;
  object.stroke = $('#designStroke').value;
  object.strokeWidth = Math.min(30, Math.max(0, Number($('#designStrokeWidth').value) || 0));
  object.opacity = Math.min(1, Math.max(0, Number($('#designOpacity').value) / 100));
  if (object.type === 'text') {
    object.text = $('#designText').value.slice(0, 10000);
    object.fontSize = Math.min(200, Math.max(8, Number($('#designFontSize').value) || 32));
    object.fontFamily = $('#designFontFamily').value;
  }
  renderDesignEditor(); scheduleSave();
}

function beginDesignInteraction(event, objectId, resizeHandle = null) {
  const object = designObjectById(objectId);
  if (!object || object.type === 'path' || event.button !== 0 || event.isPrimary === false) return;
  event.preventDefault();
  state.selectedObjectId = objectId;
  state.designInteraction = {
    mode: resizeHandle ? 'resize' : 'move', handle: resizeHandle,
    startX: event.clientX, startY: event.clientY,
    original: cloneDesignObject(object), snapshot: designSnapshot(), changed: false
  };
  renderDesignEditor();
}

function updateDesignObjectGeometry(object) {
  const element = [...$('#designObjects').children].find(item => item.dataset.objectId === object.id);
  if (element) Object.assign(element.style, {
    left: object.x + 'px', top: object.y + 'px', width: object.width + 'px', height: object.height + 'px'
  });
  renderDesignSelection();
  renderDesignInspector();
}

function moveDesignInteraction(event) {
  const interaction = state.designInteraction;
  const object = designObjectById();
  if (!interaction || !object) return;
  const dx = (event.clientX - interaction.startX) / state.designZoom;
  const dy = (event.clientY - interaction.startY) / state.designZoom;
  const original = interaction.original;
  if (interaction.mode === 'move') {
    object.x = Math.min(1200 - 10, Math.max(-object.width + 10, original.x + dx));
    object.y = Math.min(750 - 10, Math.max(-object.height + 10, original.y + dy));
  } else {
    let x = original.x, y = original.y, width = original.width, height = original.height;
    if (interaction.handle.includes('e')) width = Math.max(10, original.width + dx);
    if (interaction.handle.includes('s')) height = Math.max(10, original.height + dy);
    if (interaction.handle.includes('w')) { width = Math.max(10, original.width - dx); x = original.x + original.width - width; }
    if (interaction.handle.includes('n')) { height = Math.max(10, original.height - dy); y = original.y + original.height - height; }
    object.x = x; object.y = y; object.width = width; object.height = height;
  }
  interaction.changed = true;
  updateDesignObjectGeometry(object);
}

function endDesignInteraction() {
  const interaction = state.designInteraction;
  if (!interaction) return;
  if (interaction.changed) {
    pushDesignHistory(interaction.snapshot);
    scheduleSave();
  }
  state.designInteraction = null;
  renderDesignEditor();
}

function wrapDesignText(context, value, maxWidth) {
  const lines = [];
  String(value || '').split('\n').forEach(paragraph => {
    if (!paragraph) return lines.push('');
    let line = '';
    paragraph.split(/\s+/).forEach(word => {
      const candidate = line ? line + ' ' + word : word;
      if (line && context.measureText(candidate).width > maxWidth) {
        lines.push(line);
        line = word;
      } else line = candidate;
    });
    lines.push(line);
  });
  return lines;
}

function drawDesignObjectToCanvas(context, object) {
  context.save();
  context.globalAlpha = Number.isFinite(object.opacity) ? object.opacity : 1;
  context.fillStyle = object.fill || '#b7ff39';
  context.strokeStyle = object.stroke || '#151516';
  context.lineWidth = object.strokeWidth || 0;
  if (object.type === 'rect') {
    context.fillRect(object.x, object.y, object.width, object.height);
    if (object.strokeWidth) context.strokeRect(object.x, object.y, object.width, object.height);
  } else if (object.type === 'ellipse') {
    context.beginPath(); context.ellipse(object.x + object.width / 2, object.y + object.height / 2, object.width / 2, object.height / 2, 0, 0, Math.PI * 2); context.fill(); if (object.strokeWidth) context.stroke();
  } else if (object.type === 'text') {
    const fontSize = object.fontSize || 32;
    context.font = fontSize + 'px ' + (object.fontFamily || 'sans-serif');
    context.textBaseline = 'top';
    const lineHeight = fontSize * 1.15;
    const maxLines = Math.max(1, Math.floor((object.height - 6) / lineHeight));
    wrapDesignText(context, object.text, Math.max(4, object.width - 6)).slice(0, maxLines).forEach((line, index) => {
      const x = object.x + 3, y = object.y + 3 + index * lineHeight;
      if (object.strokeWidth) { context.lineWidth = object.strokeWidth * 2; context.strokeText(line, x, y, object.width - 6); }
      context.fillText(line, x, y, object.width - 6);
    });
  } else if (object.type === 'path') {
    const points = object.points || [];
    if (points.length) {
      context.strokeStyle = object.pathTool === 'eraser' ? state.activeProject.artboard.background : (object.stroke || '#111111');
      context.lineWidth = object.strokeWidth || 5; context.lineCap = 'round'; context.lineJoin = 'round';
      if (points.length === 1) {
        context.fillStyle = context.strokeStyle;
        context.beginPath(); context.arc(points[0].x * 1200, points[0].y * 750, context.lineWidth / 2, 0, Math.PI * 2); context.fill();
      } else {
        context.beginPath(); context.moveTo(points[0].x * 1200, points[0].y * 750); points.slice(1).forEach(point => context.lineTo(point.x * 1200, point.y * 750)); context.stroke();
      }
    }
  }
  context.restore();
}

function drawDesignImage(context, image, object) {
  const scale = Math.max(object.width / image.naturalWidth, object.height / image.naturalHeight);
  const sourceWidth = object.width / scale;
  const sourceHeight = object.height / scale;
  const sourceX = (image.naturalWidth - sourceWidth) / 2;
  const sourceY = (image.naturalHeight - sourceHeight) / 2;
  context.save();
  context.globalAlpha = Number.isFinite(object.opacity) ? object.opacity : 1;
  context.beginPath(); context.rect(object.x, object.y, object.width, object.height); context.clip();
  context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, object.x, object.y, object.width, object.height);
  context.restore();
}

async function renderDesignToCanvas() {
  const output = document.createElement('canvas'); output.width = 1200; output.height = 750;
  const context = output.getContext('2d');
  context.fillStyle = state.activeProject.artboard.background; context.fillRect(0, 0, 1200, 750);
  for (const object of state.activeProject.objects) {
    if (object.type === 'image' && object.src) {
      const image = new Image();
      await new Promise(resolve => { image.onload = resolve; image.onerror = resolve; image.src = object.src; });
      if (image.naturalWidth && image.naturalHeight) drawDesignImage(context, image, object);
    } else drawDesignObjectToCanvas(context, object);
  }
  return output;
}

async function exportCanvasPng() {
  const output = await renderDesignToCanvas();
  const success = await window.ukra.exportCanvasPng({ name: state.activeProject.name, dataUrl: output.toDataURL('image/png') });
  if (success) showToast('Design збережено як PNG');
}

function nudgeDesignObject(dx, dy) {
  const object = designObjectById();
  if (!object || object.type === 'path') return;
  recordDesignHistory();
  object.x = Math.min(1200 - 10, Math.max(-object.width + 10, object.x + dx));
  object.y = Math.min(750 - 10, Math.max(-object.height + 10, object.y + dy));
  renderDesignEditor();
  scheduleSave();
}

function setupEvents() {
  $('#themeToggle').addEventListener('click', () => setTheme(!document.body.classList.contains('light')));
  $('#settingsButton').addEventListener('click', openSettingsModal);
  $('#closeSettingsButton').addEventListener('click', closeSettingsModal);
  $('#doneSettingsButton').addEventListener('click', closeSettingsModal);
  $('#resetSettingsButton').addEventListener('click', resetSettings);
  $('#settingsModal').addEventListener('click', event => { if (event.target === $('#settingsModal')) closeSettingsModal(); });
  $$('.design-choice').forEach(button => button.addEventListener('click', () => setSetting('design', button.dataset.uiDesign)));
  $('#settingsTheme').addEventListener('change', event => setSetting('theme', event.target.value));
  $$('.accent-choices button').forEach(button => button.addEventListener('click', () => setSetting('accent', button.dataset.accent)));
  $('#settingsCompact').addEventListener('change', event => setSetting('compact', event.target.checked));
  $('#settingsAnimations').addEventListener('change', event => setSetting('animations', event.target.checked));
  $('#settingsAutosave').addEventListener('change', event => setSetting('autosave', event.target.checked));
  $('#checkUpdatesButton').addEventListener('click', async () => {
    if (updateReady) await window.ukra.installUpdate();
    else applyUpdateStatus(await window.ukra.checkForUpdates());
  });
  systemThemeQuery.addEventListener('change', () => { if (appSettings.theme === 'system') applySettings({ persist: false }); });
  [$('#createButton'), $('#emptyCreateButton')].forEach(button => button.addEventListener('click', openModal));
  $('#closeModalButton').addEventListener('click', closeModal);
  $('#createModal').addEventListener('click', event => { if (event.target === $('#createModal')) closeModal(); });
  $('#deleteModal').addEventListener('click', event => { if (event.target === $('#deleteModal')) closeDeleteModal(); });
  $('#renameModal').addEventListener('click', event => { if (event.target === $('#renameModal')) closeRenameModal(); });
  $('#taskModal').addEventListener('click', event => { if (event.target === $('#taskModal')) closeTaskModal(); });
  $('#cancelDeleteButton').addEventListener('click', closeDeleteModal);
  $('#confirmDeleteButton').addEventListener('click', async () => {
    const target = state.pendingDelete;
    if (!target) return;
    if (target.kind === 'project') {
      state.projects = await window.ukra.deleteProject(target.id);
      if (state.activeProject?.id === target.id) state.activeProject = null;
      showToast('Проєкт видалено');
    } else {
      persistEditorToState();
      state.activeProject.files.splice(target.index, 1);
      state.activeFile = Math.min(target.index, state.activeProject.files.length - 1);
      loadActiveFile();
      scheduleSave();
      showToast('Файл видалено');
    }
    closeDeleteModal();
    renderProjects();
  });
  $('#closeRenameButton').addEventListener('click', closeRenameModal);
  $('#cancelRenameButton').addEventListener('click', closeRenameModal);
  $('#confirmRenameButton').addEventListener('click', confirmRename);
  $('#renameInput').addEventListener('keydown', event => { if (event.key === 'Enter') confirmRename(); });
  $('#closeTaskModalButton').addEventListener('click', closeTaskModal);
  $('#cancelTaskButton').addEventListener('click', closeTaskModal);
  $('#saveTaskButton').addEventListener('click', saveBoardTask);
  $('#taskTitleInput').addEventListener('keydown', event => { if (event.key === 'Enter') saveBoardTask(); });
  $('#projectNameInput').addEventListener('pointerdown', event => {
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
  });
  $$('.type-option').forEach(option => option.addEventListener('click', () => selectModalType(option.dataset.type)));
  $('#confirmCreateButton').addEventListener('click', createProject);
  $('#projectNameInput').addEventListener('keydown', event => { if (event.key === 'Enter') createProject(); });
  $('#brandButton').addEventListener('click', () => { renderProjects(); showView('homeView'); });
  $$('[data-home]').forEach(button => button.addEventListener('click', leaveProject));
  $$('.filter').forEach(button => button.addEventListener('click', () => { state.filter = button.dataset.filter; renderProjects(); }));
  $$('[data-native-filter]').forEach(button => button.addEventListener('click', () => { state.filter = button.dataset.nativeFilter; renderProjects(); }));
  $('#projectSearch').addEventListener('input', event => { state.query = event.target.value; state.openMenuId = null; renderProjects(); });
  $('#projectSort').addEventListener('change', event => { state.sort = event.target.value; state.openMenuId = null; renderProjects(); });
  $('#projectGrid').addEventListener('click', async event => {
    const menuButton = event.target.closest('[data-menu]');
    if (menuButton) {
      event.stopPropagation();
      state.openMenuId = state.openMenuId === menuButton.dataset.menu ? null : menuButton.dataset.menu;
      renderProjects();
      return;
    }
    const actionButton = event.target.closest('[data-action]');
    if (actionButton) {
      event.stopPropagation();
      const project = state.projects.find(item => String(item.id) === actionButton.dataset.project);
      if (!project) return;
      if (actionButton.dataset.action === 'pin') await toggleProjectPin(project);
      if (actionButton.dataset.action === 'rename') openRenameModal({ kind: 'project', id: project.id, value: project.name });
      if (actionButton.dataset.action === 'duplicate') await duplicateProject(project);
      if (actionButton.dataset.action === 'delete') openDeleteModal(project);
      return;
    }
    const card = event.target.closest('[data-id]');
    if (card) openProject(state.projects.find(project => String(project.id) === card.dataset.id));
  });
  document.addEventListener('pointerdown', event => {
    if (state.openMenuId && !event.target.closest('.project-card')) { state.openMenuId = null; renderProjects(); }
  });
  $('#importButton').addEventListener('click', async () => { const project = await window.ukra.importProject(); if (project) { const saved = await window.ukra.saveProject(project); state.projects.unshift(saved); renderProjects(); showToast('Проєкт імпортовано'); } });

  $('#fileList').addEventListener('click', event => { const button = event.target.closest('[data-file]'); if (!button) return; persistEditorToState(); state.activeFile = Number(button.dataset.file); loadActiveFile(); });
  $('#fileTabs').addEventListener('click', event => { const button = event.target.closest('[data-file]'); if (!button) return; persistEditorToState(); state.activeFile = Number(button.dataset.file); loadActiveFile(); });
  $('#addFileButton').addEventListener('click', addFile);
  $('#renameFileButton').addEventListener('click', renameActiveFile);
  $('#duplicateFileButton').addEventListener('click', duplicateActiveFile);
  $('#deleteFileButton').addEventListener('click', requestDeleteActiveFile);
  $('#codeEditor').addEventListener('input', () => { persistEditorToState(); updateEditorUI(); scheduleSave(); });
  $('#codeEditor').addEventListener('click', updateEditorUI);
  $('#codeEditor').addEventListener('keyup', updateEditorUI);
  $('#codeEditor').addEventListener('scroll', () => { $('#lineNumbers').scrollTop = $('#codeEditor').scrollTop; });
  $('#codeEditor').addEventListener('keydown', event => {
    if (event.key === 'Tab') { event.preventDefault(); const editor = event.target, start = editor.selectionStart; editor.setRangeText('  ', start, editor.selectionEnd, 'end'); editor.dispatchEvent(new Event('input')); }
  });
  $('#languageSelect').addEventListener('change', event => { const file = state.activeProject.files[state.activeFile]; file.language = event.target.value; state.activeProject.language = event.target.value; updateEditorUI(); scheduleSave(); });
  $('#findCodeButton').addEventListener('click', openFindPanel);
  $('#findInput').addEventListener('keydown', event => { if (event.key === 'Enter') findCode(event.shiftKey ? -1 : 1); });
  $('#replaceInput').addEventListener('keydown', event => { if (event.key === 'Enter') replaceCodeSelection(); });
  $('#findPrevButton').addEventListener('click', () => findCode(-1));
  $('#findNextButton').addEventListener('click', () => findCode(1));
  $('#replaceOneButton').addEventListener('click', replaceCodeSelection);
  $('#replaceAllButton').addEventListener('click', replaceAllCode);
  $('#closeFindButton').addEventListener('click', closeFindPanel);
  $('#runCodeButton').addEventListener('click', runActiveCode);
  $('#clearConsoleButton').addEventListener('click', clearConsole);
  $('#closeConsoleButton').addEventListener('click', () => { stopCodeWorker(); closeConsole(); });
  $('#saveCodeButton').addEventListener('click', () => saveActiveProject());
  $('#exportCodeButton').addEventListener('click', async () => { persistEditorToState(); if (await window.ukra.exportProject(state.activeProject)) showToast('Проєкт експортовано'); });

  $('#spreadsheet').addEventListener('focusin', event => { const cell = event.target.closest('.cell.data'); if (cell) { selectCell(cell); cell.textContent = cell.dataset.raw || ''; } });
  $('#spreadsheet').addEventListener('focusout', event => {
    const cell = event.target.closest('.cell.data');
    if (!cell) return;
    commitCell(cell, cell.textContent.replace(/\r\n?/g, '\n'));
  });
  $('#spreadsheet').addEventListener('input', event => { const cell = event.target.closest('.cell.data'); if (cell) $('#formulaBar').value = cell.textContent; });
  $('#spreadsheet').addEventListener('keydown', event => {
    const cell = event.target.closest('.cell.data');
    if (!cell) return;
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      commitCell(cell, cell.textContent.replace(/\r\n?/g, '\n'));
      cell.textContent = cell.dataset.raw || '';
      if (event.key === 'Enter') moveFromCell(cell, event.shiftKey ? -1 : 1, 0);
      else moveFromCell(cell, 0, event.shiftKey ? -1 : 1);
    }
  });
  $('#spreadsheet').addEventListener('paste', event => {
    const cell = event.target.closest('.cell.data');
    const text = event.clipboardData?.getData('text/plain') || '';
    if (cell && (text.includes('\t') || /\r?\n/.test(text)) && pasteSheetMatrix(cell, text)) {
      event.preventDefault();
      cell.textContent = cell.dataset.raw || '';
    }
  });
  $('#formulaBar').addEventListener('input', event => { if (state.selectedCell) state.selectedCell.textContent = event.target.value; });
  $('#formulaBar').addEventListener('keydown', event => { if (event.key === 'Enter' && state.selectedCell) { commitCell(state.selectedCell, event.target.value); state.selectedCell.focus(); } });
  $('#undoSheetButton').addEventListener('click', undoSheet);
  $('#redoSheetButton').addEventListener('click', redoSheet);
  $$('.sheet-toolbar [data-format]').forEach(button => button.addEventListener('click', () => applyCellFormat(button.dataset.format)));
  $('#currencyButton').addEventListener('click', () => { if (state.selectedCell) commitCell(state.selectedCell, `${state.selectedCell.dataset.raw || state.selectedCell.textContent} ₴`); });
  $('#percentButton').addEventListener('click', () => { if (state.selectedCell) commitCell(state.selectedCell, `${state.selectedCell.dataset.raw || state.selectedCell.textContent}%`); });
  $('#sheetProjectName').addEventListener('input', scheduleSave);
  $('#importCsvButton').addEventListener('click', importCsv);
  $('#exportCsvButton').addEventListener('click', exportCsv);
  $('#saveSheetButton').addEventListener('click', () => saveActiveProject());
  $('#exportSheetButton').addEventListener('click', async () => { collectSheetData(); if (await window.ukra.exportProject(state.activeProject)) showToast('Таблицю експортовано'); });

  $('#documentProjectName').addEventListener('input', scheduleSave);
  $('#documentEditor').addEventListener('input', () => { updateDocumentStats(); scheduleSave(); });
  $('#documentEditor').addEventListener('paste', event => {
    event.preventDefault();
    document.execCommand('insertText', false, event.clipboardData?.getData('text/plain') || '');
  });
  $('#documentEditor').addEventListener('drop', event => event.preventDefault());
  $$('.document-toolbar [data-doc-command]').forEach(button => {
    button.addEventListener('pointerdown', event => event.preventDefault());
    button.addEventListener('click', () => applyDocumentCommand(button.dataset.docCommand));
  });
  $('#documentBlockFormat').addEventListener('change', event => applyDocumentCommand('formatBlock', event.target.value));
  $('#documentClearFormatButton').addEventListener('pointerdown', event => event.preventDefault());
  $('#documentClearFormatButton').addEventListener('click', () => applyDocumentCommand('removeFormat'));
  $('#saveDocumentButton').addEventListener('click', () => saveActiveProject());
  $('#exportDocumentTxtButton').addEventListener('click', () => exportDocument('txt'));
  $('#exportDocumentHtmlButton').addEventListener('click', () => exportDocument('html'));

  $('#boardProjectName').addEventListener('input', scheduleSave);
  $('#addBoardTaskButton').addEventListener('click', () => openTaskModal());
  $('#addBoardColumnButton').addEventListener('click', () => openRenameModal({ kind: 'new-column', value: 'New column' }));
  $('#saveBoardButton').addEventListener('click', () => saveActiveProject());
  $('#kanbanBoard').addEventListener('click', event => {
    const action = event.target.closest('[data-board-action]');
    if (!action) return;
    const columnId = action.dataset.columnId;
    const taskId = action.dataset.taskId;
    if (action.dataset.boardAction === 'add-task') openTaskModal(columnId);
    if (action.dataset.boardAction === 'edit-task') openTaskModal(columnId, taskId);
    if (action.dataset.boardAction === 'delete-task') deleteBoardTask(columnId, taskId);
    if (action.dataset.boardAction === 'rename-column') {
      const column = state.activeProject.columns.find(item => item.id === columnId);
      if (column) openRenameModal({ kind: 'column', id: columnId, value: column.title });
    }
    if (action.dataset.boardAction === 'delete-column') deleteBoardColumn(columnId);
  });
  $('#kanbanBoard').addEventListener('dragstart', event => {
    const card = event.target.closest('.board-card');
    if (!card) return;
    state.dragTask = { taskId: card.dataset.taskId, columnId: card.dataset.columnId };
    card.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', card.dataset.taskId);
  });
  $('#kanbanBoard').addEventListener('dragover', event => { const list = event.target.closest('[data-drop-column]'); if (list) { event.preventDefault(); list.classList.add('drag-over'); } });
  $('#kanbanBoard').addEventListener('dragleave', event => { const list = event.target.closest('[data-drop-column]'); if (list && !list.contains(event.relatedTarget)) list.classList.remove('drag-over'); });
  $('#kanbanBoard').addEventListener('drop', event => {
    const list = event.target.closest('[data-drop-column]');
    if (!list || !state.dragTask) return;
    event.preventDefault(); moveBoardTask(state.dragTask.taskId, state.dragTask.columnId, list.dataset.dropColumn); state.dragTask = null;
  });
  $('#kanbanBoard').addEventListener('dragend', () => { state.dragTask = null; $$('.board-card.dragging').forEach(card => card.classList.remove('dragging')); $$('.board-card-list.drag-over').forEach(list => list.classList.remove('drag-over')); });

  $('#canvasProjectName').addEventListener('input', scheduleSave);
  $('#designSelectButton').addEventListener('click', () => selectDesignObject(null));
  $('#addTextButton').addEventListener('click', () => addDesignObject('text'));
  $('#addRectButton').addEventListener('click', () => addDesignObject('rect'));
  $('#addEllipseButton').addEventListener('click', () => addDesignObject('ellipse'));
  $('#importDesignImageButton').addEventListener('click', importDesignImage);
  $('#undoCanvasButton').addEventListener('click', undoCanvas);
  $('#redoCanvasButton').addEventListener('click', redoCanvas);
  $('#saveCanvasButton').addEventListener('click', () => saveActiveProject());
  $('#exportCanvasButton').addEventListener('click', exportCanvasPng);
  $('#fitDesignButton').addEventListener('click', () => { state.designAutoFit = true; fitDesignToStage(); });
  $('#designZoom').addEventListener('input', event => {
    state.designAutoFit = false;
    state.designZoom = Math.min(1.5, Math.max(.25, Number(event.target.value) / 100));
    renderDesignEditor();
  });
  $('#designBackground').addEventListener('change', event => {
    if (state.activeProject.artboard.background === event.target.value) return;
    recordDesignHistory();
    state.activeProject.artboard.background = event.target.value;
    renderDesignEditor();
    scheduleSave();
  });
  ['designX', 'designY', 'designWidth', 'designHeight', 'designText', 'designFontFamily', 'designFontSize', 'designFill', 'designStroke', 'designStrokeWidth', 'designOpacity']
    .forEach(controlId => $(`#${controlId}`).addEventListener('change', applyDesignProperties));
  $('#designOpacity').addEventListener('input', event => { $('#designOpacityValue').textContent = event.target.value + '%'; });
  $('#duplicateDesignObjectButton').addEventListener('click', duplicateDesignObject);
  $('#deleteDesignObjectButton').addEventListener('click', deleteDesignObject);
  $('#designLayerBackButton').addEventListener('click', () => moveDesignLayer(-1));
  $('#designLayerForwardButton').addEventListener('click', () => moveDesignLayer(1));
  $('#designObjects').addEventListener('pointerdown', event => {
    const object = event.target.closest('.design-object');
    if (object) beginDesignInteraction(event, object.dataset.objectId);
  });
  $('#designObjects').addEventListener('dblclick', event => {
    const object = event.target.closest('.design-object.text');
    if (!object) return;
    selectDesignObject(object.dataset.objectId);
    $('#designText').focus();
    $('#designText').select();
  });
  $('#designSelection').addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-resize]');
    if (!handle) return;
    event.stopPropagation();
    beginDesignInteraction(event, state.selectedObjectId, handle.dataset.resize);
  });
  $('#designStage').addEventListener('pointerdown', event => {
    if (!event.target.closest('.design-object') && !event.target.closest('.design-selection')) selectDesignObject(null);
  });
  $('#designStage').addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    state.designAutoFit = false;
    state.designZoom = Math.min(1.5, Math.max(.25, state.designZoom + (event.deltaY < 0 ? .05 : -.05)));
    renderDesignEditor();
  }, { passive: false });
  if ('ResizeObserver' in window) {
    state.designResizeObserver = new ResizeObserver(() => {
      if (state.designAutoFit && $('#canvasView').classList.contains('active')) requestAnimationFrame(fitDesignToStage);
    });
    state.designResizeObserver.observe($('#designStage'));
  } else window.addEventListener('resize', () => { if (state.designAutoFit) requestAnimationFrame(fitDesignToStage); });
  $('#designLayers').addEventListener('click', event => {
    const layer = event.target.closest('[data-layer-id]');
    if (layer) selectDesignObject(layer.dataset.layerId);
  });
  document.addEventListener('pointermove', moveDesignInteraction);
  document.addEventListener('pointerup', endDesignInteraction);
  document.addEventListener('pointercancel', endDesignInteraction);

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') { closeFindPanel(); closeRenameModal(); closeTaskModal(); closeSettingsModal(); closeModal(); closeDeleteModal(); closeProjectMenu(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && ['codeView', 'sheetView', 'documentView', 'boardView', 'canvasView'].some(view => $(`#${view}`).classList.contains('active'))) { event.preventDefault(); saveActiveProject(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && $('#codeView').classList.contains('active')) { event.preventDefault(); openFindPanel(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'h' && $('#codeView').classList.contains('active')) { event.preventDefault(); openFindPanel('replace'); }
    const editingCell = document.activeElement?.matches?.('.cell.data') || document.activeElement === $('#formulaBar');
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && $('#sheetView').classList.contains('active') && !editingCell) { event.preventDefault(); undoSheet(); }
    if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === 'y' || (event.shiftKey && event.key.toLowerCase() === 'z')) && $('#sheetView').classList.contains('active') && !editingCell) { event.preventDefault(); redoSheet(); }
    const editingText = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    const canvasActive = $('#canvasView').classList.contains('active');
    const commandKey = event.ctrlKey || event.metaKey;
    if (commandKey && !event.shiftKey && event.key.toLowerCase() === 'z' && canvasActive && !editingText) { event.preventDefault(); undoCanvas(); }
    if (commandKey && (event.key.toLowerCase() === 'y' || (event.shiftKey && event.key.toLowerCase() === 'z')) && canvasActive && !editingText) { event.preventDefault(); redoCanvas(); }
    if (commandKey && event.key.toLowerCase() === 'd' && canvasActive && !editingText) { event.preventDefault(); duplicateDesignObject(); }
    if (!commandKey && ['Delete', 'Backspace'].includes(event.key) && canvasActive && !editingText) { event.preventDefault(); deleteDesignObject(); }
    if (!commandKey && canvasActive && !editingText && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const distance = event.shiftKey ? 10 : 1;
      nudgeDesignObject(event.key === 'ArrowLeft' ? -distance : event.key === 'ArrowRight' ? distance : 0, event.key === 'ArrowUp' ? -distance : event.key === 'ArrowDown' ? distance : 0);
    }
    if (event.key === 'Escape' && canvasActive && !editingText && state.selectedObjectId) selectDesignObject(null);
  });
}

async function init() {
  const options = Object.entries(languages).map(([value, info]) => `<option value="${value}">${info.label}</option>`).join('');
  $('#newProjectLanguage').innerHTML = options;
  $('#languageSelect').innerHTML = options;
  if (!localStorage.getItem(SETTINGS_KEY)) {
    const legacyTheme = localStorage.getItem('ukra-theme');
    if (legacyTheme === 'light' || legacyTheme === 'dark') appSettings.theme = legacyTheme;
  }
  applySettings();
  state.projects = await window.ukra.listProjects();
  renderProjects();
  setupEvents();
  initUpdateUI();
}

window.ukraNavigate = showView;
window.ukraToast = showToast;
init();
