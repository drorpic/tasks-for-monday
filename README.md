# Tasks for monday.com

Your monday.com tasks in [Orca](https://orca.dev)'s right sidebar, from the boards you pick.

![The sidebar with an open task, and a calendar with the day's tasks](images/cover.png)

Unofficial: not made or endorsed by monday.com.

## What it does

- **Any board with a status column.** Pick up to 8. The plugin guesses which columns hold the status, due date and owner, and you correct it.
- **By date or by group.** Overdue, Today, This week and so on, or your monday groups with a bar showing how much is left.
- **Calendar.** Click a day to see only its tasks, then go back to the calendar. Dots mark days with tasks, and Today brings you back to today.
- **My tasks or all tasks.** Mine means assigned to you or your monday team.
- **Work from the sidebar.** Change a status, mark a task done (with Undo), add a task, or open it in monday.
- **Send to agent.** Starts Claude, Codex or another agent in the workspace you pick, as a chat or in a terminal, with the task as its message. You see and edit the message first.

## Set it up

1. In monday, click your picture, then **Developers**, then **API token**, and copy the token.
2. In Orca, open **Tasks for monday.com** in the right sidebar and paste it.
3. Tick your boards, check the columns, and choose **Show my tasks**.

Change this later under the filter icon, **Boards and columns**.

## Your data

- The token is kept in Orca's encrypted secrets and sent only to `api.monday.com`. A personal token can do everything you can in monday.
- The plugin lists your board names so you can pick, then reads and changes only the boards you picked.
- It collects nothing: no analytics, and no server of its own.
- **Disconnect monday** deletes the token and your choices from this computer.

## Why it needs each permission

| Permission | Used for |
| --- | --- |
| Full access (runs its own code) | Calling monday, which Orca panels cannot do themselves, and running Orca's own `orca agent launch` command to open a chat. It runs no other command |
| Secrets, storage | Your token, and your boards and columns |
| Read workspaces | The names of your workspaces, to pick where an agent starts |
| Start agents | **Send to agent**, only after you confirm the message |

## Good to know

- An agent starts with your own Orca settings for it. If those let it act without asking, it will. The message asks it for a plan first, but that is a request, not a lock.
- Not every agent can open as a chat. Orca may then use a terminal, and the plugin tells you.
- Teammates can write task names, so read the message before you start an agent.
- Up to 2,000 items are read per board. Subitems are not shown.
- Tested on macOS.

## Develop

```sh
npm install
orca plugin types .   # once, for the typings
npm run check         # types, worker tests, panel tests in headless Chrome, manifest
npm run images        # redraws the listing images from the panel tests' screenshots
orca plugin dev load .
```

Tests use made-up tasks and no network. The worker's shape follows [Todoist for Orca](https://github.com/gasparhabif/todoist-for-orca) (MIT).

## Say hello

Made by [drorpic](https://x.com/drorpic). Questions or ideas? Find me on X.
