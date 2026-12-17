<img align="left" width="64" height="64" src="icon.png?raw=true" alt="Logseq task completion tracker plugin logo" />

# [Logseq](https://logseq.com) task completion tracker plugin

- Logseq plugin for tracking when task was done.
- Useful for gathering weekly\monthly\whatever report.
- Look for "Task Completion" in the Marketplace.

Works with both **DB graphs** (the new Logseq database version) and classic file (Markdown/Org) graphs.

## Features

- Adds property "completed" to tasks upon checking
- Adds slash command `Completed tasks for the past week` which queries blocks with `completed` property equal one of 7 past days.
- Has settings for optionally including completion time as well as a handful of settings to configure the functionality of the plugin (thanks to @gf3!) See https://github.com/DimitryDushkin/logseq-plugin-task-check-date/pull/17.

![demo](demo2.png)

### DB graphs

- When a task's status changes to one of the "complete" statuses (default `Done` and `Canceled`), the plugin sets a `completed` property of type **Date** that links to today's journal page.
- If the task is moved back to any other status (Todo, Doing, Backlog, In Review…), the `completed` (and `time`) properties are removed.
- The properties are created by the plugin (internally namespaced as `plugin.property.<plugin-id>/completed`). To write into an existing property instead (for example one migrated from a file graph), set the property setting to its qualified name, e.g. `user.property/completed`.
- The `Completed tasks for the past week` slash command inserts a native Query block listing tasks completed during the last 7 days.
- The "Task markers" setting is ignored in DB graphs: every task status is tracked. The "Task markers 'complete'" setting is matched case-insensitively against status names (`DONE, CANCELLED` also matches `Done` and `Canceled`).

Settings include:

- **Task markers** - Task markers to use, file graphs only (default: `"DONE, NOW, LATER, DOING, TODO, WAITING, CANCELLED"`)
- **Task markers 'complete'** - Markers/statuses that count as completed (default: `"DONE, CANCELLED"`)
- **Include date?** - Optionally include date (default: `true`)
- **Completed date property** - Property to use for completed date (default: `"completed"`)
- **Include time?** - Optionally include time (default: `false`)
- **Completed time property** - Property to use for completed date (default: `"time"`)
- **Time format** - Time format when including time (default: `HH:mm`)

![image](https://github.com/DimitryDushkin/logseq-plugin-task-check-date/assets/18397/2b4ba7c3-749a-482d-bc8c-14c4f93f4796)

## Note

Query looks a bit ugly since I didn't find any other option to query block's property dates. Looks like it's not possible for now. Opened a ticket — https://github.com/logseq/logseq/issues/7083

## How to release

1. `npm run build`
2. `git commit -am "up build" && git push`
3. Make release in Github.
