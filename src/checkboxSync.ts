import { EditorView, ViewUpdate } from "@codemirror/view";
import type { MarkdownPostProcessorContext } from "obsidian";
import type AsanaPlugin from "./main";
import { findAsanaUrl, lineCheckboxState, resolveGid } from "./util/parse";

/**
 * Live Preview / source mode: when a checklist line containing an Asana link flips
 * between "[ ]" and "[x]", mirror that state to Asana.
 */
export function checkboxSyncExtension(plugin: AsanaPlugin) {
  return EditorView.updateListener.of((update: ViewUpdate) => {
    if (!update.docChanged || !plugin.settings.syncCheckboxLines) return;
    // Setting an explicit state is idempotent, and plugin.setTaskCompleted de-duplicates,
    // so the same flip arriving via another pane or a file reload is harmless.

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
      if (!gid) return;
      void plugin.setTaskCompleted(gid, state.checked, { notify: true });
    });
  });
}

/** Reading view: same behaviour for rendered checklist items. */
export function checkboxSyncPostProcessor(plugin: AsanaPlugin) {
  return (el: HTMLElement, _ctx: MarkdownPostProcessorContext) => {
    el.querySelectorAll<HTMLLIElement>("li.task-list-item").forEach((li) => {
      const cb = li.querySelector<HTMLInputElement>(":scope > input.task-list-item-checkbox");
      const link = Array.from(li.querySelectorAll<HTMLAnchorElement>('a[href*="app.asana.com"]')).find(
        (a) => a.closest("li") === li
      );
      if (!cb || !link) return;
      const gid = resolveGid(link.href);
      if (!gid) return;
      li.addClass("asana-synced-item");
      cb.addEventListener("change", () => {
        if (!plugin.settings.syncCheckboxLines) return;
        void plugin.setTaskCompleted(gid, cb.checked, { notify: true });
      });
    });
  };
}
