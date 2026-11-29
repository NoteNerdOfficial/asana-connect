import { setIcon, setTooltip } from "obsidian";
import type AsanaPlugin from "../main";
import type { AsanaCustomField, AsanaTask } from "../types";
import { dueBucket, formatDue } from "../util/dates";
import { errorMessage } from "../errors";

export function chip(parent: HTMLElement, icon: string | null, text: string, cls = ""): HTMLElement {
  const el = parent.createSpan({ cls: ("asana-chip " + cls).trim() });
  if (icon) setIcon(el.createSpan({ cls: "asana-chip-icon" }), icon);
  el.createSpan({ cls: "asana-chip-text", text });
  return el;
}

export function dueChip(parent: HTMLElement, task: AsanaTask, today: string, withIcon = true): HTMLElement | null {
  if (!task.due_on) return null;
  const bucket = task.completed ? "done" : dueBucket(task.due_on, today);
  const el = chip(parent, withIcon ? "calendar" : null, formatDue(task.due_on, today), `asana-due is-${bucket}`);
  setTooltip(el, `Due ${task.due_on}`);
  return el;
}

/** Asana's named palette → our CSS classes (which map onto Obsidian's theme colours). */
export function asanaColorClass(color: string | null | undefined): string {
  if (!color || color === "none") return "";
  return "asana-color-" + color.replace(/[^a-z-]/g, "");
}

export function customFieldPill(parent: HTMLElement, cf: AsanaCustomField): void {
  if (!cf.display_value) return;
  const pill = parent.createSpan({ cls: "asana-field" });
  pill.createSpan({ cls: "asana-field-name", text: cf.name });
  pill.createSpan({
    cls: ("asana-field-value " + asanaColorClass(cf.enum_value?.color)).trim(),
    text: cf.display_value,
  });
}

export function iconButton(parent: HTMLElement, icon: string, label: string, onClick: () => void): HTMLElement {
  const btn = parent.createDiv({ cls: "clickable-icon asana-icon-button", attr: { role: "button", tabindex: "0" } });
  setIcon(btn, icon);
  setTooltip(btn, label);
  btn.setAttr("aria-label", label);
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  btn.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onClick();
    }
  });
  return btn;
}

/** Checkbox that completes/reopens a task in Asana, optimistic with rollback. */
export function taskCheckbox(
  parent: HTMLElement,
  task: AsanaTask,
  plugin: AsanaPlugin,
  rowEl: HTMLElement
): HTMLInputElement {
  const cb = parent.createEl("input", {
    type: "checkbox",
    cls: "task-list-item-checkbox asana-checkbox",
    attr: { "aria-label": `${task.completed ? "Reopen" : "Complete"} “${task.name}”` },
  });
  cb.checked = task.completed;
  cb.addEventListener("click", (e) => e.stopPropagation());
  cb.addEventListener("change", () => {
    const want = cb.checked;
    rowEl.toggleClass("is-complete", want);
    cb.disabled = true;
    void plugin.setTaskCompleted(task.gid, want, { notify: false }).then((ok) => {
      cb.disabled = false;
      if (!ok) {
        cb.checked = !want;
        rowEl.toggleClass("is-complete", !want);
      } else {
        task.completed = want;
      }
    });
  });
  return cb;
}

export interface RowOptions {
  today: string;
  showAssignee?: boolean;
  showProject?: boolean;
}

/** One task row, shared by the list block, the sidebar and embed subtasks. */
export function renderTaskRow(parent: HTMLElement, task: AsanaTask, plugin: AsanaPlugin, opts: RowOptions): HTMLElement {
  const row = parent.createDiv({ cls: "asana-row" });
  if (task.completed) row.addClass("is-complete");
  taskCheckbox(row, task, plugin, row);

  const body = row.createDiv({ cls: "asana-row-body" });
  body.createEl("a", {
    text: task.name || "Untitled task",
    href: task.permalink_url,
    cls: "asana-row-name external-link",
    attr: { target: "_blank", rel: "noopener" },
  });

  const subParts: string[] = [];
  if (opts.showProject && task.projects?.length) subParts.push(task.projects[0].name);
  if (opts.showAssignee && task.assignee) subParts.push(task.assignee.name);
  if (subParts.length) body.createDiv({ cls: "asana-row-sub", text: subParts.join(" · ") });

  const meta = row.createDiv({ cls: "asana-row-meta" });
  if ((task.num_subtasks ?? 0) > 0) {
    const s = chip(meta, "list-tree", String(task.num_subtasks), "asana-subtle");
    setTooltip(s, `${task.num_subtasks} subtasks`);
  }
  dueChip(meta, task, opts.today, false);
  return row;
}

export function renderError(parent: HTMLElement, e: unknown, onRetry?: () => void): void {
  const box = parent.createDiv({ cls: "asana-error" });
  setIcon(box.createSpan({ cls: "asana-error-icon" }), "alert-circle");
  box.createSpan({ cls: "asana-error-text", text: errorMessage(e) });
  if (onRetry) {
    const b = box.createEl("button", { text: "Retry", cls: "mod-muted" });
    b.addEventListener("click", onRetry);
  }
}

export function renderWarnings(parent: HTMLElement, warnings: string[]): void {
  if (!warnings.length) return;
  const warn = parent.createDiv({ cls: "asana-warning" });
  setIcon(warn.createSpan({ cls: "asana-warning-icon" }), "alert-triangle");
  const list = warn.createDiv();
  for (const w of warnings) list.createDiv({ text: w });
}

/** Neutral "not set up yet" state, used instead of an error when there's no token or workspace. */
export function renderSetupCard(parent: HTMLElement, plugin: AsanaPlugin, needsToken: boolean): void {
  const box = parent.createDiv({ cls: "asana-setup" });
  const head = box.createDiv({ cls: "asana-setup-head" });
  setIcon(head.createSpan({ cls: "asana-setup-icon" }), "plug");
  head.createSpan({ cls: "asana-setup-title", text: "Connect to Asana" });
  box.createDiv({
    cls: "asana-setup-text",
    text: needsToken
      ? "Add a personal access token in the plugin settings to show your tasks here."
      : "Choose a workspace in the plugin settings to show your tasks here.",
  });
  const btn = box.createEl("button", { text: "Open settings", cls: "mod-cta" });
  btn.addEventListener("click", () => plugin.openSettings());
}

export function renderSkeleton(parent: HTMLElement, rows = 3): void {
  const sk = parent.createDiv({ cls: "asana-skeleton", attr: { "aria-busy": "true", "aria-label": "Loading" } });
  for (let i = 0; i < rows; i++) sk.createDiv({ cls: "asana-skeleton-line" });
}
