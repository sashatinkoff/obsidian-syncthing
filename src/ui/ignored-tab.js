'use strict';
/** Редактор общих правил Syncthing из .stglobalignore. */

const { Notice } = require('obsidian');
const { button, icon, emptyState } = require('./dom');
const { createFolderSource } = require('../io/sources');
const { getManagedRules, setManagedRules, normalizeRule } = require('../io/ignore-rules');
const { pickIgnoreEntry } = require('./folder-picker');

function renderIgnoredTab(view, el) {
  const core = view.core;
  const folders = core.foldersHere();
  const page = el.createDiv('scr-ignored-page');
  const intro = page.createDiv('scr-ignored-intro');
  intro.createDiv({ cls: 'scr-section-title', text: 'Игнорируемые файлы и папки' });
  intro.createDiv({ cls: 'scr-muted', text: 'Правила хранятся в .stglobalignore и подключаются через #include из локального .stignore. Файл с правилами синхронизируется между устройствами.' });
  const summary = page.createDiv('scr-ignored-summary');
  icon(summary, 'eye-off');
  const summaryText = summary.createSpan({ text: 'Читаю правила…' });

  if (!folders.length) {
    summaryText.setText('0 исключений');
    emptyState(page, { ico: 'folder-open', title: 'Нет подключённых папок', text: 'Добавьте внешнюю папку в настройках плагина, чтобы управлять её исключениями.' });
    return;
  }

  let total = 0;
  const updateSummary = () => {
    summaryText.setText(`${total.toLocaleString('ru-RU')} ${total === 1 ? 'исключение' : 'исключений'}`);
  };

  for (const folder of folders) {
    const source = createFolderSource(view.app, folder);
    const card = page.createDiv('scr-ignored-folder');
    const head = card.createDiv('scr-ignored-folder-head');
    icon(head.createDiv('scr-ignored-folder-icon'), 'folder');
    const heading = head.createDiv('scr-ignored-folder-title');
    heading.createDiv({ cls: 'scr-source-name', text: folder.label || folder.path.split(/[\\/]/).filter(Boolean).pop() || folder.path });
    heading.createDiv({ cls: 'scr-source-meta', text: folder.path });
    const count = head.createDiv({ cls: 'scr-ignored-count', text: '…' });
    if (folder.enabled === false) count.setAttr('title', 'Проверка этой папки отключена');
    const list = card.createDiv('scr-ignored-list');
    const renderRows = (rules) => {
      list.empty();
      if (!rules.length) list.createDiv({ cls: 'scr-muted scr-ignored-empty', text: 'В этой папке пока нет правил плагина.' });
      rules.forEach((rule, index) => {
        const row = list.createDiv('scr-ignored-row');
        icon(row.createDiv('scr-ignored-file-icon'), rule.includes('*') || rule.includes('?') ? 'asterisk' : 'file');
        row.createDiv({ cls: 'scr-ignored-path', text: rule });
        button(row, {
          icon: 'trash-2', title: 'Убрать правило из .stglobalignore', variant: 'ghost',
          onClick: async () => {
            try {
              const next = [...rules]; next.splice(index, 1);
              await setManagedRules(source, next);
              rules = next; total = Math.max(0, total - 1); count.setText(String(rules.length));
              updateSummary(); renderRows(rules); view.renderHeader(); await core.rescan();
            } catch (e) { new Notice(`Не удалось изменить .stglobalignore: ${e.message || e}`); }
          },
        });
      });
    };

    const addRule = async (value, input) => {
      const rule = normalizeRule(value);
      if (!rule) return;
      try {
        const current = await getManagedRules(source);
        if (current.includes(rule)) { new Notice('Это правило уже есть в списке'); return; }
        current.push(rule);
        await setManagedRules(source, current);
        total += 1; count.setText(String(current.length)); updateSummary(); renderRows(current);
        if (input) input.value = '';
        view.renderHeader(); await core.rescan();
      } catch (e) { new Notice(`Не удалось записать правило: ${e.message || e}`); }
    };

    getManagedRules(source).then((rules) => {
      total += rules.length; count.setText(String(rules.length)); updateSummary(); renderRows(rules);
    }).catch((e) => {
      count.setText('!');
      list.empty();
      list.createDiv({ cls: 'scr-banner scr-banner-error', text: `Не удалось прочитать правила: ${e.message || e}` });
      updateSummary();
    });

    const add = card.createDiv('scr-ignored-add');
    const input = add.createEl('input', { type: 'text', placeholder: 'путь/к/файлу, /папка или *.tmp' });
    input.setAttr('aria-label', `Добавить правило для ${folder.label || folder.path}`);
    const addButton = button(add, { text: 'Добавить', icon: 'plus', variant: 'soft', onClick: () => addRule(input.value, input) });
    button(add, { text: 'Выбрать…', icon: 'folder-open', variant: 'soft', onClick: async () => {
      const picked = await pickIgnoreEntry(view.app, folder);
      if (picked) await addRule(picked, input);
    } });
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') addButton.click(); });
    add.createDiv({ cls: 'scr-muted scr-ignored-hint', text: 'Путь задаётся относительно корня Syncthing. Для точного пути используется начальный /. * соответствует части имени, ** — также разделителям каталогов.' });
  }
}

module.exports = { renderIgnoredTab };
