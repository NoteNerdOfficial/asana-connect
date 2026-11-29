import { App, DropdownComponent, Notice, PluginSettingTab, Setting } from "obsidian";
import type AsanaPlugin from "./main";
import { AsanaProject, AsanaWorkspace } from "./types";
import { UserSuggest } from "./ui/UserSuggest";
import { errorMessage } from "./errors";

export class AsanaSettingTab extends PluginSettingTab {
  private workspaces: AsanaWorkspace[] | null = null;
  private connectedAs: string | null = null;
  private connectError: string | null = null;

  constructor(app: App, private plugin: AsanaPlugin) {
    super(app, plugin);
  }

  private async connect(): Promise<void> {
    try {
      const me = await this.plugin.api.getMe();
      this.connectedAs = me.name;
      this.connectError = null;
      this.workspaces = me.workspaces;
      const s = this.plugin.settings;
      if (!me.workspaces.some((w) => w.gid === s.defaultWorkspaceGid)) {
        s.defaultWorkspaceGid = me.workspaces[0]?.gid ?? "";
        s.defaultWorkspaceName = me.workspaces[0]?.name ?? "";
        s.defaultProjectGid = "";
        s.defaultProjectName = "";
        await this.plugin.saveSettings();
      }
    } catch (e) {
      this.connectedAs = null;
      this.workspaces = null;
      this.connectError = errorMessage(e);
    }
  }

  display(): void {
    const { containerEl } = this;
    const s = this.plugin.settings;
    containerEl.empty();

    // ── Connection ─────────────────────────────────────────────
    const tokenSetting = new Setting(containerEl).setName("Personal access token");
    const desc = tokenSetting.descEl;
    desc.appendText("Create one in Asana under ");
    desc.createEl("a", { text: "Developer console → Personal access tokens", href: "https://app.asana.com/0/my-apps" });
    desc.appendText(
      this.plugin.usesSecretStorage
        ? ". Stored in Obsidian's secure storage, not in the vault."
        : ". Stored in this vault's plugin data (data.json), so don't sync it publicly."
    );
    let pending = this.plugin.getToken();
    tokenSetting.addText((t) => {
      t.inputEl.type = "password";
      t.inputEl.autocomplete = "off";
      t.setPlaceholder("2/1234…").setValue(pending).onChange((v) => (pending = v.trim()));
    });
    tokenSetting.addButton((b) =>
      b
        .setButtonText(this.connectedAs ? "Reconnect" : "Connect")
        .setCta()
        .onClick(async () => {
          b.setButtonText("Connecting…").setDisabled(true);
          await this.plugin.setToken(pending);
          this.plugin.api.clearCache();
          await this.connect();
          if (this.connectedAs) new Notice(`Connected to Asana as ${this.connectedAs}`);
          this.display();
        })
    );

    const status = containerEl.createDiv({ cls: "asana-settings-status" });
    if (this.connectedAs) {
      status.addClass("is-ok");
      status.setText(`✓ Connected as ${this.connectedAs}`);
    } else if (this.connectError) {
      status.addClass("is-error");
      status.setText(this.connectError);
    } else if (!this.plugin.getToken()) {
      status.setText("Not connected yet.");
    } else {
      status.setText("Checking connection…");
      void this.connect().then(() => this.display());
    }

    // ── Defaults ───────────────────────────────────────────────
    new Setting(containerEl).setName("Defaults").setHeading();

    new Setting(containerEl)
      .setName("Workspace")
      .setDesc("Used by the sidebar, search, and blocks that don't name one.")
      .addDropdown((d) => {
        const list = this.workspaces ?? (s.defaultWorkspaceGid ? [{ gid: s.defaultWorkspaceGid, name: s.defaultWorkspaceName || s.defaultWorkspaceGid }] : []);
        if (!list.length) d.addOption("", "Connect first");
        for (const w of list) d.addOption(w.gid, w.name);
        d.setValue(s.defaultWorkspaceGid).setDisabled(!this.workspaces);
        d.onChange(async (v) => {
          s.defaultWorkspaceGid = v;
          s.defaultWorkspaceName = list.find((w) => w.gid === v)?.name ?? "";
          s.defaultProjectGid = "";
          s.defaultProjectName = "";
          await this.plugin.saveSettings();
          this.display();
        });
      });

    new Setting(containerEl)
      .setName("Project for new tasks")
      .setDesc("Pre-selected in the create-task dialog.")
      .addDropdown((d) => {
        d.addOption(s.defaultProjectGid, s.defaultProjectName || (s.defaultProjectGid ? s.defaultProjectGid : "No project"));
        d.setValue(s.defaultProjectGid);
        d.setDisabled(true);
        d.onChange(async (v) => {
          s.defaultProjectGid = v;
          s.defaultProjectName = v ? d.selectEl.selectedOptions[0]?.text ?? "" : "";
          await this.plugin.saveSettings();
        });
        if (this.workspaces && s.defaultWorkspaceGid) void this.fillProjects(d);
      });

    new Setting(containerEl)
      .setName("Assignee for new tasks")
      .setDesc("Type a name to search, or “me”.")
      .addText((t) => {
        t.setPlaceholder("me").setValue(s.defaultAssignee === "me" ? "me" : s.defaultAssignee);
        t.onChange(async (v) => {
          const val = v.trim();
          if (!val || val.toLowerCase() === "me" || /^\d+$/.test(val)) {
            s.defaultAssignee = !val || val.toLowerCase() === "me" ? "me" : val;
            await this.plugin.saveSettings();
          }
        });
        new UserSuggest(this.app, t.inputEl, this.plugin.api, () => s.defaultWorkspaceGid, (u) => {
          s.defaultAssignee = u.gid;
          void this.plugin.saveSettings();
        });
      });

    // ── Behaviour ──────────────────────────────────────────────
    new Setting(containerEl).setName("Behaviour").setHeading();

    new Setting(containerEl)
      .setName("Sync checkboxes in notes")
      .setDesc("Ticking a checklist item that contains an Asana task link completes the task in Asana, and unticking reopens it. If Asana can't be updated, the checkbox is changed back.")
      .addToggle((t) =>
        t.setValue(s.syncCheckboxLines).onChange(async (v) => {
          s.syncCheckboxLines = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Link new tasks back to the note")
      .setDesc("When creating a task from a note, add an Obsidian link to the task description by default.")
      .addToggle((t) =>
        t.setValue(s.linkBackToNote).onChange(async (v) => {
          s.linkBackToNote = v;
          await this.plugin.saveSettings();
        })
      );

    // ── Display ────────────────────────────────────────────────
    new Setting(containerEl).setName("Display").setHeading();

    new Setting(containerEl)
      .setName("Show recently completed tasks")
      .setDesc("Include tasks completed in the last 14 days in lists and the sidebar. Blocks can override with show-completed.")
      .addToggle((t) =>
        t.setValue(s.showCompletedTasks).onChange(async (v) => {
          s.showCompletedTasks = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Sidebar refresh interval")
      .setDesc("In minutes. 0 turns auto-refresh off.")
      .addText((t) => {
        t.inputEl.type = "number";
        t.inputEl.min = "0";
        t.inputEl.addClass("asana-number-input");
        t.setValue(String(Math.round(s.taskListRefreshInterval / 60))).onChange(async (v) => {
          const n = Number(v);
          if (Number.isFinite(n) && n >= 0) {
            s.taskListRefreshInterval = Math.round(n * 60);
            await this.plugin.saveSettings();
          }
        });
      });

    new Setting(containerEl).setName("Support").setHeading();
    new Setting(containerEl)
      .setName("Buy me a coffee")
      .setDesc("Asana Connect is free and built by one person. If it saves you time, a coffee helps keep it going.")
      .addButton((btn) =>
        btn.setButtonText("Buy me a coffee").onClick(() => {
          window.open("https://buymeacoffee.com/notenerd", "_blank");
        })
      );
  }

  private async fillProjects(d: DropdownComponent) {
    const s = this.plugin.settings;
    let projects: AsanaProject[] = [];
    try {
      projects = await this.plugin.api.getProjects(s.defaultWorkspaceGid);
    } catch {
      return;
    }
    d.selectEl.empty();
    d.addOption("", "No project");
    for (const p of projects.slice().sort((a, b) => a.name.localeCompare(b.name))) d.addOption(p.gid, p.name);
    d.setValue(s.defaultProjectGid);
    d.setDisabled(false);
  }
}
