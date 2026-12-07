'use strict';
const catalog = require('./command-registry.json');
const entries = Object.freeze(catalog.commands.map((entry) => Object.freeze({ ...entry, aliases: Object.freeze(entry.aliases || []) })));
const index = new Map();
for (const entry of entries) {
  if (entry.subcommand) continue;
  for (const token of [entry.command, ...entry.aliases]) {
    const key = String(token).trim().toLowerCase();
    if (index.has(key)) throw new Error(`Duplicate command registry token: ${key}`);
    index.set(key, entry);
  }
}
function resolve(token) { return index.get(String(token || '').trim().toLowerCase()) || null; }
function localized(entry, field, language = 'en') {
  const values = entry?.[field];
  return values?.[language] || values?.en || '';
}
function categoryLabel(category, language = 'en') {
  const values = catalog.categories?.[category];
  return values?.[language] || values?.en || String(category || '');
}
function list(options = {}) {
  const category = options.category || null;
  const visibility = options.visibility || 'public';
  return entries.filter((entry) => (!category || entry.category === category)
    && (visibility === 'all' || (visibility === 'owner' ? entry.visibility === 'owner' : entry.visibility === 'public'))
    && (!options.includeSubcommands ? !entry.subcommand : true));
}
function ownerCommands() { return entries.filter((entry) => entry.visibility === 'owner'); }
function rankedGames() { return entries.filter((entry) => entry.category === 'games' && entry.ranked === true && !entry.subcommand); }
function privatePlayGames() { return entries.filter((entry) => entry.category === 'games' && entry.privatePlay === true && !entry.subcommand); }
function gameCommandTokens() { return [...new Set(list({ category: 'games', visibility: 'public' }).flatMap((entry) => [entry.command, ...entry.aliases]))]; }
function ownerCommandRoots() {
  const roots = new Set(ownerCommands().filter((entry) => !entry.subcommand).map((entry) => entry.command));
  for (const entry of entries) if (entry.ownerAccess) roots.add(entry.command);
  return roots;
}
function groups(language = 'en', options = {}) {
  const result = {};
  for (const category of Object.keys(catalog.categories)) {
    const rows = list({ category, visibility: options.visibility || 'public', includeSubcommands: false });
    if (!rows.length) continue;
    result[category] = rows.map((entry) => ({
      id: entry.id, cmd: entry.usage, command: entry.command, aliases: [...entry.aliases],
      title: localized(entry, 'title', language), desc: localized(entry, 'description', language),
      access: entry.access, contexts: [...entry.contexts],
    }));
  }
  return result;
}
function validate() {
  const errors = [];
  for (const entry of entries) {
    for (const field of ['ar', 'en']) {
      if (!entry.title?.[field] || !entry.description?.[field] || !String(entry.title[field]).trim() || !String(entry.description[field]).trim()) errors.push(`${entry.id}: missing ${field} title/description`);
    }
    if (!catalog.categories[entry.category]) errors.push(`${entry.id}: unknown category ${entry.category}`);
    if (!entry.command || !entry.usage || !entry.access || !entry.visibility) errors.push(`${entry.id}: incomplete command metadata`);
    if (entry.privatePlay && entry.category !== 'games') errors.push(`${entry.id}: privatePlay is only valid for game entries`);
    if (entry.ranked && (entry.category !== 'games' || !entry.privatePlay)) errors.push(`${entry.id}: ranked games must also be private-play game entries`);
    if (entry.ownerSyntax) for (const locale of ['ar', 'en']) if (!Array.isArray(entry.ownerSyntax[locale]) || !entry.ownerSyntax[locale].length || entry.ownerSyntax[locale].some((syntax) => !String(syntax).trim())) errors.push(`${entry.id}: owner syntax is missing ${locale}`);
  }
  for (const feature of catalog.helpFeatures || []) for (const locale of ['ar', 'en']) if (!feature.title?.[locale] || !feature.description?.[locale]) errors.push(`${feature.id}: help feature copy is missing ${locale}`);
  return { valid: errors.length === 0, errors, commandCount: entries.filter((e) => !e.subcommand).length, tokenCount: index.size };
}
module.exports = { catalog, entries, resolve, localized, categoryLabel, list, ownerCommands, rankedGames, privatePlayGames, gameCommandTokens, ownerCommandRoots, groups, validate };
