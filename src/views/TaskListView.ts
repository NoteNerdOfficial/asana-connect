import { debounce, ItemView, WorkspaceLeaf } from "obsidian";
import type AsanaPlugin from "../main";
import { AsanaTask } from "../types";
import { iconButton, renderError, renderSetupCard, renderSkeleton, renderTaskRow } from "../ui/components";
import { DueBucket, localToday } from "../util/dates";
import { groupByDue } from "../util/filter";
import { CreateTaskModal } from "../modals/CreateTaskModal";

export const ASANA_TASK_VIEW_TYPE = "asana-task-view";

const SECTIONS: { key: DueBucket; title: string }[] = [
  { key: "overdue", title: "Overdue" },
  { key: "today", title: "Today" },
  { key: "upcoming", title: "Upcoming" },
  { key: "none", title: "No due date" },
];

export class AsanaTaskView extends ItemView {
  private refreshTimer: number | null = null;
  private body: HTMLElement;
  private countEl: HTMLElement;
  private hasRendered = false;
  private renderToken = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: AsanaPlugin) {
    super(leaf);
  }

  getViewType() {
    return ASANA_TASK_VIEW_TYPE;
  }

  getDisplayText() {
    return "Asana tasks";
  }

  getIcon() {
    return "check-square";
  }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("asana-sidebar");
    const header = this.contentEl.createDiv({ cls: "asana-sidebar-header" });
    const titleWrap = header.createDiv({ cls: "asana-sidebar-titlewrap" });
    titleWrap.createDiv({ cls: "asana-sidebar-title", text: "My tasks" });
    this.countEl = titleWrap.createSpan({ cls: "asana-count" });
    const actions = header.createDiv({ cls: "asana-card-actions" });
    iconButton(actions, "plus", "Create task", () => new CreateTaskModal(this.plugin).open());
    iconButton(actions, "refresh-cw", "Refresh", () => {
      this.plugin.api.clearCache();
      void this.refresh();
    });
    this.body = this.contentEl.createDiv({ cls: "asana-sidebar-body" });

    const later = debounce(() => void this.refresh(), 800, true);
    this.registerEvent(this.plugin.events.on("tasks-changed", later));
    this.registerEvent(
      this.plugin.events.on("settings-changed", () => {
        this.startAutoRefresh();
        later();
      })
    );
    this.startAutoRefresh();
    await this.refresh();
  }

  async onClose() {
    this.stopAutoRefresh();
  }

  private startAutoRefresh() {
    this.stopAutoRefresh();
    const seconds = this.plugin.settings.taskListRefreshInterval;
    if (seconds > 0) {
      this.refreshTimer = window.setInterval(() => {
        this.plugin.api.clearCache();
        void this.refresh();
      }, Math.max(30, seconds) * 1000);
      this.registerInterval(this.refreshTimer);
    }
  }

  private stopAutoRefresh() {
    if (this.refreshTimer !== null) {
      window.clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  async refresh() {
    const token = ++this.renderToken;
    const { settings, api } = this.plugin;

    if (!api.hasToken || !settings.defaultWorkspaceGid) {
      this.hasRendered = false;
      this.countEl.setText("");
      this.body.empty();
      renderSetupCard(this.body, this.plugin, !api.hasToken);
      return;
    }

    if (!this.hasRendered) {
      this.body.empty();
      renderSkeleton(this.body, 5);
    } else {
      this.body.addClass("asana-is-refreshing");
    }

    try {
      let tasks = await api.getMyTasks(settings.defaultWorkspaceGid, settings.showCompletedTasks);
      if (token !== this.renderToken) return;
      if (!settings.showCompletedTasks) tasks = tasks.filter((t) => !t.completed);
      this.body.empty();
      this.render(tasks);
      this.hasRendered = true;
    } catch (e) {
      if (token !== this.renderToken) return;
      this.body.empty();
      renderError(this.body, e, () => void this.refresh());
    } finally {
      if (token === this.renderToken) this.body.removeClass("asana-is-refreshing");
    }
  }

  private render(tasks: AsanaTask[]) {
    const open = tasks.filter((t) => !t.completed).length;
    this.countEl.setText(String(open));

    if (tasks.length === 0) {
      const empty = this.body.createDiv({ cls: "asana-empty asana-empty-big" });
      empty.createDiv({ text: "All clear" });
      empty.createDiv({ cls: "asana-empty-sub", text: "You have no open tasks in this workspace." });
      return;
    }

    const today = localToday();
    const groups = groupByDue(tasks, today);
    for (const { key, title } of SECTIONS) {
      const items = groups[key];
      if (!items.length) continue;
      const section = this.body.createDiv({ cls: `asana-section is-${key}` });
      const h = section.createDiv({ cls: "asana-section-title" });
      h.createSpan({ text: title });
      h.createSpan({ cls: "asana-section-count", text: String(items.length) });
      const list = section.createDiv({ cls: "asana-list" });
      for (const t of items) renderTaskRow(list, t, this.plugin, { today, showProject: true });
    }
  }
}
