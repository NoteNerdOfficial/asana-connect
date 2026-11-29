export interface AsanaWorkspace {
  gid: string;
  name: string;
}

export interface AsanaProject {
  gid: string;
  name: string;
  color?: string | null;
  permalink_url?: string;
}

export interface AsanaTag {
  gid: string;
  name: string;
}

export interface AsanaEnumValue {
  gid: string;
  name: string;
  color: string | null;
}

export interface AsanaCustomField {
  gid: string;
  name: string;
  display_value: string | null;
  resource_subtype?: string;
  enum_value?: AsanaEnumValue | null;
}

export interface AsanaUserCompact {
  gid: string;
  name: string;
  email?: string;
}

export interface AsanaUser extends AsanaUserCompact {
  workspaces: AsanaWorkspace[];
}

export interface AsanaMembership {
  project?: { gid: string; name: string };
  section?: { gid: string; name: string } | null;
}

export interface AsanaTask {
  gid: string;
  name: string;
  notes: string;
  completed: boolean;
  completed_at?: string | null;
  due_on: string | null;
  assignee: { gid: string; name: string } | null;
  projects: AsanaProject[];
  memberships?: AsanaMembership[];
  tags: AsanaTag[];
  permalink_url: string;
  created_at: string;
  modified_at: string;
  custom_fields: AsanaCustomField[];
  num_subtasks?: number;
}

export interface CreateTaskParams {
  name: string;
  notes?: string;
  due_on?: string;
  workspace?: string;
  projects?: string[];
  assignee?: string;
}

export interface AsanaPluginSettings {
  /** Only used when Obsidian's SecretStorage is unavailable (< 1.11.4). */
  pat: string;
  defaultWorkspaceGid: string;
  defaultWorkspaceName: string;
  defaultProjectGid: string;
  defaultProjectName: string;
  defaultAssignee: string;
  showCompletedTasks: boolean;
  taskListRefreshInterval: number;
  syncCheckboxLines: boolean;
  linkBackToNote: boolean;
}

export const DEFAULT_SETTINGS: AsanaPluginSettings = {
  pat: "",
  defaultWorkspaceGid: "",
  defaultWorkspaceName: "",
  defaultProjectGid: "",
  defaultProjectName: "",
  defaultAssignee: "me",
  showCompletedTasks: false,
  taskListRefreshInterval: 300,
  syncCheckboxLines: true,
  linkBackToNote: true,
};

export interface AsanaFrontmatter {
  "asana-task-gid"?: string;
  "asana-task-url"?: string;
  "asana-task-name"?: string;
  "asana-task-completed"?: boolean;
  "asana-due-on"?: string;
  "asana-assignee"?: string;
}
