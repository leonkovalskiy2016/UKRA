const APP = Object.freeze({
  version: '0.6.0-beta.3',
  releaseTag: 'v0.6.0-beta.3',
  windowsAsset: 'UKRA-Setup-0.6.0-beta.3.exe',
  macAsset: 'UKRA-0.6.0-beta.3-mac-universal.zip'
});

function releaseBaseUrl() {
  const githubPages = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i);
  const repository = location.pathname.split('/').filter(Boolean)[0];
  if (githubPages && repository) {
    return `https://github.com/${githubPages[1]}/${repository}/releases/download/${APP.releaseTag}`;
  }
  return '';
}

const releaseBase = releaseBaseUrl();
document.querySelectorAll('[data-download="windows"]').forEach(link => {
  link.href = releaseBase ? `${releaseBase}/${APP.windowsAsset}` : `downloads/${APP.windowsAsset}`;
});
document.querySelectorAll('[data-download="mac"]').forEach(link => {
  link.href = releaseBase ? `${releaseBase}/${APP.macAsset}` : '#download';
  if (!releaseBase) link.setAttribute('aria-disabled', 'true');
});

document.querySelectorAll('[data-version]').forEach(element => {
  element.textContent = 'Версія ' + APP.version;
});

document.querySelector('#year').textContent = String(new Date().getFullYear());

const tabs = [...document.querySelectorAll('[role="tab"][data-demo]')];
const titles = { design: 'Постер', code: 'Мій застосунок', sheet: 'План витрат' };

function selectDemo(name, focusTab = false) {
  tabs.forEach(tab => {
    const selected = tab.dataset.demo === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focusTab) tab.focus();
  });

  document.querySelectorAll('.demo-panel').forEach(panel => {
    const selected = panel.id === 'panel-' + name;
    panel.hidden = !selected;
    panel.classList.toggle('active', selected);
  });

  document.querySelector('#demo-title').textContent = titles[name];
}

tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectDemo(tab.dataset.demo));
  tab.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    selectDemo(tabs[next].dataset.demo, true);
  });
});
