# Starting Kiro on the desktop app

1. Open Kiro → File → Open Folder → `C:\Users\Diannian\Desktop\Kiroween`.
2. In the chat panel, open the model dropdown and pick **Claude Opus 5.5**. Turn **Autopilot** on.
3. Paste the prompt below into a new chat. (Alternative: open `.kiro/specs/desktop-app/tasks.md` and click
   "Start task" above task 1; the steering files give Kiro the same rules.)

## Prompt to paste

```
Build the Hollow Lantern desktop app described in the spec .kiro/specs/desktop-app (requirements.md, design.md, tasks.md). First read every file in .kiro/steering, then the three spec files, then game-ui/README.md and lab/README.md.

Then implement tasks.md in order, starting with task 1. Rules:
- Work only in desktop/ and .kiro/. lab/ and game-ui/ are read-only: other agents are editing them right now. If the desktop app needs a change there, write it in desktop/NOTES-for-game-ui.md and work around it.
- Never open, print or copy lab/.env (it holds a real API key).
- Write every file in English. Talk to me in Chinese.
- Write the pure modules test-first. Run npm test in desktop/ after each task and tick a task in tasks.md only when its "Done when" check passes.
- At each Checkpoint task (6 and 15), stop and tell me what to try.
Start with task 1 now.
```

## If credits run low
Opus 5.5 costs about 2x Auto per request in Kiro. Sonnet 5.5 (about 1.3x) or Auto can finish the remaining tasks:
switch the model in the same dropdown and say "Continue with the next unchecked task in
.kiro/specs/desktop-app/tasks.md".
