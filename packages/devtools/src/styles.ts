/** Overlay styles, injected into the shadow root so project themes never reach them (D175). */
export const STYLES = `
:host { all: initial; }
.root {
  --bg: #17181c; --bg-2: #1f2127; --bg-3: #2a2d35; --line: #33363f;
  --fg: #e6e7ea; --fg-2: #a3a7b3; --fg-3: #6f7480;
  --accent: #6cb6ff; --ok: #5fd39a; --warn: #f2c14e; --error: #ff6b6b;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  position: fixed; inset: 0; pointer-events: none; z-index: 2147483000;
  font: 12px/1.45 system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
  color: var(--fg); -webkit-font-smoothing: antialiased;
}
.root * { box-sizing: border-box; }
.live { pointer-events: auto; }
button, input, select, textarea { font: inherit; color: inherit; }
button {
  background: var(--bg-3); border: 1px solid var(--line); border-radius: 4px;
  padding: 3px 8px; cursor: pointer;
}
button:hover:not(:disabled) { border-color: var(--fg-3); }
button:disabled { opacity: .45; cursor: default; }
button.primary { background: #23486e; border-color: #2f6297; }
button.link { background: none; border: 0; padding: 0; color: var(--accent); }
input, select, textarea {
  background: var(--bg); border: 1px solid var(--line); border-radius: 4px; padding: 3px 6px;
  min-width: 0;
}
input:focus, select:focus, textarea:focus, button:focus-visible {
  outline: 1px solid var(--accent); outline-offset: 0;
}
.mono { font-family: var(--mono); font-size: 11.5px; }
.dim { color: var(--fg-2); }
.faint { color: var(--fg-3); }
.err { color: var(--error); }

/* Collapsed status pill */
.pill {
  position: absolute; left: 10px; bottom: 10px; display: flex; align-items: center; gap: 8px;
  max-width: min(520px, calc(100vw - 20px)); padding: 4px 10px; border-radius: 999px;
  background: rgba(23,24,28,.88); border: 1px solid var(--line); cursor: pointer;
}
.pill .where { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.badge {
  display: inline-block; min-width: 18px; padding: 0 5px; border-radius: 9px; text-align: center;
  background: var(--error); color: #fff; font-weight: 600;
}
.badge.warn { background: var(--warn); color: #1b1b1b; }
.key { border: 1px solid var(--line); border-radius: 3px; padding: 0 4px; color: var(--fg-3); }

/* Docked panel */
.panel {
  position: absolute; top: 0; right: 0; bottom: 0; display: flex; flex-direction: column;
  background: var(--bg); border-left: 1px solid var(--line);
}
.head { padding: 8px 10px; border-bottom: 1px solid var(--line); display: grid; gap: 6px; }
.row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.grow { flex: 1; min-width: 0; }
.tabs { display: flex; border-bottom: 1px solid var(--line); }
.tabs button {
  flex: 1; border: 0; border-radius: 0; background: none; padding: 7px 0; color: var(--fg-2);
  border-bottom: 2px solid transparent;
}
.tabs button[aria-selected="true"] { color: var(--fg); border-bottom-color: var(--accent); }
.body { flex: 1; overflow: auto; padding: 8px 10px 16px; }
.section { margin: 10px 0 4px; color: var(--fg-3); font-size: 11px; letter-spacing: .04em; }
.section:first-child { margin-top: 2px; }
.list { display: grid; gap: 2px; }
.item {
  display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 4px;
  min-width: 0;
}
.item:hover { background: var(--bg-2); }
.item .name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item .src { margin-left: auto; flex: none; }
.frame-row.current { background: var(--bg-2); box-shadow: inset 2px 0 var(--accent); }
.var { display: grid; grid-template-columns: minmax(0, 34%) minmax(0, 1fr); gap: 8px; align-items: center; }
.var.changed .name { color: var(--warn); }
.var input[type="text"], .var input[type="number"], .var textarea { width: 100%; }
.var textarea { resize: vertical; font-family: var(--mono); font-size: 11.5px; }
.note {
  margin: 8px 0; padding: 6px 8px; border-radius: 4px; background: var(--bg-2);
  border-left: 2px solid var(--warn); color: var(--fg-2);
}
.note.error { border-left-color: var(--error); color: var(--fg); }
.actions { display: flex; gap: 6px; justify-content: flex-end; margin-top: 8px; flex-wrap: wrap; }
.empty { color: var(--fg-3); padding: 12px 6px; }

/* Over the game frame */
.frame { position: absolute; }
.safe { position: absolute; inset: 0; overflow: hidden; }
.safe .box { position: absolute; outline: 1px solid rgba(108,182,255,.9); }
.safe .safe-rect { position: absolute; outline: 1px dashed rgba(242,193,78,.95); }
.safe .insets { position: absolute; outline: 1px dotted rgba(196,140,255,.95); }
.safe .bars { position: absolute; inset: 0; background: repeating-linear-gradient(135deg, rgba(255,107,107,.18) 0 6px, transparent 6px 12px); }
.safe .tag {
  position: absolute; padding: 1px 5px; font-family: var(--mono); font-size: 11px;
  background: rgba(23,24,28,.85); border-radius: 3px; white-space: nowrap;
}
.card {
  position: absolute; left: 12px; right: 12px; top: 12px; max-height: 45%; overflow: auto;
  background: rgba(23,24,28,.96); border: 1px solid var(--line); border-top: 2px solid var(--error);
  border-radius: 6px; box-shadow: 0 6px 24px rgba(0,0,0,.4);
}
.card .row.title { padding: 6px 10px; border-bottom: 1px solid var(--line); }
.issue { padding: 6px 10px; display: grid; gap: 2px; border-bottom: 1px solid var(--bg-3); }
.issue:last-child { border-bottom: 0; }
.issue .msg { white-space: pre-wrap; word-break: break-word; }
.blocker {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,.55); padding: 16px;
}
.blocker .card { position: static; width: min(560px, 100%); max-height: 100%; }
.toasts {
  position: absolute; right: 12px; bottom: 12px; display: grid; gap: 6px; justify-items: end;
  max-width: calc(100% - 24px);
}
.toast {
  width: min(380px, 100%); padding: 7px 10px; border-radius: 6px; background: rgba(23,24,28,.94);
  border: 1px solid var(--line); border-left: 3px solid var(--ok); display: grid; gap: 3px;
}
.toast.successor { border-left-color: var(--accent); }
.toast.restart { border-left-color: var(--warn); }
`
