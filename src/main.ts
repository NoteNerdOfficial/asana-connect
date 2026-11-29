import { Editor, Events, MarkdownView, Notice, Plugin, TFile } from "obsidian";
import { AsanaAPI } from "./api";
import { checkboxSyncExtension, checkboxSyncPostProcessor } from "./checkboxSync";
import { errorMessage } from "./errors";
import { CreateTaskModal, InsertMode } from "./modals/CreateTaskModal";
import { TaskSearchModal } from "./modals/TaskSearchModal";
import { TaskEmbedRenderer } from "./renderers/TaskEmbedRenderer";
import { TaskListRenderer } from "./renderers/TaskListRenderer";
import { AsanaSettingTab } from "./settings";
import { AsanaFrontmatter, AsanaPluginSettings, AsanaTask, DEFAULT_SETTINGS } from "./types";
import { findAsanaUrl, lineCheckboxState, resolveGid } from "./util/parse";
import { ASANA_TASK_VIEW_TYPE, AsanaTaskView } from "./views/TaskListView";

interface SecretStore {
  getSecret(id: string): string | null;
  setSecret(id: string, secret: string): void;
}

const SECRET_ID = "asana-connect-pat";
const DEDUPE_MS = 2000;
const SUPPRESS_MS = 3000;

/** Escapes characters that would break a markdown link label. */
function linkLabel(name: string): string {
  return name.replace(/([[\]\\])/g, "\\$1");
}

export function taskLink(task: AsanaTask): string {
  return `[${linkLabel(task.name)}](${task.permalink_url})`;
}

export function taskEmbed(task: AsanaTask): string {
  return "```asana-task\n" + task.gid + "\n```\n";
}

export default class AsanaPlugin extends Plugin {
  settings: AsanaPluginSettings;
  api: AsanaAPI;
  /** "tasks-changed" after any write; "settings-changed" after settings are saved. */
  events = new Events();
  private recentToggles = new Map<string, number>();
  private suppressedSync = new Map<string, number>();

  /** SecretStorage only exists on Obsidian 1.11.4+, so it is feature-detected. */
  private get secrets(): SecretStore | undefined {
    return (this.app as unknown as { secretStorage?: SecretStore }).secretStorage;
  }

  get usesSecretStorage(): boolean {
    return !!this.secrets;
  }

  getToken(): string {
    const secrets = this.secrets;
    if (secrets) return secrets.getSecret(SECRET_ID) ?? "";
    return this.settings.pat;
  }

  async setToken(token: string) {
    const secrets = this.secrets;
    if (secrets) {
      secrets.setSecret(SECRET_ID, token);
      this.settings.pat = "";
    } else {
      this.settings.pat = token;
    }
    await this.saveSettings();
  }

  async onload() {
    await this.loadSettings();
    this.api = new AsanaAPI(() => this.getToken());

    // Move a legacy plain-text token into secure storage.
    if (this.usesSecretStorage && this.settings.pat) await this.setToken(this.settings.pat);

    this.registerView(ASANA_TASK_VIEW_TYPE, (leaf) => new AsanaTaskView(leaf, this));

    this.registerMarkdownCodeBlockProcessor("asana-task", (source, el, ctx) => {
      ctx.addChild(new TaskEmbedRenderer(el, source, this));
    });
    this.registerMarkdownCodeBlockProcessor("asana-tasks", (source, el, ctx) => {
      ctx.addChild(new TaskListRenderer(el, source, this));
    });

    this.registerEditorExtension(checkboxSyncExtension(this));
    this.registerMarkdownPostProcessor(checkboxSyncPostProcessor(this));

    this.registerCommands();

    this.addRibbonIcon("check-square", "Open Asana tasks", () => void this.activateSidebar());
    this.addSettingTab(new AsanaSettingTab(this.app, this));
  }

  private registerCommands() {
    this.addCommand({
      id: "open-task-sidebar",
      name: "Open my tasks sidebar",
      callback: () => void this.activateSidebar(),
    });

    this.addCommand({
      id: "create-task",
      name: "Create task",
      callback: () => {
        new CreateTaskModal(this, { sourceFile: this.app.workspace.getActiveFile() }).open();
      },
    });

    this.addCommand({
      id: "create-task-from-selection",
      name: "Create task from selection and insert it",
      editorCallback: (editor, ctx) => {
        const selection = editor.getSelection().trim();
        const modal = new CreateTaskModal(this, {
          sourceFile: ctx.file,
          onCreated: (task, mode) => this.insertTask(editor, task, mode, !!selection),
        });
        if (selection) modal.name = selection.replace(/^\s*(?:[-*+]\s+(?:\[.\]\s+)?)?/, "");
        modal.open();
      },
    });

    this.addCommand({
      id: "search-and-insert-task",
      name: "Search tasks and insert link",
      editorCallback: (editor) => {
        new TaskSearchModal(this, (task) => this.insertTask(editor, task, "link", false)).open();
      },
    });

    this.addCommand({
      id: "search-and-embed-task",
      name: "Search tasks and insert embedded card",
      editorCallback: (editor) => {
        new TaskSearchModal(this, (task) => this.insertTask(editor, task, "embed", false)).open();
      },
    });

    this.addCommand({
      id: "toggle-task-on-line",
      name: "Complete or reopen the task linked on this line",
      editorCallback: (editor) => void this.toggleTaskOnLine(editor),
    });

    this.addCommand({
      id: "link-note-to-task",
      name: "Link this note to a task",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
        if (!file) return false;
        if (!checking) {
          new TaskSearchModal(this, async (task) => {
            await this.app.fileManager.processFrontMatter(file, (fm: AsanaFrontmatter) => {
              fm["asana-task-gid"] = task.gid;
              fm["asana-task-url"] = task.permalink_url;
              fm["asana-task-name"] = task.name;
              fm["asana-task-completed"] = task.completed;
            });
            new Notice(`Linked this note to “${task.name}”`);
          }).open();
        }
        return true;
      },
    });

    const linkedCommand = (id: string, name: string, run: (file: TFile, gid: string) => Promise<void>) =>
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          const file = this.app.workspace.getActiveFile();
          const gid = file && this.linkedGid(file);
          if (!file || !gid) return false;
          if (!checking) void run(file, gid);
          return true;
        },
      });

    linkedCommand("sync-linked-task", "Sync linked task into note properties", (f, gid) => this.syncLinkedTask(f, gid));
    linkedCommand("complete-linked-task", "Complete linked task", (f, gid) => this.setLinkedTaskCompleted(f, gid, true));
    linkedCommand("reopen-linked-task", "Reopen linked task", (f, gid) => this.setLinkedTaskCompleted(f, gid, false));
  }

  private insertTask(editor: Editor, task: AsanaTask, mode: InsertMode, replaceSelection: boolean) {
    let text = mode === "embed" ? taskEmbed(task) : taskLink(task);
    if (mode === "embed") {
      // Code blocks must start on their own line.
      const cur = editor.getCursor("from");
      if (cur.ch > 0) text = "\n" + text;
    }
    if (replaceSelection) editor.replaceSelection(text);
    else editor.replaceRange(text, editor.getCursor());
  }

  private linkedGid(file: TFile): string | null {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter as AsanaFrontmatter | undefined;
    const raw = fm?.["asana-task-gid"] ?? fm?.["asana-task-url"];
    return raw ? resolveGid(String(raw)) : null;
  }

  async loadSettings() {
    const loaded = (await this.loadData()) as Partial<AsanaPluginSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded);
  }

  async saveSettings() {
    await this.saveData(this.settings);
    this.events.trigger("settings-changed");
  }

  openSettings() {
    const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
    setting?.open();
    setting?.openTabById(this.manifest.id);
  }

  async activateSidebar() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(ASANA_TASK_VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
      await leaf.setViewState({ type: ASANA_TASK_VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  /**
   * Single entry point for completing/reopening. Returns true on success. Shows a
   * notice on failure, and broadcasts "tasks-changed" so every view refreshes.
   */
  async setTaskCompleted(
    gid: string,
    completed: boolean,
    opts: { notify?: boolean; failNote?: string } = {}
  ): Promise<boolean> {
    const key = `${gid}:${completed}`;
    const last = this.recentToggles.get(key);
    if (last && Date.now() - last < DEDUPE_MS) return true;
    this.recentToggles.set(key, Date.now());
    try {
      const task = await this.api.setCompleted(gid, completed);
      if (opts.notify) new Notice(`${completed ? "Completed" : "Reopened"} “${task.name}” in Asana`);
      this.events.trigger("tasks-changed", gid);
      return true;
    } catch (e) {
      this.recentToggles.delete(key);
      const note = opts.failNote ? ` ${opts.failNote}` : "";
      new Notice(`Couldn't ${completed ? "complete" : "reopen"} the task: ${errorMessage(e)}${note}`);
      return false;
    }
  }

  /**
   * Checkbox sync ignores a task for a short while after we revert its checkbox, so
   * the revert itself (or its echo in other panes) isn't sent back to Asana.
   */
  suppressCheckboxSync(gid: string) {
    this.suppressedSync.set(gid, Date.now());
  }

  isCheckboxSyncSuppressed(gid: string): boolean {
    const at = this.suppressedSync.get(gid);
    if (at === undefined) return false;
    if (Date.now() - at < SUPPRESS_MS) return true;
    this.suppressedSync.delete(gid);
    return false;
  }

  private async toggleTaskOnLine(editor: Editor) {
    const lineNo = editor.getCursor().line;
    const line = editor.getLine(lineNo);
    const url = findAsanaUrl(line);
    const gid = url && resolveGid(url);
    if (!gid) {
      new Notice("There's no Asana task link on this line.");
      return;
    }
    const box = lineCheckboxState(line);
    if (box) {
      // Flip the checkbox; the editor extension mirrors it to Asana when sync is on.
      const ch = box.checked ? " " : "x";
      editor.replaceRange(ch, { line: lineNo, ch: box.charIndex }, { line: lineNo, ch: box.charIndex + 1 });
      if (!this.settings.syncCheckboxLines) await this.setTaskCompleted(gid, !box.checked, { notify: true });
      return;
    }
    try {
      const task = await this.api.getTask(gid);
      await this.setTaskCompleted(gid, !task.completed, { notify: true });
    } catch (e) {
      new Notice("Couldn't load the task: " + errorMessage(e));
    }
  }

  async syncLinkedTask(file: TFile, gid: string) {
    try {
      this.api.clearCache();
      const task = await this.api.getTask(gid);
      await this.app.fileManager.processFrontMatter(file, (f: AsanaFrontmatter) => {
        f["asana-task-completed"] = task.completed;
        f["asana-task-name"] = task.name;
        f["asana-task-url"] = task.permalink_url;
        f["asana-due-on"] = task.due_on ?? "";
        f["asana-assignee"] = task.assignee?.name ?? "";
      });
      new Notice(`Synced “${task.name}” (${task.completed ? "completed" : "open"})`);
    } catch (e) {
      new Notice("Sync failed: " + errorMessage(e));
    }
  }

  async setLinkedTaskCompleted(file: TFile, gid: string, completed: boolean) {
    if (await this.setTaskCompleted(gid, completed, { notify: true })) {
      await this.app.fileManager.processFrontMatter(file, (f: AsanaFrontmatter) => {
        f["asana-task-completed"] = completed;
      });
    }
  }
}
