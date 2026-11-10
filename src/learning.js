import { eraSummaries, events, placeAliases, placeNotes } from './data/learning.js';

const noteEntries = Object.entries(placeNotes);
const eventsById = new Map(events.map((event) => [event.id, event]));

function norm(value) {
  return String(value || '').trim().toLowerCase();
}

function includesText(value, query) {
  return norm(value).includes(norm(query));
}

export function getEraSummary(era) {
  return eraSummaries[era] || '选择年份或地点，查看与当前历史地图相关的学习线索。';
}

export function getEventsForEra(era, limit = 4) {
  return events.filter((event) => event.era === era).slice(0, limit);
}

export function getEventById(id) {
  return eventsById.get(id) || null;
}

export function getAllEvents() {
  return events.slice();
}

export function findPlaceNote(input) {
  const q = norm(input);
  if (!q) return null;
  for (const [key, note] of noteEntries) {
    if (key === q || includesText(note.title, q) || note.matchNames.some((name) => includesText(name, q) || includesText(q, name))) {
      return { key, ...note };
    }
  }
  const alias = placeAliases.find((item) => includesText(item.query, q) || item.names.some((name) => includesText(name, q) || includesText(q, name)));
  if (!alias) return null;
  const note = placeNotes[alias.canonical];
  return note ? { key: alias.canonical, ...note } : null;
}

export function getRelatedEvents(note) {
  if (!note || !Array.isArray(note.relatedEvents)) return [];
  return note.relatedEvents.map((id) => eventsById.get(id)).filter(Boolean);
}

/** Curated city histories require a matching modern location, not just a shared name. */
export function findPlaceNoteForRecord(properties) {
  if (!properties || properties._id != null) return null;
  const modern = norm(properties.modern_name);
  if (!modern) return null;
  const note = findPlaceNote(properties.name);
  return note?.modernNames?.some(name => modern.includes(norm(name))) ? note : null;
}

export function searchLearning(query) {
  const q = norm(query);
  if (!q) return [];
  const results = [];
  const seen = new Set();

  for (const [key, note] of noteEntries) {
    const text = [note.title, note.summary, ...note.matchNames].join(' ');
    if (!includesText(text, q)) continue;
    seen.add(`place:${key}`);
    results.push({
      kind: 'place-note',
      key,
      title: note.title,
      subtitle: note.matchNames.slice(0, 4).join(' / '),
      focusName: note.preferredName || note.matchNames[0],
      note,
    });
  }

  for (const alias of placeAliases) {
    if (!includesText(alias.query, q) && !alias.names.some((name) => includesText(name, q) || includesText(q, name))) continue;
    if (seen.has(`place:${alias.canonical}`)) continue;
    const note = placeNotes[alias.canonical];
    if (!note) continue;
    seen.add(`place:${alias.canonical}`);
    results.push({
      kind: 'place-note',
      key: alias.canonical,
      title: note.title,
      subtitle: `别名：${[alias.query, ...alias.names].slice(0, 4).join(' / ')}`,
      focusName: note.preferredName || alias.names[0],
      note,
    });
  }

  for (const event of events) {
    const text = [event.title, event.summary, event.era, event.year, ...event.tags, ...event.locations].join(' ');
    if (!includesText(text, q)) continue;
    results.push({
      kind: 'event',
      key: event.id,
      title: event.title,
      subtitle: `${event.year} · ${event.era}`,
      event,
      focusName: event.focus?.name || event.locations[0],
    });
  }

  return results.slice(0, 8);
}

export function getAliasNamesForQuery(query) {
  const q = norm(query);
  if (!q) return [];
  const names = [];
  for (const alias of placeAliases) {
    if (!includesText(alias.query, q) && !alias.names.some((name) => includesText(name, q) || includesText(q, name))) continue;
    names.push(...alias.names);
  }
  const note = findPlaceNote(query);
  if (note) names.push(...note.matchNames, note.preferredName);
  return [...new Set(names.filter(Boolean))];
}

export function getEventFocus(event) {
  if (!event) return null;
  return {
    year: event.year,
    name: event.focus?.name || event.locations[0],
    zoom: event.focus?.zoom || 7,
  };
}
