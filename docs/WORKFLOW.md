# Working with Claude Code on this project

Give Claude Code autonomy by setting guardrails once, then handing it whole phases with a pass/fail check to meet. Your job moves from writing the code to writing the spec, approving the plan, and reading the evidence. That is also where you learn the architecture.

## How Claude Code works

Claude Code is an agent loop running inside your project folder: it reads files, runs shell commands, edits code, runs a check, reads the result, and repeats until the task looks done. The quality of what you get depends far more on what it can **check** than on how well you word the prompt. Without a check, "looks done" is all it has, and you become the test suite.

You steer it with two different kinds of control, and mixing them up is the most common mistake:

| Kind | Where it lives | Who decides | Use for |
| --- | --- | --- | --- |
| Instructions | Your prompt, `CLAUDE.md`, skills | The model reads them and usually follows them | Preferences, context it can't see in the code, how to run checks |
| Enforcement | Hooks, `deny` rules in `settings.json` | The harness runs them every time, whatever the model decides | Rules with zero exceptions: never read secrets, always pass the build before stopping |

Rule of thumb from the docs: if you keep adding emphasis to a `CLAUDE.md` line and it still gets missed, it belongs in a hook. If a hook only encodes a preference, delete it.

You'll use it in VS Code via the Claude Code extension: a chat panel beside your editor, with diffs opening in the editor and `@filename` to point at files.

## One-time setup for this project

About an hour, done once. Every later phase reuses it.

- [ ] Install the Claude Code extension in VS Code and sign in.
- [ ] Make a folder `read-aloud/`, open it in VS Code, and run `git init`. Git is your real undo button and the record of what Claude changed; commit after every phase.
- [ ] Let Claude scaffold the skeleton (prompt in Starter prompts below), then run `/init` to draft `CLAUDE.md`, and cut it down to what Claude can't work out from the code. The docs suggest well under 200 lines.
- [ ] Copy the plan tab into the repo as `docs/PLAN.md`, so Claude can read the architecture and decisions.
- [ ] Add one command that means "everything works": `npm run check` (build + lint + tests). This single line does more for autonomy than anything else.
- [ ] Add `.claude/settings.json` with the guardrails below and commit it.

**`CLAUDE.md` for this project** (short on purpose):

```markdown
# Commands
- Build: npm run build  (writes dist/, load dist/ as the unpacked extension)
- Everything works: npm run check
- One test file: npx vitest run path/to/file.test.ts
- Extraction eval: python eval/score.py

# Architecture
- See docs/PLAN.md. Pieces talk only via chrome.runtime messages; message types live in src/shared/messages.ts.
- TTS lives only in src/offscreen/. No state in the service worker: it gets killed when idle.

# Rules
- Never edit eval/gold/. That is hand-labelled ground truth.
- I'm new to extensions: when you add a file or a message type, say in one line what it connects to.
```

**`.claude/settings.json`** (enforced, not requested):

```json
{
  "permissions": {
    "ask": ["Bash(git push *)"],
    "deny": ["Edit(./eval/gold/**)", "Read(./.env)"]
  },
  "hooks": {
    "Stop": [
      { "hooks": [ { "type": "command", "command": "npm run check 1>&2 || exit 2" } ] }
    ]
  }
}
```

The `deny` on `eval/gold/` matters to you as an ML person: an agent told to "make the eval pass" can otherwise quietly edit the labels. A `deny` rule holds in every permission mode. The `Stop` hook runs `npm run check` each time Claude tries to finish, and exit code 2 sends it back to work with the errors. Add the hook in Phase 2, once `check` exists and is fast; a slow check on every stop gets annoying.

## Making an extension checkable

Extensions are awkward for an agent because the interesting behaviour happens inside Chrome, and nobody can hear the audio. The fix is to design the code so most of it can be checked outside the browser, in three layers. Ask Claude to build each layer in the same phase as the feature it tests.

| Layer | What it checks | Tool | Speed |
| --- | --- | --- | --- |
| Unit tests | Pure logic: sentence splitting, text normalisation, message shapes, the playback queue | Vitest (`npm run check`) | Seconds |
| Extraction eval | Readability output vs your hand-labelled pages, precision and recall | `eval/score.py` on saved HTML | Seconds |
| End-to-end | The built extension loads, extracts a local test article, sends the right messages, and reports "sentence i started" with non-empty audio | Playwright launching Chromium with `dist/` loaded as an extension | About a minute |

The design choice that makes this work: keep **logic in plain functions** (input text, output sentences) and keep the Chrome-specific code thin. That's good architecture anyway, and it lets Claude verify most changes without a browser.

Two things stay with you: **listening** (voice quality, pacing, odd pronunciations) and **labelling** the eval set. Those are judgement calls, so treat them as your review step. Claude can also open the extension in your real Chrome (type `@browser` in the prompt box) to look at highlighting and the side panel.

## Permission modes: how much autonomy to give

Use **Plan** to agree the design, then **Auto** to build it, with your `deny` rules and git as the safety net. Switch modes from the mode name in the prompt box, or `Shift+Tab` in the terminal.

| Mode | What Claude does without asking | When to use it here |
| --- | --- | --- |
| Plan | Reads and proposes only; waits for your approval | Start of every phase. `/plan <task>` writes the plan as a Markdown file you can comment on inline |
| Manual | Nothing that edits files or runs most commands | Phase 0, if you want to watch each step once |
| Accept edits | Edits files; still asks before commands | When you want to approve every install or script run |
| Auto (default) | Most things; a second model blocks risky actions such as `curl \| bash`, force pushes, or sending data to unknown endpoints | Building each phase once the plan is agreed |
| Bypass permissions | Everything your `deny`/`ask` rules don't cover | Never on your own machine; only in a throwaway container |

Things to know about Auto:

- `deny` rules beat every mode, Auto and Bypass included. Put anything that must never happen there, not in a sentence to Claude.
- Saying "don't push until I've reviewed" in chat does count as a signal, but it can get lost when a long conversation is compacted.
- If Auto keeps blocking something routine, approve it under **Recently blocked** in `/permissions`.

**Raise autonomy in steps.** Phase 0: Manual, so you see every file appear. Phases 1–2: Plan, then Auto. Phase 3 onwards: Auto, with the `Stop` hook enforcing `npm run check` and a fresh-eyes review before you commit.

## The loop for every phase

```text
1 Spec (you answer an interview -> SPEC.md)
2 Plan (/plan in Plan mode; you comment and approve)
3 Build (Auto mode; Claude edits and runs)
4 Check (npm run check)  -- fail: errors go back to step 3
5 Review (subagent checks diff vs SPEC.md; you read and listen) -- gaps: back to step 3
6 Commit (git commit; log decisions) -> /clear -> next phase at step 1
```

Steps 3 and 4 repeat without you: a failing check sends the errors straight back to Claude. You come in at the decisions (spec, plan) and at the judgement calls (review, listening). Start each phase in a fresh session so the build begins from the spec, not from old conversation.

## Staying in control of the design

Autonomy and understanding pull against each other: the more Claude does unsupervised, the less you see. These habits keep you the architect while Claude does the typing.

- **Make the plan explain the wiring.** Add to every `/plan`: "for each new file, say what runs it, which messages it sends and receives, and why it's a separate piece." Then comment on the plan inline before approving.
- **Keep a decision log.** Ask Claude to append to `docs/DECISIONS.md` whenever it picks between options: the choice, the alternative, and why. It's your record of why the architecture looks the way it does.
- **Ask "what if" questions.** "What would break if the content script played the audio itself?" teaches you more than reading code. Use `/btw` for side questions that shouldn't clutter the task.
- **Read the evidence, not the summary.** Ask for the command it ran and the output. Run **Claude Code: Review Session Changes** from the Command Palette to see every file it edited.
- **Get a second opinion.** "Use a subagent to review this diff against SPEC.md; report gaps, don't fix them." A fresh reviewer hasn't seen the reasoning, so it catches what the builder rationalised.
- **Undo freely.** Hover over a message and choose **Rewind code to here**, or `git reset`. After two failed corrections, `/clear` and write one better prompt rather than a third correction.
- **Do one small thing by hand each phase,** such as adding a message type. Ten minutes of typing it yourself fixes the pattern in your head.

## Starter prompts for Phases 0 to 2

**Phase 0** (Manual mode, so you watch every step):

```text
Read docs/PLAN.md. Build Phase 0: a hand-written Manifest V3 extension, no build tools, just manifest.json, background.js and content.js. Clicking the toolbar button makes the service worker message the content script, which turns the page border red. As you create each file, explain in 2-3 lines what runs it and what it talks to. Then give me the exact steps to load it at chrome://extensions and where to find each piece's console logs.
```

**Phase 1** (Plan, then Auto):

```text
/plan Phase 1 from docs/PLAN.md: a standalone page in spike/ that runs kokoro-js, bundled with esbuild. Add a script that synthesises the same 5 paragraphs with webgpu+fp32, wasm+q8 and wasm+q4 and prints a table of first-load time, generation time and real-time factor. Done means the page runs with `npx serve spike` and the table prints in the browser console.
```

**Phase 2**, in two sessions. First, the spec:

```text
Interview me until you could write the spec for Phase 2 (minimum viable reader) in docs/PLAN.md, then write it to SPEC.md.
```

Then `/clear` and build from it:

```text
/plan Build SPEC.md. Move to src/ with esbuild writing dist/. Add npm run check (build + vitest + a Playwright test that loads dist/ as an extension and reads test/fixtures/article.html). Bundle the onnxruntime .wasm files locally (see Known gotchas in docs/PLAN.md). Done means npm run check passes; show me the output. Log any design choice in docs/DECISIONS.md.
```

After it finishes: "use a subagent to review the diff against SPEC.md and report gaps", read the report, listen to it read an article, then commit.

## Sources

- [Claude Code best practices](https://code.claude.com/docs/en/best-practices.md)
- [Claude Code VS Code extension guide](https://code.claude.com/docs/en/vs-code-guide.md)
- [Permission modes](https://code.claude.com/docs/en/permission-modes.md)
- [CLAUDE.md and memory](https://code.claude.com/docs/en/memory.md)
- [Hooks guide](https://code.claude.com/docs/en/hooks-guide.md)
- [Subagents](https://code.claude.com/docs/en/sub-agents.md)
- [Claude Code docs map](https://code.claude.com/docs/en/claude_code_docs_map.md)
