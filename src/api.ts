import { requestUrl, RequestUrlResponse } from "obsidian";
import {
  AsanaProject,
  AsanaTask,
  AsanaUser,
  AsanaUserCompact,
  AsanaWorkspace,
  CreateTaskParams,
} from "./types";
import { addDays, localToday } from "./util/dates";

const BASE = "https://app.asana.com/api/1.0";
export const TASK_FIELDS = [
  "gid",
  "name",
  "notes",
  "completed",
  "completed_at",
  "due_on",
  "assignee.name",
  "permalink_url",
  "created_at",
  "modified_at",
  "num_subtasks",
  "projects.name",
  "memberships.project.name",
  "memberships.section.name",
  "tags.name",
  "custom_fields.name",
  "custom_fields.display_value",
  "custom_fields.resource_subtype",
  "custom_fields.enum_value.name",
  "custom_fields.enum_value.color",
].join(",");

const CACHE_TTL_MS = 60_000;
const MAX_RETRIES = 3;
const MAX_PAGES = 10; // 10 × 100 = up to 1000 tasks per list

/** How far back completed tasks are included when a list asks for them. */
const COMPLETED_LOOKBACK_DAYS = 14;

export class AsanaError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "AsanaError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
}

interface Envelope<T> {
  data: T;
  next_page?: { offset: string } | null;
}

function friendlyError(res: RequestUrlResponse): AsanaError {
  let detail = "";
  try {
    const json = res.json as { errors?: { message?: string }[] };
    detail = json.errors?.map((e) => e.message).filter(Boolean).join("; ") ?? "";
  } catch {
    detail = res.text?.slice(0, 200) ?? "";
  }
  switch (res.status) {
    case 401:
      return new AsanaError(401, "Your Asana token is missing or invalid. Check the plugin settings.");
    case 402:
      return new AsanaError(402, "This feature needs a paid Asana plan. " + detail);
    case 403:
      return new AsanaError(403, "You don't have access to this in Asana. " + detail);
    case 404:
      return new AsanaError(404, "Not found in Asana. It may have been deleted, or the ID is wrong.");
    case 429:
      return new AsanaError(429, "Asana rate limit reached. Try again in a minute.");
    default:
      return new AsanaError(res.status, `Asana error ${res.status}${detail ? ": " + detail : ""}`);
  }
}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/**
 * One shared client per plugin. GETs are cached for a minute and concurrent identical
 * requests are de-duplicated, so a note full of embeds costs one request per task.
 * Any write clears the cache.
 */
export class AsanaAPI {
  private cache = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(private getToken: () => string) {}

  get hasToken(): boolean {
    return !!this.getToken();
  }

  clearCache() {
    this.cache.clear();
  }

  private async send<T>(path: string, opts: RequestOptions = {}): Promise<Envelope<T>> {
    const token = this.getToken();
    if (!token) throw new AsanaError(401, "Add your Asana token in the plugin settings first.");

    for (let attempt = 0; ; attempt++) {
      const res = await requestUrl({
        url: `${BASE}${path}`,
        method: opts.method ?? "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: opts.body !== undefined ? JSON.stringify({ data: opts.body }) : undefined,
        throw: false,
      });
      if (res.status === 429 && attempt < MAX_RETRIES) {
        const retryAfter = Number(res.headers["retry-after"] ?? res.headers["Retry-After"]) || 2 ** attempt;
        await sleep(Math.min(retryAfter, 60) * 1000);
        continue;
      }
      if (res.status >= 400) throw friendlyError(res);
      return res.json as Envelope<T>;
    }
  }

  private cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as Promise<T>;
    const value = load();
    this.cache.set(key, { at: Date.now(), value });
    value.catch(() => this.cache.delete(key));
    return value;
  }

  private get<T>(path: string): Promise<T> {
    return this.cached(path, async () => (await this.send<T>(path)).data);
  }

  /** Follows Asana's offset pagination. */
  private getAll<T>(path: string): Promise<T[]> {
    return this.cached("all:" + path, async () => {
      const out: T[] = [];
      let offset: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const sep = path.includes("?") ? "&" : "?";
        const env = await this.send<T[]>(`${path}${sep}limit=100${offset ? `&offset=${offset}` : ""}`);
        out.push(...env.data);
        offset = env.next_page?.offset;
        if (!offset) break;
      }
      return out;
    });
  }

  private async write<T>(path: string, method: "POST" | "PUT", body: unknown): Promise<T> {
    const env = await this.send<T>(path, { method, body });
    this.clearCache();
    return env.data;
  }

  private completedSince(includeCompleted: boolean): string {
    return includeCompleted ? addDays(localToday(), -COMPLETED_LOOKBACK_DAYS) : "now";
  }

  getMe(): Promise<AsanaUser> {
    return this.get("/users/me?opt_fields=gid,name,email,workspaces.name");
  }

  async getWorkspaces(): Promise<AsanaWorkspace[]> {
    return (await this.getMe()).workspaces;
  }

  getTask(gid: string): Promise<AsanaTask> {
    return this.get(`/tasks/${encodeURIComponent(gid)}?opt_fields=${TASK_FIELDS}`);
  }

  getSubtasks(gid: string): Promise<AsanaTask[]> {
    return this.getAll(`/tasks/${encodeURIComponent(gid)}/subtasks?opt_fields=${TASK_FIELDS}`);
  }

  getMyTasks(workspaceGid: string, includeCompleted = false): Promise<AsanaTask[]> {
    const q = new URLSearchParams({
      assignee: "me",
      workspace: workspaceGid,
      completed_since: this.completedSince(includeCompleted),
      opt_fields: TASK_FIELDS,
    });
    return this.getAll(`/tasks?${q.toString()}`);
  }

  getProjectTasks(projectGid: string, includeCompleted = false): Promise<AsanaTask[]> {
    const q = new URLSearchParams({
      completed_since: this.completedSince(includeCompleted),
      opt_fields: TASK_FIELDS,
    });
    return this.getAll(`/projects/${encodeURIComponent(projectGid)}/tasks?${q.toString()}`);
  }

  getProjects(workspaceGid: string): Promise<AsanaProject[]> {
    const q = new URLSearchParams({
      workspace: workspaceGid,
      archived: "false",
      opt_fields: "gid,name,color,permalink_url",
    });
    return this.getAll(`/projects?${q.toString()}`);
  }

  /** Typeahead works on every Asana plan (unlike /tasks/search, which is paid-only). */
  async searchTasks(workspaceGid: string, query: string): Promise<AsanaTask[]> {
    const q = new URLSearchParams({
      resource_type: "task",
      query,
      count: "20",
      opt_fields: TASK_FIELDS,
    });
    const env = await this.send<AsanaTask[]>(`/workspaces/${encodeURIComponent(workspaceGid)}/typeahead?${q.toString()}`);
    return env.data;
  }

  async searchUsers(workspaceGid: string, query: string): Promise<AsanaUserCompact[]> {
    const q = new URLSearchParams({ resource_type: "user", query, count: "10", opt_fields: "gid,name,email" });
    const env = await this.send<AsanaUserCompact[]>(
      `/workspaces/${encodeURIComponent(workspaceGid)}/typeahead?${q.toString()}`
    );
    return env.data;
  }

  createTask(params: CreateTaskParams): Promise<AsanaTask> {
    return this.write(`/tasks?opt_fields=${TASK_FIELDS}`, "POST", params);
  }

  setCompleted(gid: string, completed: boolean): Promise<AsanaTask> {
    return this.write(`/tasks/${encodeURIComponent(gid)}?opt_fields=${TASK_FIELDS}`, "PUT", { completed });
  }

  updateTask(gid: string, fields: Record<string, unknown>): Promise<AsanaTask> {
    return this.write(`/tasks/${encodeURIComponent(gid)}?opt_fields=${TASK_FIELDS}`, "PUT", fields);
  }
}
