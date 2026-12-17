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

- When a task's status changes to one of the "complete" statuses (default `Done` and `Canceled`), the plugin sets a `completed` property. By default it's a **Date** property linking to that day's journal page. Set **Completed property type** to `datetime` to store the exact date and time in one value instead, which sorts and filters precisely in tables.
- If the task is moved back to any other status (Todo, Doing, Backlog, In Review…), the `completed` (and `time`) properties are removed.
- **#Task column:** the property is added to the built-in `#Task` tag, so it appears as a column in the #Task table, where you can sort and filter by it. It's hidden on tasks that don't have a value. Turn this off with **Show as a column on #Task**.
- **Repeating tasks:** Logseq resets a repeating task to Todo as soon as it's marked Done, so it never stays Done. The plugin reads the Done from the task's status history and keeps it as the task's *last completed* date. It isn't removed when the task goes back to Todo.
- The `Completed tasks for the past week` slash command inserts a Query block with an advanced query that always shows the **last 7 days** (it moves with the calendar instead of being fixed to the week you inserted it).
- The properties are created by the plugin (internally namespaced as `plugin.property.<plugin-id>/completed`). To write into an existing property instead (for example one migrated from a file graph), set the property setting to its qualified name, e.g. `user.property/completed`.
- A property's type can't change once tasks use it. If you switch the property type after tasks already have values, the plugin keeps the old type and shows a warning; use a new property name to switch.
- The "Task markers" setting is ignored in DB graphs: every task status is tracked. The "Task markers 'complete'" setting is matched case-insensitively against status names (`DONE, CANCELLED` also matches `Done` and `Canceled`).

Settings include:

- **Task markers** - Task markers to use, file graphs only (default: `"DONE, NOW, LATER, DOING, TODO, WAITING, CANCELLED"`)
- **Task markers 'complete'** - Markers/statuses that count as completed (default: `"DONE, CANCELLED"`)
- **Include date?** - Optionally include date (default: `true`)
- **Completed date property** - Property to use for completed date (default: `"completed"`)
- **Completed property type (DB graphs)** - `date` or `datetime` (default: `date`)
- **Show as a column on #Task (DB graphs)** - Add the properties to the #Task tag (default: `true`)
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
