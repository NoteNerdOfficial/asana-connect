import type { AsanaTask } from "../types";
import { addDays, dueBucket, DueBucket } from "./dates";
import type { TaskListOptions } from "./parse";

/** Applies show-completed, section, tag, due filters, sort and limit. Pure. */
export function applyListOptions(
  tasks: AsanaTask[],
  opts: TaskListOptions,
  showCompleted: boolean,
  today: string
): AsanaTask[] {
  let out = tasks.slice();

  if (!showCompleted) out = out.filter((t) => !t.completed);

  if (opts.section) {
    const want = opts.section.toLowerCase();
    out = out.filter((t) =>
      (t.memberships ?? []).some(
        (m) =>
          m.section?.name.toLowerCase() === want &&
          (!opts.projectGid || m.project?.gid === opts.projectGid)
      )
    );
  }

  if (opts.tag) {
    const want = opts.tag.replace(/^#/, "").toLowerCase();
    out = out.filter((t) => (t.tags ?? []).some((tag) => tag.name.toLowerCase() === want));
  }

  if (opts.due) {
    const weekEnd = addDays(today, 6);
    out = out.filter((t) => {
      const b = dueBucket(t.due_on, today);
      switch (opts.due) {
        case "overdue":
          return b === "overdue";
        case "today":
          return b === "today";
        case "this-week":
          return !!t.due_on && t.due_on <= weekEnd;
        case "next-7-days":
          return !!t.due_on && t.due_on >= today && t.due_on <= weekEnd;
        case "no-date":
          return b === "none";
        default:
          return true;
      }
    });
  }

  out = sortTasks(out, opts.sort);
  if (opts.limit) out = out.slice(0, opts.limit);
  return out;
}

export function sortTasks(tasks: AsanaTask[], sort: TaskListOptions["sort"]): AsanaTask[] {
  const out = tasks.slice();
  switch (sort) {
    case "due":
      // Dated tasks first (earliest first), undated last; stable otherwise.
      return out.sort((a, b) => {
        if (a.due_on === b.due_on) return 0;
        if (!a.due_on) return 1;
        if (!b.due_on) return -1;
        return a.due_on < b.due_on ? -1 : 1;
      });
    case "name":
      return out.sort((a, b) => a.name.localeCompare(b.name));
    case "created":
      return out.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    default:
      return out;
  }
}

export function groupByDue(tasks: AsanaTask[], today: string): Record<DueBucket, AsanaTask[]> {
  const groups: Record<DueBucket, AsanaTask[]> = { overdue: [], today: [], upcoming: [], none: [] };
  for (const t of sortTasks(tasks, "due")) groups[dueBucket(t.due_on, today)].push(t);
  return groups;
}
