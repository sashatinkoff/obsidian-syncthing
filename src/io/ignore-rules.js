'use strict';

const SHARED_FILE = '.stglobalignore';
const LEGACY_SHARED_FILE = '.stignore.shared';
const INCLUDE_LINE = `#include ${SHARED_FILE}`;
const KEEP_LINE = `!${SHARED_FILE}`;
const LEGACY_INCLUDE_LINE = `#include ${LEGACY_SHARED_FILE}`;
const LEGACY_KEEP_LINE = `!${LEGACY_SHARED_FILE}`;
const START = '# >>> Syncthing Conflict Resolver: managed rules >>>';
const END = '# <<< Syncthing Conflict Resolver: managed rules <<<';

function normalizeRule(value) {
  return String(value || '').trim().replace(/\\/g, '/').replace(/^\/{2,}/, '/').replace(/\/+$/g, '');
}

function readManagedRules(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const start = lines.indexOf(START);
  const end = lines.indexOf(END);
  if (start < 0 || end <= start) return [];
  return lines.slice(start + 1, end)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

function updateManagedBlock(text, rules) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const start = lines.indexOf(START);
  const end = lines.indexOf(END);
  const block = [START, ...rules.map(normalizeRule).filter(Boolean), END];
  if (start >= 0 && end > start) lines.splice(start, end - start + 1, ...block);
  else {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.length) lines.push('');
    lines.push(...block);
  }
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

async function ensureLocalIgnore(source) {
  let text = '';
  if (await source.exists('.stignore')) text = await source.read('.stignore');
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  // Move our directives together to the beginning, before local catch-all patterns.
  // This guarantees that the shared file itself remains syncable and managed rules
  // are evaluated before any later broad patterns in the local .stignore.
  const cleaned = lines.filter((line) => {
    const value = line.trim();
    return value !== INCLUDE_LINE && value !== KEEP_LINE && value !== LEGACY_INCLUDE_LINE && value !== LEGACY_KEEP_LINE;
  });

  // Keep #escape= before every pattern; leading comments and blank lines are allowed.
  let insertAt = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const line = cleaned[i].trim();
    if (!line || line.startsWith('#')) {
      if (line.startsWith('#escape=')) insertAt = i + 1;
      continue;
    }
    break;
  }
  cleaned.splice(insertAt, 0, KEEP_LINE, INCLUDE_LINE);
  lines.splice(0, lines.length, ...cleaned);
  await source.write('.stignore', `${lines.join('\n').replace(/\n+$/, '')}\n`);
}

async function getManagedRules(source) {
  if (!source) throw new Error('Папка недоступна на этом устройстве');
  let text = '';
  if (await source.exists(SHARED_FILE)) text = await source.read(SHARED_FILE);
  else {
    text = updateManagedBlock('', []);
    await source.write(SHARED_FILE, text);
  }

  // Однократная бесшумная миграция правил предыдущей версии из .stignore.shared.
  // Сам старый файл не удаляем: он может содержать пользовательские данные.
  if (await source.exists(LEGACY_SHARED_FILE)) {
    const legacyText = await source.read(LEGACY_SHARED_FILE);
    const legacyRules = readManagedRules(legacyText);
    if (legacyRules.length) {
      const merged = readManagedRules(text);
      let changed = false;
      for (const rule of legacyRules) {
        if (!merged.includes(rule)) { merged.push(rule); changed = true; }
      }
      if (changed) {
        text = updateManagedBlock(text, merged);
        await source.write(SHARED_FILE, text);
      }
    }
  }

  await ensureLocalIgnore(source);
  return readManagedRules(text);
}

async function setManagedRules(source, rules) {
  if (!source) throw new Error('Папка недоступна на этом устройстве');
  let text = '';
  if (await source.exists(SHARED_FILE)) text = await source.read(SHARED_FILE);
  await source.write(SHARED_FILE, updateManagedBlock(text, rules));
  await ensureLocalIgnore(source);
}

async function addManagedRule(source, rule) {
  const value = normalizeRule(rule);
  if (!value) return false;
  const rules = await getManagedRules(source);
  if (rules.includes(value)) return false;
  rules.push(value);
  await setManagedRules(source, rules);
  return true;
}

function globRegex(pattern) {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') { out += '.*'; i++; }
      else out += '[^/]*';
    } else if (ch === '?') out += '[^/]';
    else out += ch.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
  }
  return out;
}

function ruleMatches(path, rawRule) {
  let rule = String(rawRule || '').trim();
  if (!rule || rule.startsWith('#')) return false;
  if (rule.startsWith('(?i)')) rule = rule.slice(4);
  if (rule.startsWith('(?d)')) rule = rule.slice(4);
  const rooted = rule.startsWith('/');
  if (rooted) rule = rule.slice(1);
  const re = new RegExp(`${rooted ? '^' : '(^|/)'}${globRegex(rule)}($|/)`, rawRule.startsWith('(?i)') ? 'i' : '');
  const parts = String(path || '').split('/').filter(Boolean);
  for (let i = 1; i <= parts.length; i++) {
    if (re.test(parts.slice(0, i).join('/'))) return true;
  }
  return false;
}

function isIgnoredByRules(path, rules) {
  let ignored = false;
  for (const raw of rules || []) {
    const rule = String(raw || '').trim();
    if (!rule) continue;
    const negated = rule.startsWith('!');
    const pattern = negated ? rule.slice(1) : rule;
    if (ruleMatches(path, pattern)) return !negated;
  }
  return ignored;
}

module.exports = {
  SHARED_FILE, LEGACY_SHARED_FILE, normalizeRule, readManagedRules, getManagedRules, setManagedRules,
  addManagedRule, isIgnoredByRules,
};
