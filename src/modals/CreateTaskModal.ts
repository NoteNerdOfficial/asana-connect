import { DropdownComponent, Modal, Notice, Setting, TFile } from "obsidian";
import type AsanaPlugin from "../main";
import { AsanaProject, AsanaTask, AsanaWorkspace } from "../types";
import { UserSuggest } from "../ui/UserSuggest";
import { errorMessage } from "../errors";

export type InsertMode = "link" | "embed";

export interface CreateTaskOptions {
  /** The note the task is being created from (enables the back-link option). */
  sourceFile?: TFile | null;
  /** When set, the modal offers link/embed and calls this after creating. */
  onCreated?: (task: AsanaTask, mode: InsertMode) => void;
}

export class CreateTaskModal extends Modal {
  name = "";
  notes = "";
  dueOn = "";
  workspaceGid: string;
  projectGid: string;
  assigneeGid: string;
  assigneeLabel: string;
  linkBack: boolean;
  insertMode: InsertMode = "link";

  private workspaces: AsanaWorkspace[] = [];
  private projectDropdown: DropdownComponent | null = null;
  private submitting = false;
  private createBtn: HTMLButtonElement | null = null;

  constructor(private plugin: AsanaPlugin, private opts: CreateTaskOptions = {}) {
    super(plugin.app);
    const s = plugin.settings;
    this.workspaceGid = s.defaultWorkspaceGid;
    this.projectGid = s.defaultProjectGid;
    this.assigneeGid = s.defaultAssignee || "me";
    this.assigneeLabel = this.assigneeGid === "me" ? "Me" : this.assigneeGid;
    this.linkBack = s.linkBackToNote && !!opts.sourceFile;
  }

  onOpen() {
    const { contentEl } = this;
    this.setTitle("Create Asana task");
    this.modalEl.addClass("asana-create-modal");
    contentEl.empty();

    // Name — big, autofocused, Enter submits.
    const nameInput = contentEl.createEl("input", {
      type: "text",
      cls: "asana-create-name",
      attr: { placeholder: "Task name", "aria-label": "Task name" },
    });
    nameInput.value = this.name;
    nameInput.addEventListener("input", () => (this.name = nameInput.value));
    nameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        void this.submit();
      }
    });

    const notes = contentEl.createEl("textarea", {
      cls: "asana-create-notes",
      attr: { placeholder: "Add a description…", rows: "3", "aria-label": "Description" },
    });
    notes.value = this.notes;
    notes.addEventListener("input", () => (this.notes = notes.value));

    new Setting(contentEl).setName("Due date").addText((t) => {
      t.inputEl.type = "date";
      t.setValue(this.dueOn).onChange((v) => (this.dueOn = v));
    });

    new Setting(contentEl).setName("Assignee").addText((t) => {
      t.setPlaceholder("Search people…").setValue(this.assigneeLabel);
      t.onChange((v) => {
        // Free typing invalidates a previous pick unless it's "me" or a raw GID.
        const trimmed = v.trim();
        if (/^\d+$/.test(trimmed)) this.assigneeGid = trimmed;
        else if (!trimmed || trimmed.toLowerCase() === "me") this.assigneeGid = trimmed ? "me" : "";
        else if (trimmed !== this.assigneeLabel) this.assigneeGid = "";
      });
      new UserSuggest(this.app, t.inputEl, this.plugin.api, () => this.workspaceGid, (u) => {
        this.assigneeGid = u.gid;
        this.assigneeLabel = u.name;
      });
    });

    new Setting(contentEl).setName("Project").addDropdown((d) => {
      this.projectDropdown = d;
      d.addOption("", "Loading projects…");
      d.onChange((v) => (this.projectGid = v));
    });

    const more = contentEl.createEl("details", { cls: "asana-more" });
    more.createEl("summary", { text: "More options" });
    const wsSetting = new Setting(more).setName("Workspace");
    wsSetting.addDropdown((d) => {
      d.addOption(this.workspaceGid, this.plugin.settings.defaultWorkspaceName || this.workspaceGid || "—");
      d.setValue(this.workspaceGid);
      d.onChange((v) => {
        this.workspaceGid = v;
        this.projectGid = "";
        void this.loadProjects();
      });
      void this.plugin.api
        .getWorkspaces()
        .then((ws) => {
          this.workspaces = ws;
          d.selectEl.empty();
          for (const w of ws) d.addOption(w.gid, w.name);
          d.setValue(this.workspaceGid || ws[0]?.gid || "");
          if (!this.workspaceGid && ws[0]) {
            this.workspaceGid = ws[0].gid;
            void this.loadProjects();
          }
        })
        .catch(() => {
          /* keep the default option */
        });
    });

    if (this.opts.sourceFile) {
      new Setting(contentEl)
        .setName("Link back to this note")
        .setDesc("Adds an Obsidian link to the task description.")
        .addToggle((t) => t.setValue(this.linkBack).onChange((v) => (this.linkBack = v)));
    }

    if (this.opts.onCreated) {
      new Setting(contentEl).setName("Insert into note as").addDropdown((d) =>
        d
          .addOption("link", "Link")
          .addOption("embed", "Embedded card")
          .setValue(this.insertMode)
          .onChange((v) => (this.insertMode = v as InsertMode))
      );
    }

    const footer = contentEl.createDiv({ cls: "modal-button-container" });
    footer.createSpan({ cls: "asana-hint", text: "⌘/Ctrl + Enter to create" });
    const cancel = footer.createEl("button", { text: "Cancel" });
    cancel.addEventListener("click", () => this.close());
    this.createBtn = footer.createEl("button", { text: "Create task", cls: "mod-cta" });
    this.createBtn.addEventListener("click", () => void this.submit());

    this.scope.register(["Mod"], "Enter", (e) => {
      e.preventDefault();
      void this.submit();
      return false;
    });

    void this.loadProjects();
    window.setTimeout(() => nameInput.focus(), 0);
  }

  private async loadProjects() {
    const d = this.projectDropdown;
    if (!d) return;
    d.selectEl.empty();
    d.addOption("", "Loading projects…");
    d.setDisabled(true);
    let projects: AsanaProject[] = [];
    try {
      if (this.workspaceGid) projects = await this.plugin.api.getProjects(this.workspaceGid);
    } catch (e) {
      new Notice("Couldn't load projects: " + errorMessage(e));
    }
    d.selectEl.empty();
    d.addOption("", "No project (My tasks only)");
    for (const p of projects.slice().sort((a, b) => a.name.localeCompare(b.name))) d.addOption(p.gid, p.name);
    if (this.projectGid && !projects.some((p) => p.gid === this.projectGid)) {
      d.addOption(this.projectGid, `Project ${this.projectGid}`);
    }
    d.setValue(this.projectGid);
    d.setDisabled(false);
  }

  private buildNotes(): string | undefined {
    let notes = this.notes.trim();
    const file = this.opts.sourceFile;
    if (this.linkBack && file) {
      const uri = `obsidian://open?vault=${encodeURIComponent(this.app.vault.getName())}&file=${encodeURIComponent(file.path)}`;
      notes = (notes ? notes + "\n\n" : "") + `From Obsidian note “${file.basename}”: ${uri}`;
    }
    return notes || undefined;
  }

  private async submit() {
    if (this.submitting) return;
    const name = this.name.trim();
    if (!name) {
      new Notice("Give the task a name first.");
      return;
    }
    if (this.dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(this.dueOn)) {
      new Notice("Due date should look like 2026-07-15.");
      return;
    }
    if (!this.assigneeGid) {
      new Notice("Pick an assignee from the list, or type “me”.");
      return;
    }
    this.submitting = true;
    this.createBtn?.setText("Creating…");
    this.createBtn?.setAttr("disabled", "true");
    try {
      const task = await this.plugin.api.createTask({
        name,
        notes: this.buildNotes(),
        due_on: this.dueOn || undefined,
        workspace: this.projectGid ? undefined : this.workspaceGid || undefined,
        projects: this.projectGid ? [this.projectGid] : undefined,
        assignee: this.assigneeGid,
      });
      new Notice(`Created “${task.name}”`);
      this.plugin.events.trigger("tasks-changed");
      this.opts.onCreated?.(task, this.insertMode);
      this.close();
    } catch (e) {
      new Notice("Couldn't create the task: " + errorMessage(e));
      this.submitting = false;
      this.createBtn?.setText("Create task");
      this.createBtn?.removeAttribute("disabled");
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}
