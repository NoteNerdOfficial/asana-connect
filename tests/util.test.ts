import { describe, expect, it } from "vitest";
import { addDays, dueBucket, formatDue, localToday, parseISODate } from "../src/util/dates";
import { findAsanaUrl, findRevertLine, lineCheckboxState, parseListOptions, resolveGid, setLineCheckbox } from "../src/util/parse";
import { applyListOptions, groupByDue } from "../src/util/filter";
import type { AsanaTask } from "../src/types";

const TODAY = "2026-07-15"; // a Wednesday

function task(p: Partial<AsanaTask>): AsanaTask {
  return {
    gid: "1",
    name: "t",
    notes: "",
    completed: false,
    due_on: null,
    assignee: null,
    projects: [],
    tags: [],
    permalink_url: "",
    created_at: "2026-01-01T00:00:00Z",
    modified_at: "2026-01-01T00:00:00Z",
    custom_fields: [],
    ...p,
  };
}

describe("dates", () => {
  it("localToday uses the local calendar date, not UTC", () => {
    // 23:30 local on Jul 14 must still be Jul 14 regardless of UTC offset.
    expect(localToday(new Date(2026, 6, 14, 23, 30))).toBe("2026-07-14");
    expect(localToday(new Date(2026, 6, 15, 0, 5))).toBe("2026-07-15");
  });

  it("parses YYYY-MM-DD as local midnight", () => {
    const d = parseISODate("2026-07-15")!;
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 6, 15, 0]);
    expect(parseISODate("15/07/2026")).toBeNull();
  });

  it("addDays crosses month and year boundaries", () => {
    expect(addDays("2026-07-31", 1)).toBe("2026-08-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("buckets due dates; a task due today is NOT overdue", () => {
    expect(dueBucket("2026-07-14", TODAY)).toBe("overdue");
    expect(dueBucket(TODAY, TODAY)).toBe("today");
    expect(dueBucket("2026-07-16", TODAY)).toBe("upcoming");
    expect(dueBucket(null, TODAY)).toBe("none");
  });

  it("formats relative due labels", () => {
    expect(formatDue(TODAY, TODAY)).toBe("Today");
    expect(formatDue("2026-07-16", TODAY)).toBe("Tomorrow");
    expect(formatDue("2026-07-14", TODAY)).toBe("Yesterday");
    expect(formatDue("2026-07-17", TODAY)).toBe("Fri");
    expect(formatDue("2026-08-03", TODAY)).toBe("Aug 3");
    expect(formatDue("2026-07-01", TODAY)).toBe("Jul 1");
    expect(formatDue("2027-01-02", TODAY)).toBe("Jan 2, 2027");
  });
});

describe("resolveGid", () => {
  it.each([
    ["1234567890", "1234567890"],
    ["  1234567890 \n", "1234567890"],
    ["https://app.asana.com/0/111111111/222222222", "222222222"],
    ["https://app.asana.com/0/111111111/222222222/f", "222222222"],
    ["https://app.asana.com/0/0/222222222/f", "222222222"],
    ["https://app.asana.com/1/999999999/project/111111111/task/222222222", "222222222"],
    ["https://app.asana.com/1/999999999/task/222222222?focus=true", "222222222"],
    ["https://app.asana.com/1/999999999/project/111111111/list", "111111111"],
  ])("%s → %s", (input, gid) => {
    expect(resolveGid(input)).toBe(gid);
  });

  it("rejects non-Asana text", () => {
    expect(resolveGid("hello")).toBeNull();
    expect(resolveGid("https://example.com/123456789")).toBeNull();
  });
});

describe("parseListOptions", () => {
  it("defaults to my-tasks in the default workspace, sorted by due", () => {
    const { options, errors } = parseListOptions("", "ws1");
    expect(options).toMatchObject({ mode: "my-tasks", workspaceGid: "ws1", sort: "due" });
    expect(errors).toEqual([]);
  });

  it("parses all keys, quoted titles, and URLs containing colons", () => {
    const { options, errors } = parseListOptions(
      [
        'title: "Sprint: week 3"',
        "project: https://app.asana.com/1/9/project/123456789/list",
        "limit: 5",
        "show-completed: true",
        "section: Doing",
        "tag: #urgent",
        "due: this-week",
        "sort: name",
      ].join("\n"),
      "ws1"
    );
    expect(errors).toEqual([]);
    expect(options).toMatchObject({
      mode: "project",
      projectGid: "123456789",
      title: "Sprint: week 3",
      limit: 5,
      showCompleted: true,
      section: "Doing",
      tag: "#urgent",
      due: "this-week",
      sort: "name",
    });
  });

  it("reports bad values instead of silently ignoring them", () => {
    const { options, errors } = parseListOptions("mode: projects\nlimit: zero\nfoo: bar", "ws");
    expect(options.mode).toBe("my-tasks");
    expect(errors).toHaveLength(3);
  });

  it("requires a project in project mode", () => {
    expect(parseListOptions("mode: project", "ws").errors[0]).toMatch(/needs a "project/);
  });
});

describe("checkbox lines", () => {
  it("finds the checkbox and the Asana URL", () => {
    const line = "  - [ ] Ship it [Ship it](https://app.asana.com/0/1/222222222)";
    expect(lineCheckboxState(line)).toEqual({ checked: false, charIndex: 5 });
    expect(lineCheckboxState("1. [x] done")).toEqual({ checked: true, charIndex: 4 });
    expect(lineCheckboxState("just text")).toBeNull();
    expect(findAsanaUrl(line)).toBe("https://app.asana.com/0/1/222222222");
  });
});

describe("applyListOptions", () => {
  const tasks = [
    task({ gid: "a", name: "B", due_on: "2026-07-20" }),
    task({ gid: "b", name: "A", due_on: "2026-07-10" }),
    task({ gid: "c", name: "C", due_on: null, tags: [{ gid: "t", name: "urgent" }] }),
    task({ gid: "d", name: "D", completed: true, due_on: TODAY }),
    task({
      gid: "e",
      name: "E",
      due_on: TODAY,
      memberships: [{ project: { gid: "p", name: "P" }, section: { gid: "s", name: "Doing" } }],
    }),
  ];
  const base = parseListOptions("", "ws").options;

  it("hides completed and sorts by due with undated last", () => {
    expect(applyListOptions(tasks, base, false, TODAY).map((t) => t.gid)).toEqual(["b", "e", "a", "c"]);
  });

  it("filters by tag, section, due and limit", () => {
    const run = (src: string) =>
      applyListOptions(tasks, parseListOptions(src, "ws").options, true, TODAY).map((t) => t.gid);
    expect(run("tag: #Urgent")).toEqual(["c"]);
    expect(run("section: doing")).toEqual(["e"]);
    expect(run("due: overdue")).toEqual(["b"]);
    expect(run("due: today")).toEqual(["d", "e"]);
    expect(run("due: next-7-days")).toEqual(["d", "e", "a"]);
    expect(run("due: no-date")).toEqual(["c"]);
    expect(run("sort: name\nlimit: 2")).toEqual(["b", "a"]);
  });

  it("groups into sidebar buckets", () => {
    const g = groupByDue(tasks, TODAY);
    expect(g.overdue.map((t) => t.gid)).toEqual(["b"]);
    expect(g.today.map((t) => t.gid)).toEqual(["d", "e"]);
    expect(g.upcoming.map((t) => t.gid)).toEqual(["a"]);
    expect(g.none.map((t) => t.gid)).toEqual(["c"]);
  });
});

describe("reverting a failed checkbox sync", () => {
  const url = (gid: string) => `https://app.asana.com/0/1/${gid}`;
  const note = [
    "# Plan",
    `- [x] [Ship it](${url("222222222")})`,
    "- [x] unrelated item",
    `- [ ] [Other task](${url("333333333")})`,
    `- [x] [Ship it again](${url("222222222")})`,
  ];

  it("reverts the line where the change happened", () => {
    expect(findRevertLine(note, "222222222", true, 1)).toEqual({ line: 1, charIndex: 3 });
  });

  it("finds the nearest matching line when lines moved", () => {
    // Hint points at line 2 (a line was inserted above); nearest match is line 1.
    expect(findRevertLine(note, "222222222", true, 2)).toEqual({ line: 1, charIndex: 3 });
    expect(findRevertLine(note, "222222222", true, 4)).toEqual({ line: 4, charIndex: 3 });
  });

  it("ignores lines already in the other state or linking other tasks", () => {
    expect(findRevertLine(note, "333333333", true, 3)).toBeNull();
    expect(findRevertLine(note, "999999999", true, 1)).toBeNull();
  });

  it("flips the checkbox character only", () => {
    expect(setLineCheckbox(note[1], 3, false)).toBe(`- [ ] [Ship it](${url("222222222")})`);
    expect(setLineCheckbox(note[3], 3, true)).toBe(`- [x] [Other task](${url("333333333")})`);
  });
});
