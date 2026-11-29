// Pure parsing helpers (no Obsidian imports, so they can be unit tested).

export type ListMode = "my-tasks" | "project";
export type DueFilter = "overdue" | "today" | "this-week" | "next-7-days" | "no-date";
export type SortKey = "due" | "name" | "created" | "none";

export interface TaskListOptions {
  mode: ListMode;
  workspaceGid?: string;
  projectGid?: string;
  limit?: number;
  showCompleted?: boolean;
  title?: string;
  section?: string;
  tag?: string;
  due?: DueFilter;
  sort: SortKey;
}

export interface ParsedListOptions {
  options: TaskListOptions;
  errors: string[];
}

const MODES: ListMode[] = ["my-tasks", "project"];
const DUE_FILTERS: DueFilter[] = ["overdue", "today", "this-week", "next-7-days", "no-date"];
const SORTS: SortKey[] = ["due", "name", "created", "none"];

function unquote(v: string): string {
  return v.replace(/^["']|["']$/g, "");
}

export function parseListOptions(source: string, defaultWorkspaceGid: string): ParsedListOptions {
  const options: TaskListOptions = { mode: "my-tasks", workspaceGid: defaultWorkspaceGid, sort: "due" };
  const errors: string[] = [];
  let explicitMode = false;

  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const idx = line.indexOf(":");
    if (idx === -1) {
      errors.push(`Ignored line "${line}" (expected "key: value").`);
      continue;
    }
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = unquote(line.slice(idx + 1).trim());
    if (!value) continue;

    switch (key) {
      case "mode":
        explicitMode = true;
        if ((MODES as string[]).includes(value)) options.mode = value as ListMode;
        else errors.push(`Unknown mode "${value}". Use ${MODES.join(" or ")}.`);
        break;
      case "project":
        options.projectGid = resolveGid(value) ?? value;
        break;
      case "workspace":
        options.workspaceGid = value;
        break;
      case "limit": {
        const n = parseInt(value, 10);
        if (n > 0) options.limit = n;
        else errors.push(`limit must be a positive number.`);
        break;
      }
      case "show-completed":
        options.showCompleted = value === "true";
        break;
      case "title":
        options.title = value;
        break;
      case "section":
        options.section = value;
        break;
      case "tag":
        options.tag = value;
        break;
      case "due":
        if ((DUE_FILTERS as string[]).includes(value)) options.due = value as DueFilter;
        else errors.push(`Unknown due filter "${value}". Use ${DUE_FILTERS.join(", ")}.`);
        break;
      case "sort":
        if ((SORTS as string[]).includes(value)) options.sort = value as SortKey;
        else errors.push(`Unknown sort "${value}". Use ${SORTS.join(", ")}.`);
        break;
      default:
        errors.push(`Unknown option "${key}".`);
    }
  }

  if (!explicitMode && options.projectGid) options.mode = "project";
  if (options.mode === "project" && !options.projectGid) {
    errors.push(`mode: project needs a "project: <gid or URL>" line.`);
  }
  return { options, errors };
}

/**
 * Extracts a task (or project) GID from a bare GID or any Asana URL format:
 *   https://app.asana.com/0/<project>/<task>
 *   https://app.asana.com/0/<project>/<task>/f
 *   https://app.asana.com/1/<workspace>/project/<project>/task/<task>
 *   https://app.asana.com/1/<workspace>/task/<task>
 *   https://app.asana.com/1/<workspace>/project/<project>  (→ project gid)
 */
export function resolveGid(raw: string): string | null {
  const s = raw.trim();
  if (/^\d+$/.test(s)) return s;
  if (!/asana\.com/.test(s)) return null;

  const path = s.replace(/^[a-z]+:\/\/[^/]+/i, "").split(/[?#]/)[0];
  const task = /\/task\/(\d+)/.exec(path);
  if (task) return task[1];

  const legacy = /^\/0\/\d+\/(\d+)/.exec(path);
  if (legacy) return legacy[1];

  const project = /\/project\/(\d+)/.exec(path);
  if (project) return project[1];

  const all = path.match(/\d{6,}/g);
  return all ? all[all.length - 1] : null;
}

const ASANA_URL_RE = /https?:\/\/app\.asana\.com\/[^\s)\]>]+/;

/** Finds the first Asana URL in a line of text. */
export function findAsanaUrl(line: string): string | null {
  const m = ASANA_URL_RE.exec(line);
  return m ? m[0] : null;
}

const CHECKBOX_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([^\]])(\])/;

/** Returns checkbox state of a markdown task line, or null if it is not a task line. */
export function lineCheckboxState(line: string): { checked: boolean; charIndex: number } | null {
  const m = CHECKBOX_RE.exec(line);
  if (!m) return null;
  return { checked: m[2] !== " ", charIndex: m[1].length };
}

/**
 * Finds the checklist line to revert after a failed sync: a task line that links to
 * `gid` and is still in the state we tried to sync. Prefers `hintLine` (where the
 * change happened), then the nearest matching line, so edits elsewhere in the note
 * between the click and the failure don't send the revert to the wrong place.
 * Returns the line index and the index of the checkbox character, or null.
 */
export function findRevertLine(
  lines: string[],
  gid: string,
  checked: boolean,
  hintLine: number
): { line: number; charIndex: number } | null {
  const matches = (i: number) => {
    const text = lines[i];
    if (text === undefined) return null;
    const state = lineCheckboxState(text);
    if (!state || state.checked !== checked) return null;
    const url = findAsanaUrl(text);
    if (!url || resolveGid(url) !== gid) return null;
    return { line: i, charIndex: state.charIndex };
  };
  const hit = matches(hintLine);
  if (hit) return hit;
  for (let d = 1; d < lines.length; d++) {
    const found = matches(hintLine - d) ?? matches(hintLine + d);
    if (found) return found;
  }
  return null;
}

/** Returns `line` with its checkbox set to the given state. */
export function setLineCheckbox(line: string, charIndex: number, checked: boolean): string {
  return line.slice(0, charIndex) + (checked ? "x" : " ") + line.slice(charIndex + 1);
}
