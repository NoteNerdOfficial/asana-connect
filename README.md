# Asana Connect

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/notenerd)

Embed, create, search, and sync Asana tasks directly inside Obsidian. Works with any Asana workspace or project, on free and paid plans.

![A note with an embedded Asana task, a "This week" task list and synced checklist items, next to the My tasks sidebar grouped into Overdue, Today, Upcoming and No due date](screenshots/overview.png)

## Setup

1. Open **Settings → Asana Connect**.
2. Paste a personal access token (create one in Asana's [developer console](https://app.asana.com/0/my-apps)) and click **Connect**.
3. Pick your workspace, and optionally a default project and assignee for new tasks. No GIDs to copy.

**Where the token lives:** on Obsidian 1.11.4 and later it is kept in Obsidian's secure storage, outside your vault. On older versions it is saved in this plugin's `data.json` inside the vault, so don't publish or publicly sync that file.

## Features

### 1. Task embed (single task)

Paste a task URL (any Asana URL format) or GID in a fenced code block:

````
```asana-task
https://app.asana.com/1/123/project/456/task/789
```
````

Shows the task name with a checkbox (complete/reopen), assignee, relative due date (overdue in red, today highlighted), projects, tags, coloured custom fields, the description (with *Show more*), and an expandable subtask list.

![Task embed showing assignee, due date, project, tag, coloured custom fields, description and an expanded subtask list](screenshots/task-embed-open.png)

Completed tasks are dimmed and struck through:

![Completed task embed](screenshots/task-embed-completed.png)

### 2. Task list block

````
```asana-tasks
title: This week
due: this-week
limit: 15
```
````

````
```asana-tasks
project: https://app.asana.com/1/123/project/456/list
section: Doing
tag: urgent
sort: name
show-completed: true
```
````

| Key | Values | Default |
|---|---|---|
| `mode` | `my-tasks` / `project` | `my-tasks` (or `project` when `project` is set) |
| `project` | project URL or GID | — |
| `workspace` | workspace GID | settings default |
| `section` | section name (project lists) | — |
| `tag` | tag name | — |
| `due` | `overdue` / `today` / `this-week` / `next-7-days` / `no-date` | — |
| `sort` | `due` / `name` / `created` / `none` | `due` |
| `limit` | number | no limit |
| `show-completed` | `true` / `false` (tasks completed in the last 14 days) | settings default |
| `title` | any text | "My tasks" / "Project tasks" |

Typos are reported inside the block instead of being silently ignored. Each list has **+** (create a task, pre-set to the block's project) and refresh buttons.

![Task list block titled "This week", showing tasks with their project and relative due dates](screenshots/task-list-block.png)

### 3. My tasks sidebar

Click the ribbon icon or run **Open my tasks sidebar**. Tasks are grouped into Overdue, Today, Upcoming and No due date, with counts and due labels. Tick a task to complete it. The sidebar auto-refreshes (default every 5 minutes) and updates instantly when you change a task anywhere else in Obsidian.

### 4. Create tasks

**Create task** opens a dialog with name, description, date picker, people search for the assignee, a project dropdown, and the workspace under *More options*. Press **⌘/Ctrl + Enter** to create.

When you create a task from a note, *Link back to this note* adds an `obsidian://` link to the task description so you can jump back from Asana.

**Create task from selection and insert it** uses the selected text as the task name and replaces it with a link or an embedded card.

![Create task dialog with a name, description, date picker, assignee, project dropdown and the link-back option](screenshots/create-task-modal.png)

### 5. Search and insert

**Search tasks and insert link** / **Search tasks and insert embedded card**: your open tasks show immediately; typing searches the whole workspace (works on free Asana plans).

### 6. Checklist sync

Any checklist line with an Asana task link stays in sync:

```markdown
- [ ] [Draft launch email](https://app.asana.com/0/123/456)
```

Ticking the box (in Live Preview or Reading view) completes the task in Asana; unticking reopens it. If Asana can't be updated (for example you're offline), the checkbox is changed back so your note always matches Asana. Changes that arrive from outside the editor, such as Obsidian Sync or git, are left alone. **Complete or reopen the task linked on this line** does the same from the keyboard (bind it to a hotkey). Turn this off in settings if you don't want it.

### 7. Note ↔ task linking (properties)

- **Link this note to a task** writes `asana-task-gid`, `asana-task-url`, `asana-task-name` and `asana-task-completed` to the note's properties.
- **Sync linked task into note properties** pulls name, status, due date and assignee.
- **Complete linked task** / **Reopen linked task**.

## Development

```bash
npm run dev    # watch mode with source maps
npm run build  # type-check + production bundle
npm test       # unit tests (dates, URL parsing, list filters)
npm run lint
```

## License

MIT — see LICENSE.

## Support

Asana Connect is free and built by one person. If it saves you time, you can [buy me a coffee](https://buymeacoffee.com/notenerd). It helps keep the plugin maintained.
