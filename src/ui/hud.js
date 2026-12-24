// Kingdoms-and-Castles-style HUD: event log, minimap, colony management, toolbar,
// contextual inspector, worker roster with squads, construction menu, statistics.
import { ROLES, ROLE_KEYS, CHAMBERS, dirName } from '../sim/colony.js';
import { NEST, HALF } from '../sim/world.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = v => Math.max(0, Math.min(100, Math.round(v)));
const bar = (v, cls = '') => `<div class="bar ${cls}"><div style="width:${pct(v)}%"></div></div>`;
const clock = s => { const m = Math.floor(s / 60), r = Math.floor(s % 60); return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`; };

const STATE_LABEL = {
  idle: 'Idle', wait: 'Waiting', rest: 'Resting', eat: 'Eating', heal: 'Healing in the nest',
  goto_item: 'Going to fetch food', await_team: 'Waiting for a teammate', haul: 'Carrying food home',
  goto_bush: 'Going to berry bush', pick: 'Picking berries', goto_water: 'Going to water',
  drink: 'Drinking', goto_site: 'Going to a construction site', dig: 'Excavating soil',
  haul_dirt: 'Carrying dirt out', tend: 'Tending eggs', fetch: 'Fetching sugar for the queen',
  feed: 'Feeding the queen', patrol: 'Patrolling the entrance', attack: 'Fighting a spider',
  scout: 'Scouting unexplored forest', flee: 'Fleeing a predator', dead: 'Dead',
};

export class HUD {
  constructor(game) {
    this.game = game;
    this.lastEventCount = -1;
    this.filter = 'all';
    this.rosterSort = 'id';
    this.checked = new Set();
    this.bindGlobal();
  }

  bindGlobal() {
    document.addEventListener('click', e => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      e.preventDefault();
      this.act(t.dataset.act, t.dataset, t);
    });
    document.addEventListener('change', e => {
      const t = e.target.closest('[data-change]');
      if (!t) return;
      this.change(t.dataset.change, t.dataset, t);
    });
    document.addEventListener('keydown', e => {
      if (e.target.matches('input, select, textarea')) return;
      const k = e.key.toLowerCase();
      if (k === 'escape') { this.game.cancelBuild(); this.closeModal(); }
    });
  }

  act(name, d, el) {
    const g = this.game, c = g.colony;
    switch (name) {
      case 'speed': g.setSpeed(Number(d.v)); break;
      case 'target-inc': c.setTarget(d.role, c.targets[d.role] + Number(d.v)); break;
      case 'auto-jobs': c.autoJobs = !c.autoJobs; if (c.autoJobs) c.rebalance(); break;
      case 'auto-lay': c.autoLay = !c.autoLay; c.log(c.autoLay ? 'Auto egg-laying enabled.' : 'Auto egg-laying paused.', 'info'); break;
      case 'lay': c.layEgg(true); break;
      case 'toggle-layer': c.toggleQueenLayer(); break;
      case 'underground': g.toggleUnderground(); break;
      case 'observer': g.toggleObserver(); break;
      case 'follow-selected': g.followSelected(); break;
      case 'modal': this.openModal(d.which); break;
      case 'close-modal': this.closeModal(); break;
      case 'build-type': g.startBuild(d.type); this.closeModal(); break;
      case 'explore': c.setTarget('scout', c.targets.scout + 2); c.log('Two more scouts were ordered to explore.', 'info'); break;
      case 'select': g.select({ kind: d.kind, id: Number(d.id) }); break;
      case 'focus-ant': g.select({ kind: 'ant', id: Number(d.id) }); g.followSelected(); break;
      case 'check': { const id = Number(d.id); if (el.checked) this.checked.add(id); else this.checked.delete(id); break; }
      case 'create-squad': {
        const name = (document.getElementById('squad-name')?.value || '').trim();
        if (!this.checked.size) { c.log('Select workers in the roster first.', 'warn'); break; }
        c.createSquad(name, [...this.checked]); this.checked.clear(); break;
      }
      case 'disband': c.disbandSquad(d.name); break;
      case 'close-ctx': g.select(null); break;
      case 'save': g.save(true); break;
      case 'new-game': if (confirm('Start a new colony? The current save will be replaced.')) g.newGame(); break;
      case 'mute': g.audio.setMuted(!g.audio.muted); this.renderToolbar(); break;
      case 'filter': this.filter = this.filter === 'all' ? 'warn' : 'all'; this.lastEventCount = -1; break;
      case 'cancel-build': g.cancelBuild(); break;
      case 'sort': this.rosterSort = d.key; this.renderRoster(true); break;
      case 'do-rename': { const inp = document.querySelector(`[data-rename="${d.id}"]`); if (inp) c.renameAnt(Number(d.id), inp.value); break; }
    }
    this.renderAll(true);
  }

  change(name, d, el) {
    const c = this.game.colony;
    if (name === 'role') {
      if (d.squad) c.assignSquad(d.squad, el.value);
      else c.setRole(Number(d.id), el.value);
    } else if (name === 'rename') {
      c.renameAnt(Number(d.id), el.value);
    } else if (name === 'target-set') {
      c.setTarget(d.role, Number(el.value) || 0);
    } else if (name === 'squad-role') {
      c.assignSquad(d.name, el.value);
    }
    this.renderAll(true);
  }

  openModal(which) {
    this.modal = which;
    $('#modal').classList.remove('hidden');
    this.renderModal(true);
  }

  closeModal() {
    this.modal = null;
    $('#modal').classList.add('hidden');
  }

  // ---- Frame-level rendering (throttled) ----------------------------------
  renderAll(force = false) {
    this.renderToolbar();
    this.renderColony();
    this.renderEvents(force);
    this.renderContext();
    if (this.modal) this.renderModal(force);
  }

  renderEvents(force) {
    const c = this.game.colony;
    const list = $('#ev-list');
    const n = c.events.length;
    if (!force && n === this.lastEventCount && this.filter === this.lastFilter) return;
    this.lastEventCount = n;
    this.lastFilter = this.filter;
    const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 30;
    const rows = c.events.filter(e => this.filter === 'all' || e.level === 'warn' || e.level === 'danger').slice(-120);
    list.innerHTML = rows.map(e => `<div class="ev ${e.level} ${e.ref != null ? 'linked' : ''}" ${e.ref != null ? `data-act="focus-ant" data-id="${e.ref}"` : ''}><span class="t">${clock(e.t)}</span>${esc(e.text)}</div>`).join('') || '<div class="muted">No events yet.</div>';
    $('#ev-filter').textContent = this.filter === 'all' ? 'All' : 'Warnings';
    if (atBottom) list.scrollTop = list.scrollHeight;
  }

  renderToolbar() {
    const g = this.game, c = g.colony;
    const sp = g.speed;
    const b = (v, label) => `<button class="speed ${sp === v ? 'on' : ''}" data-act="speed" data-v="${v}" title="${label}">${label}</button>`;
    $('#time-controls').innerHTML = `${b(0, '❚❚')}${b(1, '1×')}${b(2, '2×')}${b(4, '4×')}`;
    $('#btn-underground').classList.toggle('on', g.underground);
    $('#btn-observer').classList.toggle('on', g.cam.observer);
    $('#btn-autolay').classList.toggle('on', c.autoLay);
    $('#btn-autolay').textContent = c.autoLay ? 'Auto-lay: on' : 'Auto-lay: off';
    $('#btn-mute').textContent = g.audio.muted ? '🔇' : '🔊';
    $('#btn-follow').disabled = !g.selection;
    $('#btn-lay').disabled = c.canLayEgg() !== null;
    $('#btn-lay').title = c.canLayEgg() || 'Lay an egg now (1 sugar, 1 protein, 12 energy)';
    $('#btn-layer').textContent = c.queen.layer === 'nest' ? 'Go outside' : 'Go underground';
    const hint = g.buildType ? `Placing <b>${CHAMBERS[g.buildType].label}</b> (${CHAMBERS[g.buildType].cost} sugar) — click the forest floor near the nest. <span class="k">Esc</span> cancels.` : '';
    $('#hint').innerHTML = hint;
    $('#hint').classList.toggle('hidden', !g.buildType);
    $('#pause-badge').classList.toggle('hidden', g.speed !== 0);
  }

  renderColony() {
    const g = this.game, c = g.colony;
    const s = c.summary();
    // Don't rebuild the panel while the player is typing a job target.
    const focused = document.activeElement && document.activeElement.tagName === 'INPUT' && $('#colony-body').contains(document.activeElement);
    if (focused) { $('#colony-foot').textContent = `Forest explored ${Math.round(s.explored * 100)}% · ${s.weather} · ${clock(s.time)} colony time`; return; }
    const q = c.queen;
    const caps = s.storage.caps;
    const rows = ROLE_KEYS.map(r => {
      const actual = s.roles[r] || 0;
      const target = c.targets[r];
      const short = actual < target;
      return `<div class="job ${short ? 'short' : ''}">
        <span class="jl" title="${esc(ROLES[r].desc)}">${ROLES[r].label}</span>
        <button data-act="target-inc" data-role="${r}" data-v="-1">−</button>
        <input type="number" min="0" value="${target}" data-change="target-set" data-role="${r}" />
        <button data-act="target-inc" data-role="${r}" data-v="1">+</button>
        <span class="ja">${actual}</span>
      </div>`;
    }).join('');
    $('#colony-body').innerHTML = `
      <div class="stat-grid">
        <div><span class="lbl">Population</span><b>${s.population}</b></div>
        <div><span class="lbl">Workers</span><b>${s.workers}</b></div>
        <div><span class="lbl">Available</span><b>${s.available}</b></div>
        <div><span class="lbl">Brood (eggs)</span><b>${s.eggs}</b></div>
      </div>
      <div class="queen-row">
        <div class="qlabel">👑 Queen <span class="muted">${q.layer === 'nest' ? 'underground' : 'outside'}</span></div>
        <div class="qbars"><span>Energy</span>${bar(q.energy, 'energy')}<span>Health</span>${bar(q.health, 'health')}</div>
      </div>
      <div class="res-grid">
        ${this.resRow('🍬 Sugar', c.storage.sugar, caps.sugar)}
        ${this.resRow('🪲 Protein', c.storage.protein, caps.protein)}
        ${this.resRow('💧 Water', c.storage.water, caps.water)}
        <div class="res"><span>⛰️ Dirt piles</span><b>${c.spoil}</b></div>
      </div>
      <div class="sec-title">Job priorities <button class="mini ${c.autoJobs ? 'on' : ''}" data-act="auto-jobs">Auto ${c.autoJobs ? 'on' : 'off'}</button></div>
      <div class="jobs-head"><span></span><span></span><span>Set</span><span></span><span>Now</span></div>
      ${rows}
      <div class="row-btns">
        <button data-act="modal" data-which="roster">Workers &amp; squads</button>
        <button data-act="modal" data-which="stats">Statistics</button>
      </div>`;
    $('#colony-foot').textContent = `Forest explored ${Math.round(s.explored * 100)}% · ${s.weather} · ${clock(s.time)} colony time`;
    $('#explored').textContent = `${Math.round(s.explored * 100)}% explored`;
  }

  resRow(label, v, cap) {
    return `<div class="res"><span>${label}</span><b>${Math.floor(v)}</b><span class="muted">/${cap}</span>${bar(cap ? (v / cap) * 100 : 0)}</div>`;
  }

  renderContext() {
    const g = this.game;
    const el = $('#context');
    const sel = g.selection;
    if (!sel) {
      el.innerHTML = `<header>Inspector</header><div class="muted pad">Click an ant, egg, chamber, food item, spider or the queen to inspect it.<br><br>
        <b>W A S D</b> move · <b>Right-drag</b> orbit · <b>Wheel</b> zoom · <b>Middle-drag</b> pan (observer)<br>
        <b>Space</b> pause · <b>1 2 4</b> speed · <b>G</b> underground · <b>O</b> observer · <b>F</b> follow · <b>E</b> lay egg · <b>B</b> build menu · <b>Tab</b> roster</div>`;
      return;
    }
    if (el.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    el.innerHTML = `<header>${this.contextTitle(sel)}<button class="x" data-act="close-ctx">×</button></header><div class="pad">${this.contextBody(sel)}</div>`;
  }

  contextTitle(sel) {
    const c = this.game.colony;
    if (sel.kind === 'ant') { const a = c.getAnt(sel.id); return a ? `${esc(a.name)} <span class="muted">#${a.id}</span>` : 'Worker'; }
    if (sel.kind === 'queen') return 'Queen';
    if (sel.kind === 'predator') return 'Spider (predator)';
    if (sel.kind === 'chamber') { const ch = c.chambers.find(x => x.id === sel.id); return ch ? CHAMBERS[ch.type]?.label ?? 'Entrance / tunnel' : 'Chamber'; }
    if (sel.kind === 'item') return 'Food item';
    if (sel.kind === 'egg') return 'Egg (brood)';
    if (sel.kind === 'puddle') return 'Water source';
    if (sel.kind === 'bush') return 'Berry bush';
    if (sel.kind === 'entrance') return 'Nest entrance';
    return 'Inspector';
  }

  contextBody(sel) {
    const c = this.game.colony, g = this.game;
    switch (sel.kind) {
      case 'ant': {
        const a = c.getAnt(sel.id);
        if (!a) return '<div class="muted">This worker is gone.</div>';
        const lvl = v => Math.floor(v) + 1;
        const where = a.layer === 'nest' ? `Nest (x ${a.x.toFixed(1)}, z ${a.z.toFixed(1)})` : `Forest (x ${a.x.toFixed(1)}, z ${a.z.toFixed(1)})`;
        const hist = (a.history || []).slice(-6).reverse().map(h => `<li>${esc(h)}</li>`).join('') || '<li class="muted">Nothing yet</li>';
        const status = a.dead ? `Dead (${esc(a.deathCause)})` : a.injured ? 'Injured' : a.alarm > 0 ? 'Alarmed' : 'Healthy';
        return `
          <div class="kv"><span>ID</span><b>#${a.id}</b></div>
          <div class="kv"><span>Name</span><span class="rename"><input value="${esc(a.name)}" data-rename="${a.id}" maxlength="16"/><button data-act="do-rename" data-id="${a.id}">Rename</button></span></div>
          <div class="kv"><span>Job</span>
            <select data-change="role" data-id="${a.id}">${Object.keys(ROLES).map(r => `<option value="${r}" ${a.role === r ? 'selected' : ''}>${ROLES[r].label}</option>`).join('')}</select></div>
          <div class="kv"><span>Activity</span><b>${STATE_LABEL[a.state] || a.state}${a.note ? ` <span class="muted">(${esc(a.note)})</span>` : ''}</b></div>
          <div class="kv"><span>Status</span><b>${status}</b></div>
          <div class="kv"><span>Health</span>${bar(a.health, 'health')}</div>
          <div class="kv"><span>Energy</span>${bar(a.energy, 'energy')}</div>
          <div class="kv"><span>Age</span><b>${clock(a.age)} / ${clock(a.lifespan)}</b></div>
          <div class="kv"><span>Experience</span><b>${Math.floor(a.exp)} (level ${lvl(a.exp / 10)})</b></div>
          <div class="sec-title">Skills</div>
          <div class="kv"><span>Foraging</span><b>${lvl(a.skills.forage)}</b></div>
          <div class="kv"><span>Construction</span><b>${lvl(a.skills.build)}</b></div>
          <div class="kv"><span>Combat</span><b>${lvl(a.skills.combat)}</b></div>
          <div class="kv"><span>Exploration</span><b>${lvl(a.skills.explore)}</b></div>
          <div class="kv"><span>Location</span><b>${where}</b></div>
          <div class="kv"><span>Squad</span><b>${a.squad ? esc(a.squad) : '—'}</b></div>
          <div class="sec-title">Recent activity</div><ul class="hist">${hist}</ul>
          <div class="row-btns">
            <button data-act="focus-ant" data-id="${a.id}">Follow with camera</button>
          </div>`;
      }
      case 'queen': {
        const q = c.queen;
        return `<div class="kv"><span>Location</span><b>${q.layer === 'nest' ? 'Underground' : 'Forest'}</b></div>
          <div class="kv"><span>Energy</span>${bar(q.energy, 'energy')}</div>
          <div class="kv"><span>Health</span>${bar(q.health, 'health')}</div>
          <div class="kv"><span>Eggs laid</span><b>${c.stats.eggs}</b></div>
          <div class="kv"><span>Auto egg-laying</span><b>${c.autoLay ? 'On' : 'Off'}</b></div>
          <div class="row-btns">
            <button data-act="lay">Lay egg</button>
            <button data-act="toggle-layer">${q.layer === 'nest' ? 'Go outside' : 'Go underground'}</button>
          </div>
          <div class="muted small">Stay near the entrance to switch. Eggs need a nursery, 1 sugar, 1 protein and energy.</div>`;
      }
      case 'predator': {
        const p = c.predators.find(x => x.id === sel.id);
        if (!p) return '<div class="muted">Gone.</div>';
        return `<div class="kv"><span>Health</span>${bar(p.hp / p.maxHp * 100, 'health')}</div>
          <div class="kv"><span>Behaviour</span><b>${p.state === 'hunt' ? 'Hunting' : 'Roaming'}</b></div>
          <div class="kv"><span>Location</span><b>${dirName(p.x, p.z)} of the nest</b></div>
          <div class="muted small">Guards engage spiders that come within range. Workers flee when attacked.</div>`;
      }
      case 'chamber': {
        const ch = c.chambers.find(x => x.id === sel.id);
        if (!ch) return '<div class="muted">Gone.</div>';
        const spec = CHAMBERS[ch.type];
        const inside = c.liveAnts().filter(a => a.layer === 'nest' && Math.hypot(a.x - ch.x, a.z - ch.z) < ch.size + 0.5).length;
        const builders = c.liveAnts().filter(a => a.role === 'builder' && a.target?.ref === ch.id).length;
        const desc = spec ? spec.desc : 'Tunnel and entrance';
        const size = ch.size ? ch.size.toFixed(1) : '—';
        return `<div class="kv"><span>Condition</span><b>${ch.status === 'done' ? 'Complete' : ch.status === 'planned' ? 'Planned' : 'Being excavated'}</b></div>
          ${ch.status !== 'done' ? `<div class="kv"><span>Progress</span>${bar(ch.progress * 100, 'energy')}</div>` : ''}
          <div class="kv"><span>Size</span><b>${size} units</b></div>
          <div class="kv"><span>Occupants</span><b>${inside}</b></div>
          <div class="kv"><span>Assigned diggers</span><b>${builders}</b></div>
          ${ch.type === 'storage' ? `<div class="kv"><span>Stored</span><b>${Math.floor(c.storage.sugar)} sugar · ${Math.floor(c.storage.protein)} protein</b></div>` : ''}
          <div class="muted small">${esc(desc)}</div>`;
      }
      case 'item': {
        const it = c.world.items.get(sel.id);
        if (!it) return '<div class="muted">Taken.</div>';
        return `<div class="kv"><span>Type</span><b>${esc(it.name || it.kind)}</b></div>
          <div class="kv"><span>Category</span><b>${it.kind === 'sugar' ? 'Sugary food (energy)' : 'Protein (brood)'}</b></div>
          <div class="kv"><span>Amount</span><b>${it.amount}</b></div>
          <div class="kv"><span>Weight</span><b>${it.weight >= 2 ? 'Heavy (needs 2 workers)' : 'Light'}</b></div>
          <div class="kv"><span>Location</span><b>${dirName(it.x, it.z)} of nest, ${Math.round(Math.hypot(it.x - NEST.x, it.z - NEST.z))} units</b></div>
          <div class="kv"><span>Status</span><b>${it.carried ? 'Being carried' : 'On the ground'}</b></div>
          <div class="kv"><span>Freshness</span>${bar(100 - it.age / it.maxAge * 100, 'energy')}</div>`;
      }
      case 'puddle': {
        const p = c.world.puddles.find(x => x.id === sel.id);
        if (!p) return '<div class="muted">Dried up.</div>';
        return `<div class="kv"><span>Water</span>${bar(p.water / p.maxWater * 100, 'water')}</div>
          <div class="kv"><span>Weather</span><b>${c.world.weather}</b></div>
          <div class="muted small">Rain refills puddles; sun evaporates them.</div>`;
      }
      case 'bush': {
        const b = c.world.bushes.find(x => x.id === sel.id);
        if (!b) return '';
        return `<div class="kv"><span>Berries</span><b>${b.berries} / ${b.maxBerries}</b></div>
          <div class="muted small">Berries regrow slowly. Harvesting too often depletes the bush.</div>`;
      }
      default: return '';
    }
  }

  // ---- Modals -----------------------------------------------------------
  renderModal(force) {
    if (!this.modal) return;
    if (this.modal === 'roster') this.renderRoster(force);
    else if (this.modal === 'build') this.renderBuild();
    else if (this.modal === 'stats') this.renderStats();
  }

  renderRoster(force) {
    if (this.modal !== 'roster' && !force) return;
    const c = this.game.colony;
    if (document.activeElement && document.activeElement.closest?.('#modal-body') && document.activeElement.tagName === 'INPUT' && !force) return;
    const ants = c.liveAnts().slice();
    const key = this.rosterSort;
    ants.sort((a, b) => key === 'exp' ? b.exp - a.exp : key === 'health' ? a.health - b.health : key === 'role' ? a.role.localeCompare(b.role) : a.id - b.id);
    const squadNames = Object.keys(c.squads);
    const sqRows = squadNames.map(n => {
      const sq = c.squads[n];
      return `<div class="sq-row"><b>${esc(n)}</b> <span class="muted">${sq.members.length} workers</span>
        <select data-change="squad-role" data-name="${esc(n)}"><option value="">Assign job…</option>${Object.keys(ROLES).map(r => `<option value="${r}" ${sq.role === r ? 'selected' : ''}>${ROLES[r].label}</option>`).join('')}</select>
        <button class="mini" data-act="disband" data-name="${esc(n)}">Disband</button></div>`;
    }).join('') || '<div class="muted">No squads yet. Tick workers below and create one.</div>';
    const rows = ants.map(a => `<tr class="${this.game.selection?.id === a.id && this.game.selection?.kind === 'ant' ? 'sel' : ''}">
      <td><input type="checkbox" data-act="check" data-id="${a.id}" ${this.checked.has(a.id) ? 'checked' : ''}></td>
      <td>#${a.id}</td>
      <td><input class="nm" value="${esc(a.name)}" data-change="rename" data-id="${a.id}" maxlength="16"></td>
      <td><select data-change="role" data-id="${a.id}">${Object.keys(ROLES).map(r => `<option value="${r}" ${a.role === r ? 'selected' : ''}>${ROLES[r].label.replace(/s$/, '')}</option>`).join('')}</select></td>
      <td class="muted">${STATE_LABEL[a.state] || a.state}</td>
      <td>${bar(a.health, 'health')}</td>
      <td>${Math.floor(a.exp)}</td>
      <td>${a.injured ? '<span class="tag warn">Injured</span>' : a.alarm > 0 ? '<span class="tag danger">Alarm</span>' : '<span class="tag ok">OK</span>'}</td>
      <td><button class="mini" data-act="focus-ant" data-id="${a.id}">Follow</button></td>
    </tr>`).join('');
    $('#modal-title').textContent = `Workers (${ants.length}) and squads`;
    $('#modal-body').innerHTML = `
      <div class="sq-create">
        <input id="squad-name" placeholder="Squad name (e.g. Tunnel Guard)" maxlength="24"/>
        <button data-act="create-squad">Create squad from ticked workers</button>
        <span class="muted">Sort:</span>
        <button class="mini" data-act="sort" data-key="id">ID</button>
        <button class="mini" data-act="sort" data-key="role">Job</button>
        <button class="mini" data-act="sort" data-key="health">Health</button>
        <button class="mini" data-act="sort" data-key="exp">Experience</button>
      </div>
      <div class="sq-list">${sqRows}</div>
      <div class="table-wrap"><table class="roster"><thead><tr><th></th><th>ID</th><th>Name</th><th>Job</th><th>Doing</th><th>Health</th><th>Exp</th><th>Status</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }

  renderBuild() {
    $('#modal-title').textContent = 'Construction';
    $('#modal-body').innerHTML = `<div class="muted small">Choose a chamber. Its cost is paid from sugar when placed; then workers must dig it out. Chambers must be within 22 units of the entrance.</div>
      <div class="build-grid">${Object.entries(CHAMBERS).map(([k, v]) => `
        <button class="build-card" data-act="build-type" data-type="${k}">
          <b>${v.label}</b><span class="cost">🍬 ${v.cost} sugar</span><span class="muted small">${esc(v.desc)}</span>
        </button>`).join('')}</div>`;
  }

  renderStats() {
    const c = this.game.colony, s = c.summary();
    $('#modal-title').textContent = 'Colony statistics';
    const hist = this.game.history;
    $('#modal-body').innerHTML = `
      <div class="stat-cols">
        <div><h4>Population</h4>
          <div class="kv"><span>Total</span><b>${s.population}</b></div>
          <div class="kv"><span>Hatched</span><b>${c.stats.born}</b></div>
          <div class="kv"><span>Deaths</span><b>${c.stats.died}</b></div>
          <div class="kv"><span>Eggs laid</span><b>${c.stats.eggs}</b></div>
          <div class="kv"><span>Spiders defeated</span><b>${c.stats.predatorsKilled}</b></div></div>
        <div><h4>Food delivered</h4>
          <div class="kv"><span>Sugar</span><b>${Math.floor(s.stats.delivered.sugar)}</b></div>
          <div class="kv"><span>Protein</span><b>${Math.floor(s.stats.delivered.protein)}</b></div>
          <div class="kv"><span>Water</span><b>${Math.floor(s.stats.delivered.water)}</b></div></div>
        <div><h4>Nest</h4>
          <div class="kv"><span>Chambers complete</span><b>${s.chambers}</b></div>
          <div class="kv"><span>In progress</span><b>${s.chambersPending}</b></div>
          <div class="kv"><span>Dirt piles</span><b>${c.spoil}</b></div>
          <div class="kv"><span>Weather</span><b>${c.world.weather}</b></div>
          <div class="kv"><span>Forest explored</span><b>${Math.round(s.explored * 100)}%</b></div></div>
      </div>
      <h4>Population over time</h4>
      ${this.sparkline(hist)}`;
  }

  sparkline(h) {
    if (!h.length) return '<div class="muted">Collecting data…</div>';
    const w = 520, ht = 90, max = Math.max(10, ...h.map(p => p.pop));
    const pts = h.map((p, i) => `${(i / Math.max(1, h.length - 1)) * w},${ht - (p.pop / max) * (ht - 6) - 3}`).join(' ');
    return `<svg viewBox="0 0 ${w} ${ht}" class="spark"><polyline points="${pts}" fill="none" stroke="#ffd166" stroke-width="2"/></svg>
      <div class="muted small">Peak ${max} ants · sampled every 30 colony-seconds</div>`;
  }

  // ---- Minimap -------------------------------------------------------------
  drawMinimap(canvas) {
    const c = this.game.colony, w = c.world;
    const ctx = canvas.getContext('2d');
    const S = canvas.width, k = S / (HALF * 2);
    const toPx = (x, z) => [(x + HALF) * k, (z + HALF) * k];
    ctx.clearRect(0, 0, S, S);
    ctx.fillStyle = '#1b2a1c';
    ctx.fillRect(0, 0, S, S);
    // Fog of war: revealed cells are green; unexplored cells are dark.
    const cell = 4 * k;
    for (let j = 0; j < w.fog.length / 40; j++) {
      for (let i = 0; i < 40; i++) {
        if (w.fog[j * 40 + i]) { ctx.fillStyle = '#3f6e35'; ctx.fillRect(i * cell, j * cell, cell + 0.5, cell + 0.5); }
      }
    }
    for (const p of w.puddles) { if (!p.discovered) continue; const [x, y] = toPx(p.x, p.z); ctx.fillStyle = '#4fb3e8'; ctx.beginPath(); ctx.arc(x, y, Math.max(2, p.r * k), 0, 7); ctx.fill(); }
    for (const b of w.bushes) { if (!b.discovered) continue; const [x, y] = toPx(b.x, b.z); ctx.fillStyle = b.berries > 0 ? '#e0457b' : '#7a4d5a'; ctx.fillRect(x - 2, y - 2, 4, 4); }
    for (const it of w.items.values()) { if (!it.discovered || it.carried) continue; const [x, y] = toPx(it.x, it.z); ctx.fillStyle = it.kind === 'sugar' ? '#ff9f43' : '#e8e8ef'; ctx.fillRect(x - 1.5, y - 1.5, 3, 3); }
    for (const p of c.predators) { if (!w.isRevealed(p.x, p.z)) continue; const [x, y] = toPx(p.x, p.z); ctx.strokeStyle = '#ff4d4d'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4); ctx.stroke(); }
    for (const a of c.liveAnts()) { if (a.layer !== 'surface') continue; const [x, y] = toPx(a.x, a.z); ctx.fillStyle = a.role === 'scout' ? '#ffb347' : a.role === 'guard' ? '#ff7a59' : '#f5efe6'; ctx.fillRect(x - 1, y - 1, 2, 2); }
    // Nest
    const [nx, ny] = toPx(NEST.x, NEST.z);
    ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(nx, ny, 4, 0, 7); ctx.fill();
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(nx, ny, 9, 0, 7); ctx.stroke();
    // Camera focus
    const t = this.game.cam.target;
    const [tx, ty] = toPx(t.x, t.z);
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.5; ctx.strokeRect(tx - 4, ty - 4, 8, 8);
  }

  minimapClick(canvas, ev) {
    const r = canvas.getBoundingClientRect();
    const x = (ev.clientX - r.left) / r.width * (HALF * 2) - HALF;
    const z = (ev.clientY - r.top) / r.height * (HALF * 2) - HALF;
    this.game.focusPoint(x, z);
  }

  // Top banner for urgent events.
  banner(text, level) {
    const b = $('#banner');
    b.textContent = text;
    b.className = `banner ${level}`;
    clearTimeout(this.bannerT);
    this.bannerT = setTimeout(() => b.classList.add('hidden'), 4500);
  }

  // Called each frame with the frame time.
  update(dt) {
    this.tick = (this.tick || 0) + dt;
    if (this.tick < 0.25) return;
    this.tick = 0;
    this.renderAll(false);
    this.drawMinimap(this.minimapCanvas);
  }
}
