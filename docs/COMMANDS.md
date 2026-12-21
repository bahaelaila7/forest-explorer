# The page's commands

What the Explorer does, as a list of named commands with typed inputs, for a program that drives the page for a person (an AI agent in or beside
the browser). The list is in `public/commands.js`; this file says what it is for and what it holds. Its test is `test/ui_commands.py`.

The list is offered to the browser's own agent where the browser has the interface for it (`public/webmcp.js`, test `test/ui_webmcp.py`):
see "Reaching the commands" below.

## Calling

```js
await FECommands.ready()                      // the page has started
FECommands.list()                             // [{ name, tier, description, inputSchema, readOnly }]
await FECommands.call('set_area', { stands_at: [{ lat: 30.002, lng: -82.498 }] })
// -> { ok: true, area: { chosen: true, stands: 1, acres_of_forest: 42.3, ... } }
// -> { ok: false, error: 'No stand of the stand map shown covers the point ...' }
```

`call` never throws. A command that is refused answers `ok: false` with `error` in plain words, the page's own where the page has them.
`inputSchema` is JSON Schema, so the list goes as it is into any tool interface that takes a name, a description and a schema.

## Rules

- **A command does what the page's control does.** It sets the control and lets the page's handler act, or calls the function behind the button.
  The person sees on the page what the agent did.
- **Short answers.** A result is a few numbers (start, end, change, peak); the series over the years, the species and the notes of a run come when
  asked for (`include`). Long lists (counties, species) come only when asked for.
- **No polling.** A command that reads the area or runs a scenario answers when that is done. `run_scenario` with `wait: false` and `run_status`
  are there for an agent that chooses not to wait.
- **Only what changed.** A command that sets something answers with what is now so, not with the whole state.
- **One after the other.** Commands that change something run in the order they were called. While a run is under way they are refused; the
  commands that only read, and those of the map, still answer.

## Granular commands: one step of the page each

| Command | What it does |
|---|---|
| `get_state` | Where things stand: map, vegetation source, engine, area, plan, scenarios, what the map shows |
| `list_options` | What is on offer: sources, engines, backgrounds, layers, measures, templates; on request counties, species, the form of a plan and of a climate |
| `describe_ground` | The county, the ground and the mapped stand at a point (default: the map centre); where there is none, the nearest stand |
| `find_stands` | Mapped stands round a point, in the map's view or in a county, by size, age and the riparian mark; a short list with miles and direction |
| `go_to` | Move the map to a county of the stand map, a point, a stand, the area chosen or a box; shift it some miles; zoom a step. Says the stand at the centre, else the nearest |
| `set_area` | Choose the area: a shape as a drawn area, the stands inside a shape, stands by number, the stands under points, or the stands `find_stands` finds (`find`) |
| `clear_area` | Clear the area |
| `summarize_area` | The vegetation of the area now: acres, stand age, basal area, leading species |
| `set_source` | The vegetation source, and what mapped stands take their vegetation from |
| `set_engine` | The engine, and its climate scenario where it takes one |
| `get_plan` | The plan whole, with a line for each action |
| `set_plan` | Replace the plan |
| `add_action` | Add one action: a preset, or a whole action |
| `remove_action` | Remove an action by its number |
| `set_action_field` | Change one field of one action, or the plan's periods |
| `check_plan` | Can the plan run, and if not, what stops it |
| `run_scenario` | Run the plan; answers with the short result when the run is done |
| `run_status` | Is a run under way, how far is it, how did the last one end |
| `get_results` | The result of a scenario, short or with series, species and notes |
| `select_scenario` | Make a scenario the active one |
| `delete_scenario` | Delete a scenario |
| `compare_scenarios` | The scenarios side by side at their last year |
| `set_map_display` | Background, layers, colouring, the period of a result |
| `reset_view` | North up, seen from straight above |

## Composites: a whole piece of work in one call

Each is built from the granular commands above, so every step has one implementation.

| Command | What it does |
|---|---|
| `plan_from_template` | The whole plan from a pattern: grow only, thin, partial cut, clearcut and replant, cut as usual |
| `set_up` | Source, engine and area in one call |
| `what_if` | Set what is given of source, engine, area and plan, run it, answer with the short result |
| `compare_plans` | Run several plans on the area, one after the other, and answer with them side by side |
| `look_at` | Move the map and set what it shows |
| `snapshot` | State, plan, the area's vegetation and the active result in one answer |
| `do` | Several commands in order in one call; stops at the first one refused |

## Finding one's way

A county's centre is often not forest, and an agent cannot see the map. So: `go_to` a county, `find_stands` there (round the map centre, in
the view, or the whole county, with the filters wanted), then `set_area` with the stand numbers it lists. Or in one call: `set_area` with
`find`, e.g. `{ find: { county: "Alachua", min_age: 40, limit: 20 } }`. Where the map centre or a point is not on a stand, `go_to` and
`describe_ground` name the nearest one, how far and which way; `go_to` with `stand` goes there. Only counties are found by name. For a town or
an address the agent works out the coordinates itself and gives them (`lat`, `lng`): the page calls no place-name service.

## The plan

`{ name, periods, years_per_period, actions }`. An action is the page's own: `kind` is `harvest` (a cut), `plant` or `bau_harvest` (Cut as usual);
`cycle` is the period at which it happens (0 = now, 1 = after the first period). Parts left out take the starting values of "+ Add action".
`list_options` with `what: ["plan"]` gives an action of each kind and the choices of every field. A plan file saved by the page reads too.

## Not in the list, on purpose

- The person's files: upload and download of areas, plans, bundles, the report, parameter sets.
- The inventory-plot panel: plot locations are protected.
- The harvest budget across stands (FVSjl).

## Reaching the commands

**Built: the browser's agent (WebMCP).** Where the browser has the interface (`document.modelContext`), `public/webmcp.js` registers every
command as a tool once the page has started: the same name, description and input schema; the commands that only read carry
`annotations.readOnlyHint`. A call answers what `FECommands.call` answers, `{ ok: true, … }` or `{ ok: false, error }`; a refused command is
an answer the agent reads, not a thrown error. A call cancelled before it starts does nothing. Where the browser has no such interface,
nothing happens. `FEAgent` says what is going on: `{ supported, registered, stopped, calls }`.

**The notice.** The first call from an agent in a browser session shows a bar across the top of the page: "An AI agent is using this page.
What the area, the plan and the results say goes to whoever runs that agent." with **OK** and **Stop the agent**. The call is not held until
the person answers: the notice informs, it does not ask. After OK a small mark stays ("Agent in use · Stop"). Stop refuses every further call
from the agent with "The person using this page has stopped agents." until **Allow again**. Kept for the browser session (`sessionStorage`).
Calls typed in the console (`FECommands.call`) do not show the notice and are not stopped.

**To try it.** In Chrome, turn on `chrome://flags/#enable-webmcp-testing` and relaunch (Chrome's documentation gives no first version for the
flag; the origin trial starts with Chrome 149). The page must be on a secure address (https, or http://localhost). Chrome's documentation
names two extensions that call a page's tools: the Model Context Tool Inspector (needs a Gemini API key) and its Example Agentic Chrome
Extension (a local Node server; Gemini, OpenAI or Anthropic models). It does not name which browser agents use the interface; it says these
extensions are separate from Gemini in Chrome. Here the test also runs Chromium 156 with the same switch (`--enable-features=WebMCPTesting`).

**For everyone, later: the origin-trial token.** Without the flag, a page offers its tools only with a token of Chrome's WebMCP origin trial,
issued for the published address. It goes in the head of `public/index.html`: `<meta http-equiv="origin-trial" content="…">`. There is none
yet.

**Not built.** A small helper on the person's machine that a desktop app or command-line agent starts and that talks to the open tab. An
agent that runs script in the page (a browser agent) can call `FECommands` directly already. A chat panel inside the page would need the
person's API key, not a subscription.
