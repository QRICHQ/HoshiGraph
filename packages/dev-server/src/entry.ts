import { readdir } from 'node:fs/promises'
import path from 'node:path'

/** Project theme files, loaded after the default theme in file-name order (D172). */
export async function themeImports(root: string): Promise<string> {
  try {
    const entries = await readdir(path.join(root, 'theme'), { withFileTypes: true })
    return entries
      .filter(
        (entry) => entry.isFile() && entry.name.endsWith('.css') && !entry.name.startsWith('.'),
      )
      .map((entry) => entry.name)
      .sort()
      .map((name) => `import ${JSON.stringify(`/theme/${name}`)};`)
      .join(' ')
  } catch {
    return ''
  }
}
export const escapeHtml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

export function htmlShell(title: string, body: string): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${escapeHtml(title)}</title><style>html,body,#game{width:100%;height:100%;margin:0}body{background:#111;color:white}</style></head><body>${body}</body></html>`
}

function gameImports(themes: string): string {
  return `import '@hoshigraph/ui-kit/default.css'; ${themes}
import { startGame } from '@hoshigraph/runtime';
import game from 'virtual:hoshi/game';
const element = document.getElementById('game');`
}

export function productionEntry(themes: string): string {
  return `${gameImports(themes)}
await startGame({ element, game, dev: false });`
}

/** Development-only virtual entry: browser transport and HMR boundary never enter production. */
export function developmentEntry(
  themes: string,
  connection: { url: string; token: string },
  root: string,
): string {
  return `${gameImports(themes)}
import { attachDevtools } from '@hoshigraph/devtools';
const handle = await startGame({ element, game, dev: true });
const detach = attachDevtools({ handle, element, root: ${JSON.stringify(root)} });
const debug = handle.debug();
const socket = new WebSocket(${JSON.stringify(`${connection.url}?token=${connection.token}&role=page`)});
let sequence = 0;
const pending = new Map();
const opened = new Promise((resolve, reject) => { socket.addEventListener('open', resolve, {once:true}); socket.addEventListener('error', () => reject(new Error('Debug connection failed')), {once:true}); });
opened.catch(() => {});
async function request(method, params = {}) {
  await opened;
  if (socket.readyState !== WebSocket.OPEN) throw new Error('Debug server disconnected');
  return new Promise((resolve, reject) => { const id = 'page:' + ++sequence; pending.set(id, {resolve, reject}); socket.send(JSON.stringify({jsonrpc:'2.0', id, method, params})); });
}
debug.connect({list: () => request('presets.list'), read: name => request('presets.read', {name}), write: (name, preset) => request('presets.write', {name, preset})});
const unsubscribe = debug.subscribe(event => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({jsonrpc:'2.0', ...event})); });
socket.addEventListener('message', async event => {
  const message = JSON.parse(event.data);
  if (!message.method) {
    const item = pending.get(message.id);
    if (item) { pending.delete(message.id); message.error ? item.reject(new Error(message.error.message)) : item.resolve(message.result); }
    return;
  }
  try { const result = await debug.handle(message.method, message.params); if ('id' in message) socket.send(JSON.stringify({jsonrpc:'2.0', id:message.id, result})); }
  catch (error) { if ('id' in message) socket.send(JSON.stringify({jsonrpc:'2.0', id:message.id, error:{code:error.code ?? -32603, message:error.message}})); }
});
socket.addEventListener('close', () => { for (const item of pending.values()) item.reject(new Error('Debug server disconnected')); pending.clear(); });
if (import.meta.hot) {
  import.meta.hot.accept('virtual:hoshi/game', next => { if (next) { try { const report = handle.reload(next.default); window.dispatchEvent(new CustomEvent('hoshi:reloaded', {detail:report})); } catch (error) { handle.diagnostics([{code:'HS5401', severity:'error', message:error.message}]); } } });
  import.meta.hot.on('hoshi:diagnostics', list => handle.diagnostics(list));
  import.meta.hot.dispose(() => { detach(); unsubscribe(); socket.close(); handle.destroy(); });
}
`
}

export function captureEntry(themes: string): string {
  return `import '@hoshigraph/ui-kit/default.css'; ${themes}
import { startCapture } from '@hoshigraph/runtime';
import game from 'virtual:hoshi/game';
await startCapture({ element: document.getElementById('game'), game });`
}
