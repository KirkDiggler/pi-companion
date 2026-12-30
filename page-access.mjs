// Only connected sessions can read each other's current Page sections.
import { read, currentRevision } from './artifact.mjs';
import { sections, selectSection } from './page-tools.mjs';

export function pageAccess(sessions, readPage = read, readRevision = currentRevision) {
  const live = entry => entry && (!entry.socket || (!entry.socket.destroyed && !entry.socket.writableEnded));
  async function tool(reader, operation, args = {}) {
    if (operation === 'set_session_pitch') {
      const entry = sessions.get(reader);
      if (!live(entry)) throw Error('Page access denied.');
      if (!args || typeof args !== 'object' || Array.isArray(args) ||
          Object.keys(args).length !== 1 || !Object.hasOwn(args, 'pitch') ||
          typeof args.pitch !== 'string' || [...args.pitch].length > 180 ||
          /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(args.pitch))
        throw Error('Invalid pitch: use one line up to 180 characters.');
      entry.pitch = args.pitch.trim();
      return { pitch: entry.pitch };
    }
    if (operation === 'list_sessions') {
      if (!live(sessions.get(reader)) || !args || typeof args !== 'object' || Object.keys(args).length)
        throw Error('Invalid request.');
      return { sessions: [...sessions].flatMap(([source, entry]) =>
        source !== reader && live(entry) ? [{ source, name: entry.name, pitch: entry.pitch ?? '' }] : []) };
    }
    const source = args?.source;
    const sourceEntry = sessions.get(source), readerEntry = sessions.get(reader);
    const authorized = () => typeof source === 'string' && source !== reader &&
      sessions.get(source) === sourceEntry && sessions.get(reader) === readerEntry && live(sourceEntry) && live(readerEntry);
    if (!authorized() || !['list_sections', 'get_section'].includes(operation)) throw Error('Page access denied.');
    const allowed = operation === 'list_sections' ? ['source'] : ['source','name','index','revision'];
    if (Object.keys(args).some(k => !allowed.includes(k))) throw Error('Invalid request.');
    if (args.revision !== undefined && (typeof args.revision !== 'string' || !args.revision)) throw Error('Invalid revision.');
    let page, current;
    try {
      if (!(await sourceEntry.ready ?? true)) throw Error();
      if (!authorized()) throw Error();
      page = await readPage(sourceEntry.session);
      if (!authorized()) throw Error();
      current = await readRevision(sourceEntry.session);
    } catch {
      if (!authorized()) throw Error('Page access denied.');
      throw Error('Page unavailable.');
    }
    if (!authorized()) throw Error('Page access denied.');
    const revision = page.current || 'new';
    if ((current || 'new') !== revision || (args.revision !== undefined && args.revision !== revision))
      throw Error('Stale Page revision.');
    const headings = sections(page.text);
    const meta = ({ index, name, level }) => ({ index, name, level });
    if (operation === 'list_sections') return { source, revision, sections: headings.map(meta) };
    const selected = selectSection(headings, args);
    return { source, revision, ...meta(selected), markdown: page.text.slice(selected.body, selected.end) };
  }
  return { tool };
}
