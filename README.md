# Ant Colony — Underground Kingdom

A 3D colony-management and simulation game built with **three.js + Vite** (plain JavaScript, no framework).
You play a queen who founds a nest in a living forest, and grow it into a colony of individually simulated workers.

## Run

```bash
npm install
npm start            # dev server on http://localhost:5173 (same as npm run dev)
npx vite             # equivalent, runs the Vite dev server directly
npm test             # headless simulation + view smoke tests
npm run build        # production bundle in dist/
npm run preview      # build, then serve dist/ on http://localhost:4173
```

## Controls

| Input | Action |
| --- | --- |
| **W A S D** | Move the queen (camera-relative). In observer mode, pans the camera. |
| Right-drag / arrow keys | Orbit the camera |
| Middle-drag | Pan (switches to observer camera) |
| Mouse wheel | Zoom |
| Left click | Select ants, eggs, chambers, food, spiders, puddles, bushes, the queen |
| Shift + left click | Queen walks to that point |
| Click the nest entrance | Queen walks in and goes underground |
| **Space** | Pause / resume |
| **1 / 2 / 4** | Simulation speed |
| **G** | Underground cutaway view |
| **O** / **C** | Observer camera / back to queen camera |
| **F** | Follow the selected ant or spider |
| **E** | Lay an egg now |
| **B** | Construction menu (click the forest floor to place) |
| **Tab** | Workers & squads roster |
| **Esc** | Cancel placement / close panels |

## Architecture

```
src/
  sim/        Pure simulation (no three.js). Deterministic, testable headlessly.
    rng.js      serializable seeded RNG
    world.js    terrain, obstacles, food & water sources, fog of war, weather, ecosystem timers
    ai.js       per-ant state machine: foraging (with team hauling), water, digging,
                nursing, queen attendants, guards vs spiders, resting, healing, scouting
    colony.js   colony state, roles & job targets, squads, chambers, eggs, queen, predators,
                storage counters (derived from real stock), events, save/load
  render/     three.js view (reads the simulation; never mutates it)
    antModel.js cartoon ant rigs (three.js): toon shading with ink outline, glossy eyes, segmented
                head/thorax/gaster; jointed legs (hip yaw + knee bend) on a tripod gait; spring-driven
                antennae; mandibles; body bob, roll on turns, acceleration pitch; grooming, digging,
                carrying, feeding, attacking, resting, limping, dying. Shared geometry per species.
    environment.js forest: terrain + fog tint, grass (instanced), trees & roots, rocks, mushrooms,
                flowers, leaves, sticks, berry bushes, nest entrance and spoil piles
    view.js     syncs ants, items, eggs, spiders, chambers/tunnels, storage piles, puddles, selection
    camera.js   queen, observer and follow cameras
  ui/hud.js   event log, minimap (fog of war, click to navigate), colony panel with job priorities,
              toolbar & time controls, contextual inspector, roster & squads, construction, statistics
  audio.js    notification cues and a wind bed (WebAudio)
  main.js     boot, fixed-step simulation loop, input, autosave to localStorage
test/
  sim.test.mjs       10 simulated minutes: eggs hatch, food is delivered, chambers are dug, save/load
  view.smoke.mjs     builds the scene, syncs many frames, animates every state
```

### Key design decisions

- **Simulation is separate from rendering.** Ants are plain objects with a state machine. The
  renderer only interpolates positions and animates rigs, so logic and visuals can't drift apart.
- **Resources are physical and conserved.** Food is an item on the ground; a worker picks it up and
  carries it home; storage counters increase only on delivery. Team-carried items (fruit) need two
  workers. Items are removed only when delivered, so HUD totals match what exists.
- **Construction costs and takes time.** A chamber costs sugar when placed, then builders dig it out,
  hauling dirt to the entrance pile one load at a time. More diggers → faster excavation.
- **Fog of war gates discovery.** Foragers only find food the scouts (or workers) have revealed.
- **Automatic job balancing** scales role targets with population until the player sets a priority.
  An **emergency** rule moves reserve workers to foraging when sugar runs low.

## Status — what is and isn't built

Implemented:
- 3D stylized forest, procedural articulated ants and spider, queen rig, fog of war, weather, puddles
  that evaporate and refill, berry bushes that deplete and regrow, falling fruit, dead insects.
- Queen movement and cameras; underground cutaway; walking the queen into the nest.
- Egg laying (needs a nursery, sugar, protein, energy); eggs hatch into immediately usable workers;
  nurses speed hatching.
- Roles: foragers, water collectors, diggers/builders, nurses, queen attendants, guards, scouts,
  unassigned reserve. Job targets, auto-balance, emergency foraging, squads, manual reassignment.
- Chambers: nursery, food storage (+capacity), resting chamber (faster recovery), infirmary (faster
  healing), waste chamber (faster corpse removal). Dug in real time with visible dirt hauling.
- Predators (spiders) that hunt surface workers; guards engage them with animated lunges; workers
  flee when attacked; injuries, healing, and deaths (starvation, injuries, old age) are logged.
- Inspector for ants, queen, chambers, food, spiders, puddles, bushes; roster with rename; statistics
  with population chart; event log with warnings; minimap with click-to-look.
- Time controls (pause, 1×, 2×, 4×), autosave every minute, manual save, single save slot.

Not yet built (planned for later stages):
- Rival ant colonies, beetles, and other predator types; nest damage, collapse and repair.
- Dedicated medical/waste workers; infirmary-specific care by nurses.
- Live ambient insects and butterflies; weather effects on the ants themselves.
- Full ant audio (footsteps, digging, combat, construction). Only notification cues and wind exist.
- Foot IK (legs use a tripod gait with jointed knees, not ground-locked IK).
- Level-of-detail and instancing for thousands of ants; the current design is tested to ~130 ants.
- Multiple save slots, and tuning of the economy through long play sessions.

Known limitations:
- Ant steering is straight-line with circle collision, so ants can get stuck in tight rock clusters.
- The economy is tuned only by headless simulation (about two hours of game time keeps 45–50 ants alive,
  with sugar as the bottleneck). Real play-testing is needed.
- Visual quality has been checked through the build, scene-graph smoke tests, and HUD tests against the
  real markup, but not in a GPU browser session. Expect some tuning of lighting, scale and colours.
