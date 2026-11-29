import type AsanaPlugin from "../main";
import { AsanaTask } from "../types";
import { chip, customFieldPill, dueChip, iconButton, renderTaskRow, taskCheckbox } from "../ui/components";
import { localToday } from "../util/dates";
import { resolveGid } from "../util/parse";
import { errorMessage } from "../errors";
import { AsanaBlock } from "./AsanaBlock";

const NOTES_PREVIEW = 280;

export class TaskEmbedRenderer extends AsanaBlock {
  private subtasksOpen = false;
  private notesExpanded = false;

  constructor(containerEl: HTMLElement, private source: string, plugin: AsanaPlugin) {
    super(containerEl, plugin);
  }

  protected skeletonRows() {
    return 2;
  }

  protected async fetchData() {
    const raw = this.source.trim();
    const gid = resolveGid(raw);
    if (!gid) throw new Error(`Couldn't find a task ID in “${raw || "(empty block)"}”. Paste a task URL or GID.`);
    const task = await this.plugin.api.getTask(gid);
    return (el: HTMLElement) => this.renderTask(el, task);
  }

  private renderTask(el: HTMLElement, task: AsanaTask) {
    const today = localToday();
    const card = el.createDiv({ cls: "asana-card asana-embed" });
    if (task.completed) card.addClass("is-complete");

    const header = card.createDiv({ cls: "asana-embed-header" });
    taskCheckbox(header, task, this.plugin, card);
    header.createEl("a", {
      text: task.name || "Untitled task",
      href: task.permalink_url,
      cls: "asana-embed-title external-link",
      attr: { target: "_blank", rel: "noopener" },
    });
    iconButton(header, "external-link", "Open in Asana", () => window.open(task.permalink_url));

    const meta = card.createDiv({ cls: "asana-chips" });
    if (task.assignee) chip(meta, "user", task.assignee.name);
    dueChip(meta, task, today);
    for (const p of task.projects ?? []) chip(meta, "folder", p.name);
    for (const t of task.tags ?? []) chip(meta, "tag", t.name);

    const fields = (task.custom_fields ?? []).filter((cf) => cf.display_value);
    if (fields.length) {
      const wrap = card.createDiv({ cls: "asana-fields" });
      for (const cf of fields) customFieldPill(wrap, cf);
    }

    if (task.notes?.trim()) this.renderNotes(card, task.notes.trim());
    if ((task.num_subtasks ?? 0) > 0) this.renderSubtasks(card, task);
  }

  private renderNotes(card: HTMLElement, notes: string) {
    const wrap = card.createDiv({ cls: "asana-embed-notes" });
    const long = notes.length > NOTES_PREVIEW;
    const text = wrap.createDiv({ cls: "asana-embed-notes-text" });
    const draw = () => {
      text.setText(long && !this.notesExpanded ? notes.slice(0, NOTES_PREVIEW).trimEnd() + "…" : notes);
    };
    draw();
    if (long) {
      const toggle = wrap.createEl("button", { cls: "asana-link-button", text: this.notesExpanded ? "Show less" : "Show more" });
      toggle.addEventListener("click", () => {
        this.notesExpanded = !this.notesExpanded;
        toggle.setText(this.notesExpanded ? "Show less" : "Show more");
        draw();
      });
    }
  }

  private renderSubtasks(card: HTMLElement, task: AsanaTask) {
    const details = card.createEl("details", { cls: "asana-subtasks" });
    details.open = this.subtasksOpen;
    details.createEl("summary", { text: `${task.num_subtasks} subtask${task.num_subtasks === 1 ? "" : "s"}` });
    const list = details.createDiv({ cls: "asana-list" });
    let loaded = false;
    const load = async () => {
      if (loaded) return;
      loaded = true;
      list.setText("Loading…");
      try {
        const subs = await this.plugin.api.getSubtasks(task.gid);
        list.empty();
        const done = subs.filter((s) => s.completed).length;
        details.querySelector("summary")?.setText(`Subtasks · ${done}/${subs.length} done`);
        for (const s of subs) renderTaskRow(list, s, this.plugin, { today: localToday(), showAssignee: true });
      } catch (e) {
        loaded = false;
        list.setText(errorMessage(e));
      }
    };
    details.addEventListener("toggle", () => {
      this.subtasksOpen = details.open;
      if (details.open) void load();
    });
    if (details.open) void load();
  }
}
