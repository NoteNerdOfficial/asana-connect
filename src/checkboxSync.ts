import { Transaction } from "@codemirror/state";
import { EditorView, ViewUpdate } from "@codemirror/view";
import { editorInfoField, MarkdownPostProcessorContext, TFile } from "obsidian";
import type AsanaPlugin from "./main";
import { findAsanaUrl, findRevertLine, lineCheckboxState, resolveGid, setLineCheckbox } from "./util/parse";

const REVERT_NOTE = "The checkbox was changed back.";

/**
 * Live Preview / source mode: when a checklist line containing an Asana link flips
 * between "[ ]" and "[x]", mirror that state to Asana. If Asana refuses, flip the
 * line back so the note never claims a state Asana doesn't have.
 */
export function checkboxSyncExtension(plugin: AsanaPlugin) {
  return EditorView.updateListener.of((update: ViewUpdate) => {
    if (!update.docChanged || !plugin.settings.syncCheckboxLines) return;
    // Obsidian applies changes made outside this editor (another device via Sync, git,
    // other apps, a Reading-view click) as "set" transactions. Those were not made
    // here, so never sync or revert them; only react to edits made in this editor.
    if (update.transactions.some((tr) => tr.isUserEvent("set"))) return;

    update.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
      if (toA - fromA !== 1 || toB - fromB !== 1) return;
      const before = update.startState.doc.sliceString(fromA, toA);
      const after = inserted.toString();
      if (!/^[ xX]$/.test(before) || !/^[ xX]$/.test(after)) return;
      if ((before === " ") === (after === " ")) return;

      const line = update.state.doc.lineAt(fromB);
      const state = lineCheckboxState(line.text);
      if (!state || line.from + state.charIndex !== fromB) return;
      const url = findAsanaUrl(line.text);
      const gid = url && resolveGid(url);
      if (!gid || plugin.isCheckboxSyncSuppressed(gid)) return;

      const view = update.view;
      const file = update.state.field(editorInfoField, false)?.file ?? null;
      const hintLine = line.number - 1;
      void plugin
        .setTaskCompleted(gid, state.checked, { notify: true, failNote: REVERT_NOTE })
        .then((ok) => {
          if (!ok) void revertInEditor(plugin, view, file, gid, state.checked, hintLine);
        });
    });
  });
}

/** Flips the line back in the live editor, or in the file if the editor has gone away. */
async function revertInEditor(
  plugin: AsanaPlugin,
  view: EditorView,
  file: TFile | null,
  gid: string,
  attempted: boolean,
  hintLine: number
) {
  plugin.suppressCheckboxSync(gid);
  if (view.dom.isConnected) {
    const doc = view.state.doc;
    const lines = doc.toString().split("\n");
    const hit = findRevertLine(lines, gid, attempted, hintLine);
    if (!hit) return;
    const pos = doc.line(hit.line + 1).from + hit.charIndex;
    view.dispatch({
      changes: { from: pos, to: pos + 1, insert: attempted ? " " : "x" },
      // Keep the revert out of undo history, so undo doesn't re-tick the box.
      annotations: Transaction.addToHistory.of(false),
    });
    return;
  }
  if (file) await revertInFile(plugin, file, gid, attempted, hintLine);
}

/** Flips the line back in the file on disk. Returns whether a line was changed. */
async function revertInFile(
  plugin: AsanaPlugin,
  file: TFile,
  gid: string,
  attempted: boolean,
  hintLine: number
): Promise<boolean> {
  plugin.suppressCheckboxSync(gid);
  let changed = false;
  await plugin.app.vault.process(file, (data) => {
    const lines = data.split("\n");
    const hit = findRevertLine(lines, gid, attempted, hintLine);
    if (!hit) return data;
    lines[hit.line] = setLineCheckbox(lines[hit.line], hit.charIndex, !attempted);
    changed = true;
    return lines.join("\n");
  });
  return changed;
}

/** Reading view: same behaviour for rendered checklist items. */
export function checkboxSyncPostProcessor(plugin: AsanaPlugin) {
  return (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    el.querySelectorAll<HTMLLIElement>("li.task-list-item").forEach((li) => {
      const cb = li.querySelector<HTMLInputElement>(":scope > input.task-list-item-checkbox");
      const link = Array.from(li.querySelectorAll<HTMLAnchorElement>('a[href*="app.asana.com"]')).find(
        (a) => a.closest("li") === li
      );
      if (!cb || !link) return;
      const gid = resolveGid(link.href);
      if (!gid) return;
      li.addClass("asana-synced-item");
      // Obsidian handles Reading-view checkbox clicks itself (and suppresses the
      // native "change" event), so listen for the click in the capture phase. By then
      // the browser has already flipped `checked` to the state the user asked for.
      li.addEventListener("click", (evt) => {
        if (evt.target !== cb) return;
        if (!plugin.settings.syncCheckboxLines || plugin.isCheckboxSyncSuppressed(gid)) return;
        const attempted = cb.checked;
        const hintLine = ctx.getSectionInfo(el)?.lineStart ?? 0;
        void plugin
          .setTaskCompleted(gid, attempted, { notify: true, failNote: REVERT_NOTE })
          .then(async (ok) => {
            if (ok) return;
            cb.checked = !attempted;
            const file = plugin.app.vault.getAbstractFileByPath(ctx.sourcePath);
            if (!(file instanceof TFile)) return;
            // Obsidian writes the tick to the file itself; if that write hasn't landed
            // yet, try once more shortly after.
            if (!(await revertInFile(plugin, file, gid, attempted, hintLine))) {
              window.setTimeout(() => void revertInFile(plugin, file, gid, attempted, hintLine), 600);
            }
          });
      }, true);
    });
  };
}
