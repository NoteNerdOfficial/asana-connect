import { Notice, SuggestModal } from "obsidian";
import type AsanaPlugin from "../main";
import { AsanaTask } from "../types";
import { formatDue, localToday } from "../util/dates";
import { errorMessage } from "../errors";

export class TaskSearchModal extends SuggestModal<AsanaTask> {
  private myTasks: AsanaTask[] | null = null;
  private searchToken = 0;

  constructor(private plugin: AsanaPlugin, private onSelect: (task: AsanaTask) => void | Promise<void>) {
    super(plugin.app);
    this.setPlaceholder("Search Asana tasks…");
    this.setInstructions([
      { command: "↑↓", purpose: "to navigate" },
      { command: "↵", purpose: "to choose" },
      { command: "esc", purpose: "to dismiss" },
    ]);
    this.emptyStateText = "No matching tasks.";
    void this.preload();
  }

  private async preload() {
    const ws = this.plugin.settings.defaultWorkspaceGid;
    if (!ws) return;
    try {
      this.myTasks = await this.plugin.api.getMyTasks(ws);
      // Re-run suggestions so the preloaded list appears without typing.
      if (!this.inputEl.value.trim()) this.inputEl.dispatchEvent(new Event("input"));
    } catch {
      this.myTasks = [];
    }
  }

  async getSuggestions(query: string): Promise<AsanaTask[]> {
    const q = query.trim();
    if (q.length < 2) {
      if (!q || !this.myTasks) return this.myTasks ?? [];
      return this.myTasks.filter((t) => t.name.toLowerCase().includes(q.toLowerCase()));
    }

    const token = ++this.searchToken;
    await new Promise((r) => window.setTimeout(r, 250));
    if (token !== this.searchToken) return [];

    const ws = this.plugin.settings.defaultWorkspaceGid;
    if (!ws) {
      new Notice("Choose a workspace in the plugin settings first.");
      return [];
    }
    try {
      return await this.plugin.api.searchTasks(ws, q);
    } catch (e) {
      if (token === this.searchToken) new Notice("Search failed: " + errorMessage(e));
      return [];
    }
  }

  renderSuggestion(task: AsanaTask, el: HTMLElement) {
    el.addClass("asana-suggestion");
    if (task.completed) el.addClass("is-complete");
    el.createDiv({ cls: "asana-suggestion-title", text: task.name });
    const parts: string[] = [];
    if (task.projects?.length) parts.push(task.projects.map((p) => p.name).join(", "));
    if (task.due_on) parts.push("Due " + formatDue(task.due_on, localToday()));
    if (task.completed) parts.push("Completed");
    if (parts.length) el.createEl("small", { text: parts.join(" · ") });
  }

  onChooseSuggestion(task: AsanaTask) {
    void this.onSelect(task);
  }
}
