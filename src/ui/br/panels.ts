import { HEAL_ORDER, type HealId, type ItemId, ITEMS, RARITY, weaponRarity } from '../../br/items';
import { SHIELD_TIERS } from '../../sim/combat/health';
import { type AmmoType, TIERS, WEAPONS } from '../../sim/weapons/defs';
import { el, esc, fmtClock, keyLabel, Txt } from './dom';
import type { HudAction, HudInventory, HudLootView, HudResults, HudState } from './hudState';
import {
  ammoIcon,
  glyph,
  healIcon,
  itemIcon,
  kdShieldIcon,
  legendIcon,
  legendName,
  packIcon,
  shieldCoreIcon,
  weaponIcon,
} from './icons';

/**
 * Full-screen panels: the inventory ('inventory'), the death box view ('loot') and the results
 * screen, plus the hover tooltip they share. Panels rebuild their markup only when the data they
 * show changes; clicks go out through `emit` as HudActions.
 */

type Emit = (a: HudAction) => void;

export interface TipInfo {
  title: string;
  color: string;
  kind: string;
  desc: string;
  hint: string;
}

const CLASS_NAME: Record<string, string> = { ar: 'RIFLE', smg: 'SMG', pistol: 'PISTOL', sniper: 'SNIPER' };

export function itemTip(id: ItemId, count: number, tier = 0, hint = ''): TipInfo {
  const d = ITEMS[id];
  const rar = d.kind === 'weapon' ? weaponRarity(tier) : d.rarity;
  let kind = '';
  let desc = d.desc;
  let extra = '';
  switch (d.kind) {
    case 'weapon': {
      const w = WEAPONS[d.weapon!];
      kind = CLASS_NAME[w.cls] ?? 'WEAPON';
      desc = w.role;
      extra = w.ammo === 'special' ? 'FIXED SUPPLY, NO PICKUPS' : `USES ${w.ammo.toUpperCase()} ROUNDS`;
      break;
    }
    case 'ammo':
      kind = 'AMMO';
      extra = `${count} / ${d.stack} IN THIS SLOT`;
      break;
    case 'heal':
      kind = 'HEALING';
      extra = `${d.heal!.time} S TO USE`;
      break;
    case 'shield':
      kind = 'SHIELD CORE';
      break;
    case 'kdshield':
      kind = 'DOWN SHIELD';
      break;
    case 'pack':
      kind = 'PACK';
      break;
  }
  const name = d.kind === 'weapon' ? WEAPONS[d.weapon!].name : d.name;
  return {
    title: name,
    color: RARITY[rar].color,
    kind: `${RARITY[rar].name} ${kind}`,
    desc,
    hint: [extra, hint].filter(Boolean).join('\n'),
  };
}

/** One tooltip for every panel, positioned beside the hovered element. */
export class Tooltip {
  readonly el: HTMLElement;
  private readonly box: HTMLElement;
  private readonly k: HTMLElement;
  private readonly t: HTMLElement;
  private readonly d: HTMLElement;
  private readonly h: HTMLElement;

  constructor(parent: HTMLElement) {
    this.el = el('div', 'br-tip br-off', parent);
    this.box = el('div', 'br-tip-in', this.el);
    this.k = el('div', 'br-tip-k', this.box);
    this.t = el('div', 'br-tip-t', this.box);
    this.d = el('div', 'br-tip-d', this.box);
    this.h = el('div', 'br-tip-h', this.box);
  }

  show(target: Element, info: TipInfo) {
    this.k.textContent = info.kind;
    this.t.textContent = info.title;
    this.box.style.setProperty('--r', info.color);
    this.d.textContent = info.desc;
    this.d.style.display = info.desc ? '' : 'none';
    this.h.textContent = info.hint;
    this.h.style.display = info.hint ? '' : 'none';
    this.el.classList.remove('br-off');
    const host = this.el.parentElement!.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    const b = this.box.getBoundingClientRect();
    let x = r.right + 10 - host.left;
    if (x + b.width > host.width - 8) x = r.left - 10 - b.width - host.left;
    const y = Math.max(8, Math.min(host.height - b.height - 8, r.top - host.top));
    this.el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  }

  hide() {
    this.el.classList.add('br-off');
  }
}

/** Hover and click plumbing shared by the inventory and loot panels. */
function wire(root: HTMLElement, tip: Tooltip, info: (t: HTMLElement) => TipInfo | null) {
  root.addEventListener('mouseover', (e) => {
    const t = (e.target as Element).closest<HTMLElement>('[data-tip]');
    if (!t || !root.contains(t)) return tip.hide();
    const i = info(t);
    if (i) tip.show(t, i);
    else tip.hide();
  });
  root.addEventListener('mouseleave', () => tip.hide());
  root.addEventListener('contextmenu', (e) => e.preventDefault());
}

const closeBtn = (key: string) => `<button class="br-x" data-act="close"><span>CLOSE</span><kbd>${key}</kbd></button>`;

function ammoTotals(inv: HudInventory): Record<Exclude<AmmoType, 'special'>, number> {
  const t = { light: 0, heavy: 0, sniper: 0 };
  for (const s of inv.slots) {
    const a = ITEMS[s.item].ammo;
    if (a) t[a] += s.count;
  }
  return t;
}

export class Inventory {
  readonly el: HTMLElement;
  private readonly used: Txt;
  private readonly equip: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly heals: HTMLElement;
  private readonly weapons: HTMLElement;
  private readonly ammo: HTMLElement;
  private readonly tip: Tooltip;
  private sig = '';

  constructor(parent: HTMLElement, tip: Tooltip, emit: Emit) {
    this.el = el('div', 'br-pnl br-inv br-off', parent);
    const inner = el('div', 'br-pnl-in br-inv-in', this.el);
    const head = el('div', 'br-pnl-head', inner, '<div class="br-pnl-title"><b>INVENTORY</b></div>');
    this.used = new Txt(el('span', 'br-pnl-sub', head.firstElementChild!));
    head.insertAdjacentHTML('beforeend', closeBtn(keyLabel('inventory', 'TAB')));
    const body = el('div', 'br-inv-body', inner);
    const left = el('div', 'br-inv-col', body, '<h4>EQUIPMENT</h4>');
    this.equip = el('div', 'br-inv-eq', left);
    const mid = el('div', 'br-inv-mid', body, '<h4>BACKPACK</h4>');
    this.grid = el('div', 'br-grid', mid);
    el('h4', '', mid, 'HEALING<span>CLICK TO SELECT, DOUBLE CLICK TO USE</span>');
    this.heals = el('div', 'br-inv-heals', mid);
    const right = el('div', 'br-inv-col', body, '<h4>WEAPONS</h4>');
    this.weapons = el('div', 'br-inv-wpn', right);
    el('h4', '', right, 'AMMO');
    this.ammo = el('div', 'br-inv-ammo', right);
    el(
      'div',
      'br-pnl-foot',
      inner,
      '<span><kbd>CLICK</kbd>DROP</span><span><kbd>RIGHT CLICK</kbd>DROP HALF</span>' +
        `<span><kbd>${keyLabel('inventory', 'TAB')}</kbd>CLOSE</span>`,
    );

    this.el.addEventListener('click', (e) => {
      const t = (e.target as Element).closest<HTMLElement>('[data-act]');
      if (!t) return;
      const a = t.dataset.act;
      if (a === 'close') emit({ type: 'close' });
      else if (a === 'slot') emit({ type: 'drop', slot: Number(t.dataset.i) });
      else if (a === 'weapon') emit({ type: 'dropWeapon', slot: Number(t.dataset.i) === 1 ? 1 : 0 });
      else if (a === 'equip') emit({ type: 'dropEquip', which: t.dataset.w as 'shield' | 'kdShield' | 'pack' });
      else if (a === 'heal') emit({ type: 'selectHeal', item: t.dataset.h as HealId });
    });
    this.el.addEventListener('contextmenu', (e) => {
      const t = (e.target as Element).closest<HTMLElement>('[data-act="slot"]');
      if (!t) return;
      const n = Number(t.dataset.count) || 1;
      emit({ type: 'drop', slot: Number(t.dataset.i), count: Math.max(1, Math.floor(n / 2)) });
    });
    this.el.addEventListener('dblclick', (e) => {
      const t = (e.target as Element).closest<HTMLElement>('[data-act="heal"]');
      if (t) emit({ type: 'useHeal', item: t.dataset.h as HealId });
    });
    wire(this.el, tip, (t) => {
      const id = t.dataset.item as ItemId | undefined;
      if (!id || !ITEMS[id]) return null;
      const n = Number(t.dataset.count) || 1;
      const hint =
        t.dataset.act === 'slot'
          ? 'CLICK TO DROP, RIGHT CLICK TO DROP HALF'
          : t.dataset.act === 'heal'
            ? 'CLICK TO SELECT, DOUBLE CLICK TO USE'
            : 'CLICK TO DROP';
      return itemTip(id, n, Number(t.dataset.tier) || 0, hint);
    });
    this.tip = tip;
  }

  update(st: HudState) {
    const inv = st.inventory;
    let s = `${inv.capacity}|${inv.active}|${inv.selectedHeal}|${inv.pack}|${inv.kdShield}|${inv.shield.level}:${inv.shield.charge}:${inv.shield.next}|`;
    for (const x of inv.slots) s += `${x.item}:${x.count},`;
    for (const w of inv.weapons) s += w ? `${w.id}:${w.tier}:${w.mag}:${w.reserve};` : '-;';
    for (const h of HEAL_ORDER) s += `${inv.heals[h] ?? 0},`;
    if (s === this.sig) return;
    this.sig = s;
    this.tip.hide();
    this.render(inv);
  }

  private render(inv: HudInventory) {
    this.used.set(`${inv.slots.length} / ${inv.capacity}`);

    // Equipment.
    const sh = inv.shield;
    const shColor = SHIELD_TIERS[Math.min(SHIELD_TIERS.length - 1, sh.level)].color;
    const maxed = !Number.isFinite(sh.next) || sh.next <= 0;
    const charge = maxed ? 1 : Math.max(0, Math.min(1, sh.charge / sh.next));
    const kdColor = RARITY[Math.min(RARITY.length - 1, inv.kdShield)].color;
    const pkColor = RARITY[Math.min(RARITY.length - 1, inv.pack)].color;
    const eq = (
      which: string,
      level: number,
      item: string,
      icon: string,
      name: string,
      line: string,
      color: string,
      extra = '',
    ) =>
      level > 0
        ? `<div class="br-eq" data-act="equip" data-w="${which}" data-tip data-item="${item}" style="--r:${color}">` +
          `<i>${icon}</i><div class="t"><b>${name}</b><span>${line}</span>${extra}</div></div>`
        : `<div class="br-eq none"><i>${icon}</i><div class="t"><b>${name}</b><span>NONE</span></div></div>`;
    this.equip.innerHTML =
      eq(
        'shield',
        sh.level,
        `shield${Math.max(1, Math.min(4, sh.level))}`,
        shieldCoreIcon(sh.level),
        'SHIELD CORE',
        `LEVEL ${sh.level} · ${SHIELD_TIERS[Math.min(4, sh.level)].max} SHIELD`,
        shColor,
        `<div class="br-eq-bar"><b style="transform:scaleX(${charge.toFixed(3)});background:${
          SHIELD_TIERS[Math.min(4, sh.level + 1)].color
        }"></b></div><em>${maxed ? 'MAX LEVEL' : `CHARGE ${Math.round(sh.charge)} / ${Math.round(sh.next)}`}</em>`,
      ) +
      eq(
        'kdShield',
        inv.kdShield,
        `kd${Math.max(1, Math.min(3, inv.kdShield))}`,
        kdShieldIcon(inv.kdShield),
        'DOWN SHIELD',
        `LEVEL ${inv.kdShield}`,
        kdColor,
      ) +
      eq(
        'pack',
        inv.pack,
        `pack${Math.max(1, Math.min(3, inv.pack))}`,
        packIcon(inv.pack),
        'PACK',
        `LEVEL ${inv.pack} · ${inv.capacity} SLOTS`,
        pkColor,
      );

    // Backpack grid: two rows.
    const cols = Math.max(4, Math.ceil(inv.capacity / 2));
    this.grid.style.setProperty('--cols', String(cols));
    let g = '';
    for (let i = 0; i < inv.capacity; i++) {
      const x = inv.slots[i];
      if (!x) {
        g += '<div class="br-slot empty"></div>';
        continue;
      }
      const d = ITEMS[x.item];
      const col = RARITY[d.rarity].color;
      g +=
        `<div class="br-slot${d.kind === 'weapon' ? ' wide' : ''}" data-act="slot" data-i="${i}" data-tip data-item="${x.item}" data-count="${x.count}" style="--r:${col}">` +
        `<div class="ico">${itemIcon(x.item)}</div>${d.stack > 1 ? `<b>${x.count}</b>` : ''}</div>`;
    }
    this.grid.innerHTML = g;

    // Heals.
    this.heals.innerHTML = HEAL_ORDER.map((h) => {
      const n = inv.heals[h] ?? 0;
      return (
        `<div class="br-hl${h === inv.selectedHeal ? ' sel' : ''}${n ? '' : ' zero'}" data-act="heal" data-h="${h}" data-tip data-item="${h}" data-count="${n}">` +
        `<i>${healIcon(h)}</i><b>${n}</b></div>`
      );
    }).join('');

    // Weapons.
    this.weapons.innerHTML = inv.weapons
      .map((w, i) => {
        if (!w) return `<div class="br-wc empty"><span class="n">${i + 1}</span><em>EMPTY</em></div>`;
        const tier = TIERS[Math.max(0, Math.min(TIERS.length - 1, w.tier))];
        const res = Number.isFinite(w.reserve) ? String(w.reserve) : '&infin;';
        return (
          `<div class="br-wc${i === inv.active ? ' on' : ''}" data-act="weapon" data-i="${i}" data-tip data-item="w_${w.id}" data-tier="${w.tier}" style="--r:${tier.color}">` +
          `<div class="top"><span class="n">${i + 1}</span><b>${esc(w.name)}</b><em>${tier.name}</em></div>` +
          `<div class="pic">${weaponIcon(w.id)}</div>` +
          `<div class="am"><i>${ammoIcon(w.ammo)}</i><b>${w.mag}</b><span>/ ${w.magSize}</span><strong>${res}</strong></div></div>`
        );
      })
      .join('');

    // Ammo totals.
    const t = ammoTotals(inv);
    this.ammo.innerHTML = (['light', 'heavy', 'sniper'] as const)
      .map(
        (a) =>
          `<div class="br-am${t[a] ? '' : ' zero'}" data-tip data-item="ammo_${a}" data-count="${t[a]}"><i>${ammoIcon(a)}</i><b>${t[a]}</b><span>${a.toUpperCase()}</span></div>`,
      )
      .join('');
  }
}

export class LootView {
  readonly el: HTMLElement;
  private readonly title: Txt;
  private readonly owner: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly pack: Txt;
  private readonly tip: Tooltip;
  private sig = '';

  constructor(parent: HTMLElement, tip: Tooltip, emit: Emit) {
    this.tip = tip;
    this.el = el('div', 'br-pnl br-loot br-off', parent);
    const inner = el('div', 'br-pnl-in br-loot-in', this.el);
    const head = el('div', 'br-pnl-head', inner);
    this.owner = el('div', 'br-loot-owner', head);
    const tt = el('div', 'br-pnl-title', head);
    this.title = new Txt(el('b', '', tt));
    head.insertAdjacentHTML('beforeend', closeBtn(keyLabel('interact', 'E')));
    this.grid = el('div', 'br-loot-grid', inner);
    const foot = el('div', 'br-pnl-foot', inner, '<span><kbd>CLICK</kbd>TAKE</span>');
    const p = el('span', 'br-loot-pack', foot, `<i>${packIcon(1)}</i>PACK `);
    this.pack = new Txt(el('b', '', p));

    this.el.addEventListener('click', (e) => {
      const t = (e.target as Element).closest<HTMLElement>('[data-act]');
      if (!t) return;
      if (t.dataset.act === 'close') emit({ type: 'close' });
      else if (t.dataset.act === 'take') emit({ type: 'take', uid: Number(t.dataset.uid) });
    });
    wire(this.el, tip, (t) => {
      const id = t.dataset.item as ItemId | undefined;
      if (!id || !ITEMS[id]) return null;
      const up = t.classList.contains('up') ? 'AN UPGRADE OVER YOURS\n' : '';
      return itemTip(id, Number(t.dataset.count) || 1, Number(t.dataset.tier) || 0, `${up}CLICK TO TAKE`);
    });
  }

  update(st: HudState) {
    const lv = st.lootView;
    this.pack.set(`${st.inventory.slots.length} / ${st.inventory.capacity}`);
    if (!lv) return;
    let s = `${lv.title}|${lv.legend ?? ''}|`;
    for (const it of lv.items) s += `${it.uid}:${it.item}:${it.count}:${it.tier ?? 0}:${it.upgrade ? 1 : 0},`;
    if (s === this.sig) return;
    this.sig = s;
    this.tip.hide();
    this.render(lv);
  }

  private render(lv: HudLootView) {
    this.title.set(lv.title);
    this.owner.innerHTML = lv.legend
      ? `<i>${legendIcon(lv.legend)}</i><span>${legendName(lv.legend)}</span>`
      : `<i>${glyph('box')}</i>`;
    if (!lv.items.length) {
      this.grid.innerHTML = '<div class="br-loot-empty">NOTHING LEFT</div>';
      return;
    }
    this.grid.innerHTML = lv.items
      .map((it) => {
        const d = ITEMS[it.item];
        const rar = d.kind === 'weapon' ? weaponRarity(it.tier ?? 0) : d.rarity;
        const name = d.kind === 'weapon' ? WEAPONS[d.weapon!].name : d.name;
        return (
          `<div class="br-loot-it${it.upgrade ? ' up' : ''}${d.kind === 'weapon' ? ' wpn' : ''}" data-act="take" data-uid="${it.uid}" data-tip data-item="${it.item}" data-count="${it.count}" data-tier="${it.tier ?? 0}" style="--r:${RARITY[rar].color}">` +
          `<div class="ico">${itemIcon(it.item)}</div><div class="nm">${esc(name)}</div>` +
          `${d.stack > 1 ? `<b class="ct">${it.count}</b>` : ''}${it.upgrade ? `<i class="br-up">${glyph('up')}</i>` : ''}</div>`
        );
      })
      .join('');
  }
}

export class Results {
  readonly el: HTMLElement;
  private readonly inner: HTMLElement;
  private sig = '';

  constructor(parent: HTMLElement, emit: Emit) {
    this.el = el('div', 'br-pnl br-res br-off', parent);
    this.inner = el('div', 'br-pnl-in br-res-in', this.el);
    this.el.addEventListener('click', (e) => {
      const t = (e.target as Element).closest<HTMLElement>('[data-act]');
      if (!t) return;
      if (t.dataset.act === 'again') emit({ type: 'playAgain' });
      else if (t.dataset.act === 'menu') emit({ type: 'toMenu' });
    });
  }

  update(r: HudResults) {
    const s = JSON.stringify(r);
    if (s === this.sig) return;
    this.sig = s;
    const tot = { kills: 0, damage: 0, knocks: 0, revives: 0 };
    const rows = r.squad
      .map((m) => {
        tot.kills += m.kills;
        tot.damage += m.damage;
        tot.knocks += m.knocks;
        tot.revives += m.revives;
        return (
          `<tr style="--pc:${m.color}"><td class="who"><i>${legendIcon(m.legend)}</i><b>${esc(m.name)}</b><span>${legendName(m.legend)}</span></td>` +
          `<td>${m.kills}</td><td>${Math.round(m.damage)}</td><td>${m.knocks}</td><td>${m.revives}</td><td>${fmtClock(m.survived)}</td></tr>`
        );
      })
      .join('');
    this.inner.innerHTML =
      `<div class="br-res-k">MATCH COMPLETE</div>` +
      `<div class="br-res-place${r.champion ? ' champ' : ''}">${r.champion ? 'CHAMPIONS' : `<small>#</small>${r.placement}`}</div>` +
      `<div class="br-res-sub"><span>${r.champion ? 'LAST SQUAD STANDING' : 'SQUAD PLACEMENT'}</span>` +
      `<span>OF ${r.squads} SQUADS</span><span>MATCH TIME ${fmtClock(r.time)}</span></div>` +
      `<table class="br-res-t"><thead><tr><th>SQUAD</th><th>KILLS</th><th>DAMAGE</th><th>KNOCKS</th><th>REVIVES</th><th>SURVIVED</th></tr></thead>` +
      `<tbody>${rows}</tbody><tfoot><tr><td class="who"><b>SQUAD TOTAL</b></td><td>${tot.kills}</td><td>${Math.round(tot.damage)}</td>` +
      `<td>${tot.knocks}</td><td>${tot.revives}</td><td></td></tr></tfoot></table>` +
      `<div class="br-res-btns"><button class="br-btn" data-act="again">PLAY AGAIN</button><button class="br-btn ghost" data-act="menu">MAIN MENU</button></div>`;
  }
}
