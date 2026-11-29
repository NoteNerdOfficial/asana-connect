import type AsanaPlugin from "../main";
import { AsanaTask } from "../types";
import { iconButton, renderTaskRow, renderWarnings } from "../ui/components";
import { localToday } from "../util/dates";
import { applyListOptions } from "../util/filter";
import { parseListOptions, TaskListOptions } from "../util/parse";
import { CreateTaskModal } from "../modals/CreateTaskModal";
import { AsanaBlock } from "./AsanaBlock";

export class TaskListRenderer extends AsanaBlock {
  constructor(containerEl: HTMLElement, private source: string, plugin: AsanaPlugin) {
    super(containerEl, plugin);
  }

  private parsed() {
    return parseListOptions(this.source, this.plugin.settings.defaultWorkspaceGid);
  }

  protected warnings() {
    return this.parsed().errors;
  }

  protected needsWorkspace() {
    const { options } = this.parsed();
    return options.mode === "my-tasks" && !options.workspaceGid;
  }

  protected async fetchData() {
    const { options, errors } = this.parsed();
    const showCompleted = options.showCompleted ?? this.plugin.settings.showCompletedTasks;
    let tasks: AsanaTask[];
    if (options.mode === "project" && options.projectGid) {
      tasks = await this.plugin.api.getProjectTasks(options.projectGid, showCompleted);
    } else if (options.mode === "project") {
      tasks = [];
    } else if (options.workspaceGid) {
      tasks = await this.plugin.api.getMyTasks(options.workspaceGid, showCompleted);
    } else {
      throw new Error('No workspace selected. Pick one in the plugin settings, or add "workspace: <gid>" to this block.');
    }
    const today = localToday();
    const visible = applyListOptions(tasks, options, showCompleted, today);
    return (el: HTMLElement) => this.renderList(el, visible, options, errors, today);
  }

  private renderList(el: HTMLElement, tasks: AsanaTask[], options: TaskListOptions, errors: string[], today: string) {
    const card = el.createDiv({ cls: "asana-card asana-list-block" });
    const header = card.createDiv({ cls: "asana-card-header" });
    const titleText = options.title || (options.mode === "project" ? "Project tasks" : "My tasks");
    header.createDiv({ cls: "asana-card-title", text: titleText });
    header.createSpan({ cls: "asana-count", text: String(tasks.length) });
    const actions = header.createDiv({ cls: "asana-card-actions" });
    iconButton(actions, "plus", "Create task", () => {
      const m = new CreateTaskModal(this.plugin);
      if (options.mode === "project" && options.projectGid) m.projectGid = options.projectGid;
      m.open();
    });
    iconButton(actions, "refresh-cw", "Refresh", () => {
      this.plugin.api.clearCache();
      void this.refresh();
    });

    renderWarnings(card, errors);

    if (tasks.length === 0) {
      card.createDiv({ cls: "asana-empty", text: "Nothing here — no tasks match." });
      return;
    }
    const list = card.createDiv({ cls: "asana-list" });
    for (const t of tasks) {
      renderTaskRow(list, t, this.plugin, {
        today,
        showProject: options.mode === "my-tasks",
        showAssignee: options.mode === "project",
      });
    }
  }
}
