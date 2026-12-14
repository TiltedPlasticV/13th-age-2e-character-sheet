// Script for 13th_Age_Character_Sheet.html. A classic script, not a module:
// modules are fetched under CORS rules and would not load off disk. It runs
// from the end of <body>, so the markup is parsed by the time the init at the
// bottom of this file runs, and it shares the global script scope with the
// class files in classes/.

// Sentinel for the missing-file guard at the end of the HTML. Nothing reads it
// but that guard — leave it in place.
var SHEET_JS_LOADED = true;

// The schema: every top-level key, at its empty value. resetSheet() and the
// initial state both start from it.
function blankState() { return {
  // Bumped when a migration can't tell an old save from a new one by its data.
  schema: 2,
  fields: {},
  checkboxes: {},
  backgrounds: [],
  icons: [],
  // The ability lists, all the same row shape: kin powers, class features
  // and talents are always on the sheet; `powers` and `spells` are the
  // class-dependent third section (see CLASS_ABILITY_SECTION).
  kinPowers: [],
  features: [],
  talents: [],
  powers: [],
  spells: [],
  // Same row shape, minus usage and trigger; `prepared` reads as attuned.
  magicItems: [],
  feats: [],
  advances: {},
  locks: {},
  activeConditions: {},
  // Per defense key, the bonuses the formula can't know: { type, value, source }.
  defenseBonuses: {},
  // Same rows, per ability key. The score field already includes them.
  abilityBonuses: {},
  escalation: 0,
  // Class-module state that isn't a `data-field` input (toggles, counters).
  // Keyed by class and never deleted on a class switch.
  classData: {},
  theme: 'necromancer',
  // Settings, not character data: like the theme, these survive "New Sheet".
  // `collapsed` holds only the folded sections — absent means open, so one
  // added later opens by default.
  prefs: { animations: true, diceRoller: true, battleHelper: false, battleHelperOpen: true, fixedLayout: false, collapsed: {} }
}; }

let state = blankState();

// pruneState() reads the valid key set off the schema rather than repeating it.
const STATE_KEYS = Object.keys(blankState());

// ── AUTO-DERIVED FIELDS ───────────────────────────────────────────────
// Each entry: calc(fields) returns the computed value (string), or ''
// if the source is missing. The user can override any of these by typing
// into the field (auto-locks) or by clicking the lock icon.
function intOrNull(v) {
  if (v === '' || v === undefined || v === null) return null;
  const n = parseInt(v, 10);
  return isNaN(n) ? null : n;
}
function intOrZero(v) { const n = intOrNull(v); return n === null ? 0 : n; }
function signed(n) { return (n >= 0 ? '+' : '') + n; }

function abilityMod(score) {
  const s = intOrNull(score);
  if (s === null) return '';
  return signed(Math.floor((s - 10) / 2));
}

// Wherever 13A 2e adds an ability modifier to something that already grows
// with level, it scales the same way: ×1 through 4th, ×2 at champion, ×4 at
// epic, plus a flat amount over the last three levels. Read by basic attack
// damage and by recovery rolls. High → low, so the first matching `min` wins.
const MOD_SCALING = [
  { min: 10, mult: 4, flat: 15 },
  { min: 9,  mult: 4, flat: 10 },
  { min: 8,  mult: 4, flat: 5 },
  { min: 5,  mult: 2, flat: 0 },
  { min: 1,  mult: 1, flat: 0 },
];
function modScaling(lvl) { return MOD_SCALING.find(s => lvl >= s.min); }

// Several 13A values are simply your level — miss damage, the attunement
// limit. Blank until there is one, which leaves the field hand-typed.
function levelValue(f) {
  const lvl = intOrNull(f.level);
  return lvl === null ? '' : lvl;
}

// Parses "2d10 + 4", "2d10+4", "5d8 - 1", "3d6". Returns null if unparseable.
function parseRecoveryDice(str) {
  if (!str) return null;
  const m = String(str).replace(/\s+/g, '').match(/^(\d+)d(\d+)([+-]\d+)?$/i);
  if (!m) return null;
  return { count: +m[1], sides: +m[2], bonus: m[3] ? +m[3] : 0 };
}
// Average of "NdX+B": N * (X+1) / 2 + B. Round down for table convenience.
// Shared by recovery dice and weapon-damage averages — any "NdX+B" string.
function diceAvg(diceStr) {
  const d = parseRecoveryDice(diceStr);
  if (!d) return '';
  return Math.floor(d.count * (d.sides + 1) / 2) + d.bonus;
}

// ── CLASS ROSTER ──────────────────────────────────────────────────────
// All the sheet needs up front is which classes *exist*, so the dropdown can
// be built before any class file has loaded. To add one: add the name here
// and drop in a copy of `classes/_template.js`.
const CLASS_ROSTER = [
  'barbarian', 'bard', 'cleric', 'commander', 'druid', 'fighter', 'monk',
  'necromancer', 'occultist', 'paladin', 'ranger', 'rogue', 'sorcerer', 'wizard',
];

// ── THIRD ABILITY SECTION ─────────────────────────────────────────────
// After Class Features and Talents, casters get Spells, rogues and fighters
// get the same list under their own name, and a class with no third kind of
// ability shows nothing.
//   list:  which state array / section — 'spells' or 'powers'
//   label: the section heading
//   noun:  singular, for the add button ('+ Add Maneuver')
// Kept here rather than in the class modules: it must be known before any
// class file loads, so a player without `classes/rogue.js` still sees Powers.
const CLASS_ABILITY_SECTION = {
  bard:        { list: 'spells', label: 'Spells & Songs', noun: 'Spell' },
  cleric:      { list: 'spells', label: 'Spells',         noun: 'Spell' },
  necromancer: { list: 'spells', label: 'Spells',         noun: 'Spell' },
  sorcerer:    { list: 'spells', label: 'Spells',         noun: 'Spell' },
  wizard:      { list: 'spells', label: 'Spells',         noun: 'Spell' },
  druid:       { list: 'spells', label: 'Spells',         noun: 'Spell' },
  occultist:   { list: 'spells', label: 'Spells',         noun: 'Spell' },
  fighter:     { list: 'powers', label: 'Maneuvers',      noun: 'Maneuver' },
  rogue:       { list: 'powers', label: 'Powers',         noun: 'Power' },
  // Commands and tactics are two kinds of thing but one list to read from
  // in play, so they share a section.
  commander:   { list: 'powers', label: 'Commands & Tactics', noun: 'Command' },
};

// Level → HP multiplier (13th Age 2e). Levels outside 1–10 have no entry,
// so max HP stays blank/manual until level is a valid 1–10.
const HP_LEVEL_MULT = { 1: 3, 2: 4, 3: 5, 4: 6, 5: 8, 6: 10, 7: 12, 8: 16, 9: 20, 10: 24 };

// max HP = (class baseHp + Con mod) × level multiplier. Blank (and so
// freely editable) until both the class module and a 1–10 level are known.
function maxHpCalc(f) {
  const ci = getClassInfo(f.class);
  if (!ci || ci.baseHp == null) return '';
  const mult = HP_LEVEL_MULT[intOrNull(f.level)];
  if (mult === undefined) return '';
  return (ci.baseHp + hpConMod(f, ci)) * mult;
}
function hpConMod(f, ci) {
  const con = intOrZero(f.con_mod);
  return ci.ignoreNegativeConHp ? Math.max(0, con) : con;
}

// One die per level plus the tier-scaled Con mod — the same for every class;
// only the die varies. Produces an expression ("5d8+6"), not a number, which
// is what the Roll Recovery button and the Avg field parse.
//
// Split from the calc below so a class whose die isn't a constant can reuse
// the formula — see the bard's.
function recoveryDiceFor(f, die) {
  if (die == null) return '';
  const lvl = intOrNull(f.level);
  if (lvl === null || lvl < 1 || lvl > 10) return '';
  const s = modScaling(lvl);
  const bonus = intOrZero(f.con_mod) * s.mult + s.flat;
  return lvl + 'd' + die + (bonus === 0 ? '' : signed(bonus));
}

function recoveryDiceCalc(f) {
  const ci = getClassInfo(f.class);
  return ci ? recoveryDiceFor(f, classValue(ci.recoveryDie, f)) : '';
}

const DEFAULT_RECOVERIES = 8;
function maxRecoveriesCalc(f) {
  const ci = getClassInfo(f.class);
  return (ci && classValue(ci.recoveries, f)) || DEFAULT_RECOVERIES;
}

// A class number that may be a plain value or a rule about the character.
function classValue(v, f) { return typeof v === 'function' ? v(f) : v; }

// ── MELEE STYLE ──
// Bards, druids and rangers choose Strength or Dexterity for melee, and the
// choice reaches past the attack: recovery dice, recoveries, shield penalty.
// One control decides all of it. The attack card's ability dropdown follows
// it but never feeds back, so retyping an attack can't change your healing.
function meleeStyle(f) { return f.melee_style === 'dex' ? 'dex' : 'str'; }

// For a class's 'recovery' slot. Seeded here because the builder runs before
// renderClassContent syncs values out of state.fields.
function buildMeleeStyle() {
  if (!state.fields.melee_style) state.fields.melee_style = 'str';
  const tip = activeClassModule().meleeStyle.tip;
  return el('div', { class: 'hp-item' },
    el('span', { class: 'hp-label' }, 'Melee Style'),
    el('select', { class: 'field-inline melee-style-select', 'data-field': 'melee_style',
                   title: tip, 'aria-label': 'Melee style' },
      el('option', { value: 'str' }, 'Strength'),
      el('option', { value: 'dex' }, 'Dexterity')),
    el('span', { class: 'note', id: 'melee-style-note', title: tip })
  );
}

function updateMeleeStyleNote() {
  const node = document.getElementById('melee-style-note');
  const mod = activeClassModule();
  if (!node || !mod || !mod.meleeStyle) return;
  node.textContent = mod.meleeStyle.note ? mod.meleeStyle.note(state.fields) : '';
}

// A class's base numbers arrive with its file, so this is null until that
// loads. Every calc treats null as "leave the field blank and editable", so
// a missing class file degrades to a manual sheet.
function getClassInfo(className) {
  return CLASS_MODULES[className] || null;
}

// Fill the class <select> from the roster. Labels are the capitalized key.
function populateClassOptions() {
  const sel = document.querySelector('select[data-field="class"]');
  if (!sel) return;
  sel.appendChild(el('option', { value: '' }, 'Class…'));
  CLASS_ROSTER.forEach(key => {
    sel.appendChild(el('option', { value: key }, key[0].toUpperCase() + key.slice(1)));
  });
}

// Which three mods each defense takes the middle of. One table, so the
// tooltip explaining a defense can't drift from the sum that produced it.
const DEFENSE_MODS = {
  ac: ['con_mod', 'dex_mod', 'wis_mod'],
  pd: ['str_mod', 'con_mod', 'dex_mod'],
  md: ['int_mod', 'wis_mod', 'cha_mod'],
};

// A class may swap one out — see the paladin's AC.
function defenseMods(f, defenseKey) {
  const ci = getClassInfo(f.class);
  const own = ci && ci.defenseMods && ci.defenseMods[defenseKey];
  return own ? own(f) : DEFENSE_MODS[defenseKey];
}

// 13A defenses use the *middle* of three ability mods (the median). The
// field it came from rides along, so the tooltip can name the ability
// rather than just showing a number with no explanation.
function middleOf(f, defenseKey) {
  return defenseMods(f, defenseKey)
    .map(key => ({ key, mod: intOrZero(f[key]) }))
    .sort((x, y) => x.mod - y.mod)[1];
}

// Shared shape for PD and MD: class base + middle of three mods + level.
// (AC parts company with them — it is built from the gear row instead, so
// armor, a shield and a magic bonus can each be seen and edited.)
// Returns '' (blank, stays editable) when the class is unknown, or when
// there's nothing to compute from yet (no level and no relevant mods).
function defenseCalc(f, defenseKey) {
  const ci = getClassInfo(f.class);
  if (!ci || !ci.defenses) return '';
  const lvl = intOrNull(f.level);
  const haveMod = defenseMods(f, defenseKey).some(k => intOrNull(f[k]) !== null);
  if (lvl === null && !haveMod) return '';
  return ci.defenses[defenseKey] + middleOf(f, defenseKey).mod + intOrZero(f.level)
       + bonusTotal(defenseKey);
}

// ── BONUSES ──
// What the formula can't know — a magic item, a level-up's +1, a boon from
// the GM — listed per defense or ability score and added on top, so the rest
// of the sum stays automatic instead of being locked away.
const BONUS_TYPES = {
  magic: { label: 'Magic item',  hint: 'Which item?' },
  level: { label: 'Level bonus', hint: 'e.g. 4th-level increase' },
  temp:  { label: 'Temporary',   hint: 'e.g. GM boon' },
  other: { label: 'Other',       hint: 'Source' },
};
const BONUS_TARGETS = {
  ac:  { name: 'AC', store: 'defenseBonuses' },
  pd:  { name: 'PD', store: 'defenseBonuses' },
  md:  { name: 'MD', store: 'defenseBonuses' },
  str: { name: 'Strength',     store: 'abilityBonuses' },
  dex: { name: 'Dexterity',    store: 'abilityBonuses' },
  con: { name: 'Constitution', store: 'abilityBonuses' },
  wis: { name: 'Wisdom',       store: 'abilityBonuses' },
  int: { name: 'Intelligence', store: 'abilityBonuses' },
  cha: { name: 'Charisma',     store: 'abilityBonuses' },
};

function bonusesOf(key) {
  return state[BONUS_TARGETS[key].store][key] || [];
}
function bonusTotal(key) {
  return bonusesOf(key).reduce((n, b) => n + intOrZero(b.value), 0);
}
function bonusType(b) { return BONUS_TYPES[b.type] || BONUS_TYPES.other; }
function bonusLabel(b) { return String(b.source || '').trim() || bonusType(b).label; }

// An ability's score field holds the total, bonuses included, so a change to
// the bonuses has to move it. Defenses recalculate from their bonuses instead.
function changeBonuses(key, change) {
  const before = bonusTotal(key);
  change();
  const { store } = BONUS_TARGETS[key];
  const field = key + '_score';
  const score = intOrNull(state.fields[field]);
  if (store !== 'abilityBonuses' || score === null) return;
  state.fields[field] = String(score + bonusTotal(key) - before);
  const box = document.querySelector(`[data-field="${field}"]`);
  if (box) box.value = state.fields[field];
}

// ── HEALING POTIONS ─────────────────────────────────────
// 13A 2e allocates potions per arc off level, and they are *replaced* rather
// than added to — an unused potion doesn't bank. So the stock is a derived
// field per tier: one bought mid-arc is typed straight over it, locking that
// tier alone. Spent ticks live in state.checkboxes as `potion_<tier>_N`.
//
// `cap` is a ceiling on the hp one drink restores, not on the character.
const POTION_TIERS = [
  { key: 'adventurer', label: 'Adventurer', bonus: '1d8', cap: 30 },
  { key: 'champion',   label: 'Champion',   bonus: '2d8', cap: 60 },
  { key: 'epic',       label: 'Epic',       bonus: '4d8', cap: null },
];
// Level → what that level is handed. Levels outside 1–10 have no entry, so
// the stock fields stay blank and hand-typed exactly as max HP does.
const POTIONS_BY_LEVEL = {
  1:  { adventurer: 1 },
  2:  { adventurer: 2 },
  3:  { adventurer: 1, champion: 1 },
  4:  { champion: 2 },
  5:  { adventurer: 1, champion: 2 },
  6:  { champion: 1, epic: 1 },
  7:  { epic: 2 },
  8:  { champion: 1, epic: 2 },
  9:  { epic: 3 },
  10: { epic: 4 },
};
function potionsAtLevel(f, tier) {
  const row = POTIONS_BY_LEVEL[intOrNull(f.level)];
  return row === undefined ? '' : (row[tier] || 0);
}
// A typo like "99" is capped rather than drawing a hundred boxes.
function potionStock(tier) {
  const n = intOrNull(state.fields['potions_' + tier]);
  if (n === null || n < 0) return 0;
  return Math.min(n, 20);
}
function potionPrefix(tier) { return 'potion_' + tier + '_'; }
// Unspent potions of one tier.
function potionsLeft(tier) {
  const stock = potionStock(tier);
  return stock - spentCount(potionPrefix(tier), stock);
}
// Two numbers and nothing else — the row has to fit beside the magic items.
function potionEffect(t) {
  return '+' + t.bonus + ' · ' + (t.cap === null ? 'no cap' : 'max ' + t.cap);
}
// The long form, for a tooltip.
function potionTitle(t) {
  return t.label + ' healing potion — heal a recovery +' + t.bonus + ' hp'
       + (t.cap === null ? '' : ', to a maximum of ' + t.cap)
       + '. Drinking is a standard action and spends a recovery too.';
}
// "1 adventurer, 2 champion" — the restocked allocation, for the heal-up log.
function potionSummary() {
  return POTION_TIERS
    .map(t => { const n = potionStock(t.key); return n ? n + ' ' + t.key : null; })
    .filter(Boolean).join(', ');
}

// ── ARMOR ─────────────────────────────────────────────────────────────
// Each class has its own armor table, carried in its module as `armor` — one
// entry per printed row. See classes/_template.js for the shape.
//
// The Shield box stays hand-typed — a magic shield is worth more than the
// table's +1 — so the shield row contributes its penalty and a placeholder,
// not a value. `atk` and `default` may each be a function of the fields, for
// a rule that depends on the character (the ranger's shield, the cleric's).
//
// Without a table — no class picked, or its file missing — Base AC stays
// blank and hand-typed, as max HP and recovery dice do.
const ARMOR_ROWS = [
  { key: 'none',  label: 'None' },
  { key: 'light', label: 'Light' },
  { key: 'heavy', label: 'Heavy' },
];
const ARMOR_KEYS = ARMOR_ROWS.map(r => r.key);

function armorTable(f) {
  const ci = getClassInfo(f.class);
  return (ci && ci.armor) || null;
}
function armorValue(v, f) { return classValue(v, f) || 0; }
// Which row the dropdown starts on: the class's heaviest penalty-free
// armor. '' when the class is unknown, which leaves the field blank.
function armorDefaultRow(f) {
  const t = armorTable(f);
  if (!t) return '';
  const row = typeof t.default === 'function' ? t.default(f) : t.default;
  return ARMOR_KEYS.includes(row) ? row : '';
}
function baseAcCalc(f) {
  const t = armorTable(f);
  const row = t && t[f.armor_type];
  return row && row.ac != null ? row.ac : '';
}

// AC = base + shield + misc + the middle of Con/Dex/Wis + level. Base AC is
// itself derived and lockable, so a player in something the table doesn't
// cover locks that one box and the rest of the sum still works.
function acCalc(f) {
  const base = intOrNull(f.base_ac);
  if (base === null) return '';
  return base + intOrZero(f.shield) + intOrZero(f.ac_misc)
       + middleOf(f, 'ac').mod + intOrZero(f.level) + bonusTotal('ac');
}

// The class's armor table as tooltip text, so picking armor doesn't send
// anyone to the book. Pipe-separated rather than space-padded: a native
// tooltip renders in a proportional font, where padding lines nothing up.
const ARMOR_TIP_LEAD =
  "Your class's armor table sets Base AC from this, and any attack penalty it carries";

function armorTableTooltip(f) {
  const t = armorTable(f);
  if (!t) return ARMOR_TIP_LEAD + '.\n' + HINT_NEEDS_CLASS;
  // The shield rides along at the bottom: it isn't one of the choices in
  // this dropdown, but it's the rest of the same table.
  const rows = ARMOR_ROWS.concat(t.shield ? [{ key: 'shield', label: 'Shield' }] : []);
  const lines = rows.filter(r => t[r.key]).map(r => {
    const row = t[r.key];
    // The shield's `ac` is a bonus on top; the armor rows' is the Base AC.
    const ac = row.ac == null ? '—' : (r.key === 'shield' ? signed(row.ac) : row.ac);
    const pen = armorValue(row.atk, f);
    return [r.label, ac, pen ? signed(pen) : '—'].join(' | ');
  });
  return ARMOR_TIP_LEAD + '.\n\n'
       + 'ARMOR TYPE | BASE AC | ATK PENALTY\n' + lines.join('\n');
}

// Talents undo these penalties often enough, and in ways too varied to
// encode, that one switch turns the whole thing off.
const ARMOR_NO_PENALTY = 'armor_no_penalty';
function armorPenaltyWaived() { return !!state.checkboxes[ARMOR_NO_PENALTY]; }

function armorAtkPenalty(f) {
  if (armorPenaltyWaived()) return 0;
  const t = armorTable(f);
  if (!t) return 0;
  const worn = t[f.armor_type];
  let pen = worn ? armorValue(worn.atk, f) : 0;
  // A shield you aren't carrying costs nothing; any value in the box means
  // you are carrying one.
  if (t.shield && intOrZero(f.shield) !== 0) pen += armorValue(t.shield.atk, f);
  return pen;
}
// Whether this class can be penalised at all. Fighters and paladins can't,
// so they never see the switch that turns penalties off.
function armorHasPenalties(f) {
  const t = armorTable(f);
  if (!t) return false;
  return ARMOR_KEYS.concat('shield').some(k => t[k] && t[k].atk !== undefined);
}

// ── BASIC ATTACKS ─────────────────────────────────────────────────────
// Every class's basic attack is the same shape in 13A 2e — ability mod +
// level to hit, level × the weapon's die + a scaling ability mod on a hit.
// Only *which* ability differs, so a class module carries nothing but its
// deviations. There is no weapon table: a die is one keystroke and covers
// every weapon in the game.
//
// Which ability each half uses is itself a derived field, so the class fills
// the dropdown in and choosing locks it like typing over a number. That is
// why thrown weapons adding Strength damage need no special case anywhere.
const ABILITIES = [
  { key: 'str', label: 'Strength',     short: 'Str', mod: 'str_mod' },
  { key: 'dex', label: 'Dexterity',    short: 'Dex', mod: 'dex_mod' },
  { key: 'con', label: 'Constitution', short: 'Con', mod: 'con_mod' },
  { key: 'wis', label: 'Wisdom',       short: 'Wis', mod: 'wis_mod' },
  { key: 'int', label: 'Intelligence', short: 'Int', mod: 'int_mod' },
  { key: 'cha', label: 'Charisma',     short: 'Cha', mod: 'cha_mod' },
];
const ABILITY_BY_KEY = Object.fromEntries(ABILITIES.map(a => [a.key, a]));
const ABILITY_BY_MOD = Object.fromEntries(ABILITIES.map(a => [a.mod, a]));
const ABILITY_MOD_FIELDS = ABILITIES.map(a => a.mod);

function ability(key) { return ABILITY_BY_KEY[key] || ABILITY_BY_KEY.str; }
function abilityShort(key) { return ability(key).short; }
// One term per thing being added, its contribution in brackets: "Base (10) +
// Str (+4)" can't be misread the way "base 10 + Str +4" can, where the sign
// looks like a fourth thing to add.
function calcTerm(label, value) { return label + ' (' + value + ')'; }

// What a working-tooltip says while its field is still blank. A blank
// derived field is waiting on something; these name what.
const HINT_NEEDS_CLASS = 'Auto-calculated once you pick a class';
const HINT_NEEDS_LEVEL = 'Auto-calculated once you set your level';

// Same, addressed by the mod field a defense reads rather than by key.
function abilityShortByMod(modField) {
  const a = ABILITY_BY_MOD[modField];
  return a ? a.short : modField;
}
// The mod an attack half is currently using. Unknown key → Strength, which
// is what an empty dropdown would mean anyway.
function abilityModValue(f, key) { return intOrZero(f[ability(key).mod]); }

// "d8", "1d8" and "8" all mean one d8. A count is only honoured when spelled
// with a `d` ("2d6"), so "10" reads as a d10 rather than ten of something.
function parseWeaponDie(str) {
  if (!str) return null;
  const m = String(str).replace(/\s+/g, '').match(/^(?:(\d+)d|d?)(\d+)$/i);
  if (!m) return null;
  const count = m[1] ? +m[1] : 1;
  const sides = +m[2];
  return (count > 0 && sides > 0) ? { count, sides } : null;
}

// Everything a class leaves unstated falls back to these, which are also
// what a sheet with no class file at all uses.
const ATTACK_DEFAULTS = {
  melee:  { ability: 'str' },
  ranged: { ability: 'dex' },
};
function attackInfo(f, kind) {
  const ci = getClassInfo(f.class);
  const spec = ci && ci.attacks && ci.attacks[kind];
  const info = Object.assign({}, ATTACK_DEFAULTS[kind], spec || {});
  if (kind === 'melee' && ci && ci.meleeStyle) info.ability = meleeStyle(f);
  return info;
}

// Attack bonus: ability mod + level + whatever the player added. Blank
// until there's a level, which leaves the field hand-typed as before.
function attackBonusCalc(f, kind) {
  const lvl = intOrNull(f.level);
  if (lvl === null) return '';
  return signed(abilityModValue(f, f[kind + '_atk_ability'])
              + lvl + intOrZero(f[kind + '_atk_misc']) + armorAtkPenalty(f));
}

// Hit damage: level × the weapon die, + the scaled ability mod. Blank
// until both a level and a die are known — the sheet has nothing to say
// about damage before then, so the field stays blank and editable.
function attackDamageCalc(f, kind) {
  const lvl = intOrNull(f.level);
  const die = parseWeaponDie(f[kind + '_weapon_die']);
  if (lvl === null || lvl < 1 || die === null) return '';
  const s = modScaling(lvl);
  const bonus = abilityModValue(f, f[kind + '_dmg_ability']) * s.mult
              + s.flat + intOrZero(f[kind + '_dmg_misc']);
  return (die.count * lvl) + 'd' + die.sides + (bonus === 0 ? '' : signed(bonus));
}

// The sum in words, for the field's tooltip: a number like "5d8+21" should
// never be a mystery, least of all the flat +5 that arrives at 8th level.
function attackWorking(f, kind, half) {
  const lvl = intOrNull(f.level);
  // MOD_SCALING stops at 1st level, so modScaling() below returns undefined
  // for a level of 0 or less — the same floor attackDamageCalc uses. Without
  // it, a level typed as 0 threw out of recomputeDerived() and took the
  // autosave with it.
  if (lvl === null || lvl < 1) return 'Auto-calculated once you set your level';
  const abKey = f[kind + '_' + half + '_ability'];
  const mod = abilityModValue(f, abKey);
  const misc = intOrZero(f[kind + '_' + half + '_misc']);
  const parts = [];
  if (half === 'atk') {
    parts.push(calcTerm(abilityShort(abKey), signed(mod)), calcTerm('Level', lvl));
  } else {
    const die = parseWeaponDie(f[kind + '_weapon_die']);
    if (!die) return 'Auto-calculated once you set the weapon damage die';
    const s = modScaling(lvl);
    parts.push(calcTerm('Weapon',
      lvl + ' × ' + (die.count > 1 ? die.count : '') + 'd' + die.sides));
    parts.push(calcTerm(abilityShort(abKey),
      signed(mod) + (s.mult > 1 ? ' × ' + s.mult : '')));
    if (s.flat) parts.push(calcTerm('Epic', signed(s.flat)));
  }
  if (misc) parts.push(calcTerm('Misc', signed(misc)));
  if (half === 'atk') {
    const armor = armorAtkPenalty(f);
    if (armor) parts.push(calcTerm('Armor', signed(armor)));
  }
  return parts.join(' + ');
}

function bonusTerms(key) {
  return bonusesOf(key).filter(b => intOrZero(b.value))
    .map(b => calcTerm(bonusLabel(b), signed(intOrZero(b.value))));
}

function abilityWorking(f, key) {
  const modField = ability(key).mod;
  const score = intOrNull(f[key + '_score']);
  if (score === null) return 'Auto-calculated once the score is known';
  return [calcTerm('Base', score - bonusTotal(key)), ...bonusTerms(key)].join(' + ')
       + '\nModifier ' + f[modField] + (state.locks[modField] ? ' (set by hand)' : '');
}

// Naming which of the three mods came out in the middle is the point of this
// one: it is the part of 13A's defense rule people misremember.
function defenseWorking(f, key) {
  const lvl = intOrZero(f.level);
  if (key === 'initiative') {
    if (intOrNull(f.dex_mod) === null && intOrNull(f.level) === null) return HINT_NEEDS_LEVEL;
    return calcTerm('Dex', signed(intOrZero(f.dex_mod))) + ' + ' + calcTerm('Level', lvl);
  }

  let base;
  if (key === 'ac') {
    base = intOrNull(f.base_ac);
    if (base === null) return 'Auto-calculated once Base AC is known';
  } else {
    const ci = getClassInfo(f.class);
    if (!ci || !ci.defenses) return HINT_NEEDS_CLASS;
    if (intOrNull(f.level) === null
        && !defenseMods(f, key).some(k => intOrNull(f[k]) !== null)) return HINT_NEEDS_LEVEL;
    base = ci.defenses[key];
  }

  const mid = middleOf(f, key);
  const short = abilityShortByMod(mid.key);
  const parts = [
    calcTerm('Base', base),
    calcTerm(short, signed(mid.mod)),
    calcTerm('Level', lvl),
  ];
  if (key === 'ac') {
    const shield = intOrZero(f.shield);
    const misc = intOrZero(f.ac_misc);
    if (shield) parts.push(calcTerm('Shield', signed(shield)));
    if (misc) parts.push(calcTerm('Misc', signed(misc)));
  }
  parts.push(...bonusTerms(key));
  // On its own line: it is the one part of the tooltip that isn't a term in
  // the sum, and in brackets it would read as part of the arithmetic.
  return parts.join(' + ') + '\n'
       + short + ' is the middle of ' + defenseMods(f, key).map(abilityShortByMod).join('/');
}

// Max HP is the one number where the order of operations is easy to get
// wrong — the Con mod joins the class base *before* the level multiplier —
// so the brackets there are doing real work rather than just holding a value.
function hpWorking(f, key) {
  if (key === 'max_hp') {
    const ci = getClassInfo(f.class);
    if (!ci || ci.baseHp == null) return HINT_NEEDS_CLASS;
    const lvl = intOrNull(f.level);
    const mult = HP_LEVEL_MULT[lvl];
    if (mult === undefined) return HINT_NEEDS_LEVEL;
    return '(' + calcTerm('Base', ci.baseHp)
         + ' + ' + calcTerm('Con', signed(hpConMod(f, ci)))
         + ') × ' + calcTerm('Level ' + lvl + ' multiplier', mult);
  }

  if (key === 'staggered' || key === 'dead') {
    const hp = intOrNull(f.max_hp);
    if (hp === null) return 'Auto-calculated once Max HP is known';
    return calcTerm('Max HP', hp) + ' ÷ 2, rounded down'
         + (key === 'dead' ? ', below zero' : '');
  }

  // recovery_dice. The die is read back out of the expression rather than
  // from the class: two classes choose theirs, and the tooltip has to
  // describe whichever one produced the value.
  const lvl = intOrNull(f.level);
  if (lvl === null || lvl < 1 || lvl > 10) return HINT_NEEDS_LEVEL;
  const ci = getClassInfo(f.class);
  const parsed = parseRecoveryDice(f.recovery_dice);
  const sides = parsed ? parsed.sides : (ci ? classValue(ci.recoveryDie, f) : null);
  if (sides == null) return HINT_NEEDS_CLASS;
  const sc = modScaling(lvl);
  const parts = [
    calcTerm('Dice', lvl + ' × d' + sides),
    calcTerm('Con', signed(intOrZero(f.con_mod)) + (sc.mult > 1 ? ' × ' + sc.mult : '')),
  ];
  if (sc.flat) parts.push(calcTerm('Epic', signed(sc.flat)));
  return parts.join(' + ');
}

function updateHpHints() {
  ['max_hp', 'staggered', 'dead', 'recovery_dice'].forEach(key => {
    const box = document.querySelector(`[data-field="${key}"]`);
    if (box) box.title = hpWorking(state.fields, key);
  });
}

function updateDefenseHints() {
  ['ac', 'pd', 'md', 'initiative'].forEach(key => {
    const box = document.querySelector(`[data-field="${key}"]`);
    if (box) box.title = defenseWorking(state.fields, key);
  });
}

function updateAbilityHints() {
  ABILITIES.forEach(({ key, mod }) => {
    const title = abilityWorking(state.fields, key);
    [mod, key + '_score'].forEach(field => {
      const box = document.querySelector(`[data-field="${field}"]`);
      if (box) box.title = title;
    });
  });
}

function updateBonusHints() {
  updateDefenseHints();
  updateAbilityHints();
  document.querySelectorAll('[data-bonus]').forEach(btn => {
    btn.classList.toggle('has-bonus', bonusesOf(btn.dataset.bonus).length > 0);
  });
  updateBonusDialogWorking();
}

// ── BONUS POPUP ──
let _bonusKey = null;

function openBonusDialog(key) {
  const dlg = document.getElementById('bonus-dialog');
  if (!dlg) return;
  _bonusKey = key;
  document.getElementById('bonus-dialog-title').textContent = BONUS_TARGETS[key].name + ' Bonuses';
  renderBonusDialog();
  if (!dlg.open) dlg.showModal();
}

function renderBonusDialog() {
  const body = document.getElementById('bonus-dialog-body');
  const key = _bonusKey;
  if (!body || !key) return;
  body.innerHTML = '';
  bonusesOf(key).forEach(b => body.appendChild(buildBonusRow(key, b)));
  body.append(
    el('button', { class: 'add-row-btn', type: 'button', onclick: () => addBonus(key) }, '+ Add Bonus'),
    el('div', { class: 'note bonus-working', id: 'bonus-working' })
  );
  updateBonusDialogWorking();
}

function buildBonusRow(key, b) {
  const source = el('input', {
    class: 'field-inline bonus-source', value: b.source || '',
    placeholder: bonusType(b).hint, 'aria-label': 'Source',
    oninput: e => { b.source = e.target.value; updateBonusHints(); },
  });
  const type = el('select', {
    class: 'field-inline', 'aria-label': 'Bonus type',
    onchange: e => {
      b.type = e.target.value;
      source.placeholder = bonusType(b).hint;
      updateBonusHints();
      saveNow();
    },
  }, Object.entries(BONUS_TYPES).map(([k, t]) => el('option', { value: k }, t.label)));
  type.value = BONUS_TYPES[b.type] ? b.type : 'other';
  const value = el('input', {
    class: 'field-inline field-sm bonus-value', value: b.value || '', placeholder: '+1',
    'aria-label': 'Bonus',
    oninput: e => { changeBonuses(key, () => { b.value = e.target.value; }); recomputeDerived(); },
  });
  return el('div', { class: 'bonus-row' },
    type, value, source,
    el('button', {
      class: 'remove-btn', type: 'button', title: 'Remove', 'aria-label': 'Remove bonus',
      onclick: () => removeBonus(key, b),
    }, '×')
  );
}

function addBonus(key) {
  const { name, store } = BONUS_TARGETS[key];
  if (!state[store][key]) state[store][key] = [];
  state[store][key].push({ type: 'magic', value: '', source: '' });
  logAction(name + ' bonus', 'added');
  renderBonusDialog();
  recomputeDerived();
  saveNow();
  const values = document.querySelectorAll('#bonus-dialog-body .bonus-value');
  if (values.length) values[values.length - 1].focus();
}

function removeBonus(key, b) {
  const list = bonusesOf(key);
  const i = list.indexOf(b);
  if (i < 0) return;
  changeBonuses(key, () => list.splice(i, 1));
  const v = intOrZero(b.value);
  logAction(BONUS_TARGETS[key].name + ' bonus', 'removed ' + bonusLabel(b) + (v ? ' ' + signed(v) : ''));
  renderBonusDialog();
  recomputeDerived();
  saveNow();
}

// The sum as it now stands, so a row's effect shows without closing the
// popup. A locked field ignores the list, and says so.
function updateBonusDialogWorking() {
  const box = document.getElementById('bonus-working');
  const key = _bonusKey;
  if (!box || !key) return;
  const { name, store } = BONUS_TARGETS[key];
  const isAbility = store === 'abilityBonuses';
  if (!isAbility && state.locks[key]) {
    box.textContent = name + ' is set by hand — unlock it to add these bonuses.';
    return;
  }
  const val = state.fields[isAbility ? key + '_score' : key];
  const working = (isAbility ? abilityWorking : defenseWorking)(state.fields, key);
  box.textContent = (val ? name + ' ' + val + ' = ' : '') + working;
}

function closeBonusDialog() {
  const dlg = document.getElementById('bonus-dialog');
  _bonusKey = null;
  if (dlg && dlg.open) dlg.close();
  document.getElementById('bonus-dialog-body').innerHTML = '';
}

function wireBonusDialog() {
  const dlg = document.getElementById('bonus-dialog');
  if (!dlg) return;
  document.querySelectorAll('[data-bonus]').forEach(btn => {
    btn.addEventListener('click', () => openBonusDialog(btn.dataset.bonus));
  });
  document.getElementById('bonus-dialog-close').addEventListener('click', closeBonusDialog);
  dlg.addEventListener('close', () => { if (_bonusKey) closeBonusDialog(); });
  dlg.addEventListener('click', e => { if (e.target === dlg) closeBonusDialog(); });
}

// Everything on the attack cards that isn't a field value: the working
// tooltips and the thrown-weapon note.
function updateAttackHints() {
  ['melee', 'ranged'].forEach(kind => {
    const info = attackInfo(state.fields, kind);
    const note = document.querySelector(`[data-attack-note="${kind}"]`);
    if (note) note.textContent = info.note || '';
    const dmg = document.querySelector(`[data-field="${kind}_damage"]`);
    if (dmg) dmg.title = attackWorking(state.fields, kind, 'dmg');
    document.querySelectorAll(`[data-attack-bonus="${kind}"]`).forEach(box => {
      box.title = attackWorking(state.fields, kind, 'atk');
    });
  });
}

// Runs before any state is applied, so the option a saved sheet names
// already exists.
function populateAbilityOptions() {
  document.querySelectorAll('select[data-field$="_ability"]').forEach(sel => {
    ABILITIES.forEach(a => sel.appendChild(el('option', { value: a.key }, a.label)));
  });
}

function populateArmorOptions() {
  const sel = document.querySelector('select[data-field="armor_type"]');
  if (!sel) return;
  ARMOR_ROWS.forEach(r => sel.appendChild(el('option', { value: r.key }, r.label)));
}

// The switch only exists for a class that can be penalised, and the Shield
// box hints at what the table says a plain shield is worth.
function updateArmorUi() {
  const sel = document.querySelector('select[data-field="armor_type"]');
  if (sel) sel.title = armorTableTooltip(state.fields);
  const sw = document.getElementById('armor-no-penalty');
  if (sw) {
    const show = armorHasPenalties(state.fields);
    sw.hidden = !show;
    sw.classList.toggle('on', show && armorPenaltyWaived());
    sw.setAttribute('aria-checked', show && armorPenaltyWaived() ? 'true' : 'false');
  }
  const shield = document.querySelector('[data-field="shield"]');
  if (shield) {
    const t = armorTable(state.fields);
    const hint = t && t.shield && t.shield.ac != null ? t.shield.ac : null;
    shield.placeholder = hint === null ? '' : signed(hint);
  }
}

function toggleArmorPenalty() {
  if (armorPenaltyWaived()) delete state.checkboxes[ARMOR_NO_PENALTY];
  else state.checkboxes[ARMOR_NO_PENALTY] = true;
  logAction('Armor attack penalty', armorPenaltyWaived() ? 'ignored' : 'applied');
  recomputeDerived();
  saveNow();
}

// Order matters: dependents come after their sources so one pass resolves
// chains like dex_score → dex_mod → initiative. `sources` lists the fields
// each calc reads, so keep it in sync with `calc` — that's the contract. The
// gate is coarse: an edit to a field in *any* entry's sources recomputes the
// whole table, and one in none (typing in `notes`) recomputes nothing. So a
// missing source only goes stale when no other entry lists that field — which
// is exactly the case nobody notices until it bites.
const DERIVED_FIELDS = {
  str_mod:      { sources: ['str_score'], calc: f => abilityMod(f.str_score) },
  dex_mod:      { sources: ['dex_score'], calc: f => abilityMod(f.dex_score) },
  con_mod:      { sources: ['con_score'], calc: f => abilityMod(f.con_score) },
  wis_mod:      { sources: ['wis_score'], calc: f => abilityMod(f.wis_score) },
  int_mod:      { sources: ['int_score'], calc: f => abilityMod(f.int_score) },
  cha_mod:      { sources: ['cha_score'], calc: f => abilityMod(f.cha_score) },
  initiative:   { sources: ['dex_mod', 'level'], calc: f => {
    const dex = intOrNull(f.dex_mod);
    const lvl = intOrNull(f.level);
    if (dex === null && lvl === null) return '';
    return signed(intOrZero(f.dex_mod) + intOrZero(f.level));
  }},
  // Per-class base from CLASS_INFO. Defined before staggered/dead so they
  // resolve off the fresh max_hp in the same recompute pass.
  max_hp:       { sources: ['class', 'level', 'con_mod'], calc: f => maxHpCalc(f) },
  staggered:    { sources: ['max_hp'], calc: f => {
    const hp = intOrNull(f.max_hp);
    return hp === null ? '' : Math.floor(hp / 2);
  }},
  dead:         { sources: ['max_hp'], calc: f => {
    const hp = intOrNull(f.max_hp);
    return hp === null ? '' : -Math.floor(hp / 2);
  }},
  // Before recovery_avg, so the average sees the fresh expression.
  recovery_dice: { sources: ['class', 'level', 'con_mod', 'str_score', 'melee_style'], calc: f => recoveryDiceCalc(f) },
  recovery_avg: { sources: ['recovery_dice'], calc: f => diceAvg(f.recovery_dice) },
  max_recoveries: { sources: ['class', 'str_score', 'melee_style'], calc: maxRecoveriesCalc },
  // ── Armor ──
  // Before the attack entries below: the penalty for what you're wearing is
  // part of every attack bonus on the sheet.
  armor_type: { sources: ['class'], calc: armorDefaultRow },
  base_ac:    { sources: ['class', 'armor_type'], calc: baseAcCalc },

  // ── Basic attacks ──
  // The ability dropdowns come first: everything below reads them, and the
  // damage half mirrors the attack half until the player says otherwise —
  // which is the thrown weapon that hits with Dex and hurts with Str.
  melee_atk_ability:  { sources: ['class', 'melee_style'], calc: f => attackInfo(f, 'melee').ability },
  melee_dmg_ability:  { sources: ['class', 'melee_atk_ability'],
                        calc: f => attackInfo(f, 'melee').dmgAbility || f.melee_atk_ability || '' },
  ranged_atk_ability: { sources: ['class'], calc: f => attackInfo(f, 'ranged').ability },
  ranged_dmg_ability: { sources: ['class', 'ranged_atk_ability'],
                        calc: f => attackInfo(f, 'ranged').dmgAbility || f.ranged_atk_ability || '' },
  // Attack bonuses. Near and far are the same sum — the rules add no
  // distance penalty — but stay separate fields, so a weapon that can't
  // reach far away is locked to a "—" without touching the other.
  melee_vs_ac: { sources: ['level', 'melee_atk_ability', 'melee_atk_misc', ...ABILITY_MOD_FIELDS],
                 calc: f => attackBonusCalc(f, 'melee') },
  ranged_vs_ac_near: { sources: ['level', 'ranged_atk_ability', 'ranged_atk_misc', ...ABILITY_MOD_FIELDS],
                       calc: f => attackBonusCalc(f, 'ranged') },
  ranged_vs_ac_far:  { sources: ['level', 'ranged_atk_ability', 'ranged_atk_misc', ...ABILITY_MOD_FIELDS],
                       calc: f => attackBonusCalc(f, 'ranged') },
  // Hit damage, before the averages below so they see the fresh expression.
  melee_damage:  { sources: ['level', 'melee_weapon_die', 'melee_dmg_ability', 'melee_dmg_misc', ...ABILITY_MOD_FIELDS],
                   calc: f => attackDamageCalc(f, 'melee') },
  ranged_damage: { sources: ['level', 'ranged_weapon_die', 'ranged_dmg_ability', 'ranged_dmg_misc', ...ABILITY_MOD_FIELDS],
                   calc: f => attackDamageCalc(f, 'ranged') },
  // Average weapon damage from the hit-damage formula (e.g. "1d8+4" → 8).
  melee_avg:    { sources: ['melee_damage'],  calc: f => diceAvg(f.melee_damage) },
  ranged_avg:   { sources: ['ranged_damage'], calc: f => diceAvg(f.ranged_damage) },
  // 13A 2e: a basic *melee* attack misses for damage equal to your level.
  // A missed *ranged* attack usually does nothing at all — the classes
  // where it does say so with `attacks.ranged.missDamage`.
  melee_miss:   { sources: ['level'], calc: levelValue },
  ranged_miss:  { sources: ['class', 'level'],
                  calc: f => attackInfo(f, 'ranged').missDamage ? levelValue(f) : '' },
  // AC is the one defense that comes off the gear row rather than a flat
  // class number — see acCalc. PD and MD take their base from the class
  // module. The *_mod sources are themselves derived, but are defined above
  // and so already fresh here.
  ac: { sources: ['base_ac', 'shield', 'ac_misc', 'level', 'con_mod', 'dex_mod', 'wis_mod'],
        calc: acCalc },
  pd: { sources: ['class', 'level', 'str_mod', 'con_mod', 'dex_mod'],
        calc: f => defenseCalc(f, 'pd') },
  md: { sources: ['class', 'level', 'int_mod', 'wis_mod', 'cha_mod'],
        calc: f => defenseCalc(f, 'md') },
  // 13A 2e: attunement limit equals character level.
  max_magic: { sources: ['level'], calc: levelValue },
  // Healing potions, one entry per tier so that overriding the tier you
  // bought a potion of leaves the other two tracking your level.
  potions_adventurer: { sources: ['level'], calc: f => potionsAtLevel(f, 'adventurer') },
  potions_champion:   { sources: ['level'], calc: f => potionsAtLevel(f, 'champion') },
  potions_epic:       { sources: ['level'], calc: f => potionsAtLevel(f, 'epic') },
};
// The *active* derived set: DERIVED_FIELDS plus the current class module's
// (see refreshDerivedIndex). Everything downstream reads these, so a class
// field behaves exactly like a built-in one.
let DERIVED = DERIVED_FIELDS;
let DERIVED_KEYS = Object.keys(DERIVED);
let DERIVED_SOURCES = new Set(Object.values(DERIVED).flatMap(d => d.sources));

// Class entries are merged *after* the base ones, so a class calc can read
// a base derived value that resolves earlier in the same recompute pass.
function refreshDerivedIndex() {
  const mod = activeClassModule();
  DERIVED = (mod && mod.derived) ? Object.assign({}, DERIVED_FIELDS, mod.derived) : DERIVED_FIELDS;
  DERIVED_KEYS = Object.keys(DERIVED);
  DERIVED_SOURCES = new Set(Object.values(DERIVED).flatMap(d => d.sources));
}

function recomputeDerived() {
  DERIVED_KEYS.forEach(key => {
    if (state.locks[key]) return;
    const newVal = String(DERIVED[key].calc(state.fields));
    state.fields[key] = newVal;
    const el = document.querySelector(`[data-field="${key}"]`);
    if (el && el.value !== newVal) el.value = newVal;
  });
  updateTierBadge();
  updateHpState();
  renderRecoveries();
  renderPotions();
  updateMeleeStyleNote();
  updateAttackHints();
  updateBonusHints();
  updateHpHints();
  updateArmorUi();
}

// Display-only tier label next to the character name.
// 13A 2e tiers: 1–4 Adventurer, 5–7 Champion, 8+ Epic. Ordered high → low
// so the first matching `min` wins on `.find()`.
const TIERS = [
  { min: 8, label: 'Epic',       icon: '👑' },
  { min: 5, label: 'Champion',   icon: '⚔' },
  { min: 1, label: 'Adventurer', icon: '🗡' },
];
function updateTierBadge() {
  const badge = document.getElementById('tier-badge');
  if (!badge) return;
  badge.innerHTML = '';
  const lvl = parseInt(state.fields.level, 10);
  if (isNaN(lvl)) return;
  const tier = TIERS.find(t => lvl >= t.min);
  if (!tier) return;
  badge.append(
    el('span', { class: 'tier-badge-icon', 'aria-hidden': 'true' }, tier.icon),
    el('span', {}, tier.label)
  );
}

// The padlock itself is drawn in CSS off `.locked`; the state is the class.
function setLockVisual(toggleEl, locked) {
  toggleEl.classList.toggle('locked', locked);
  toggleEl.setAttribute('aria-checked', locked ? 'true' : 'false');
  toggleEl.title = locked
    ? 'Manually set — click to use the auto-calculated value'
    : 'Auto-calculated — typing or clicking here locks it';
}

function initLocks() {
  DERIVED_KEYS.forEach(key => {
    const input = document.querySelector(`[data-field="${key}"]`);
    if (!input || input.parentNode.classList.contains('has-lock')) return;
    const wrap = document.createElement('span');
    wrap.className = 'has-lock';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const toggle = document.createElement('span');
    toggle.className = 'lock-toggle';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('tabindex', '0');
    toggle.setAttribute('aria-label', `Lock ${key.replace(/_/g, ' ')} to manual value`);
    wrap.appendChild(toggle);
    setLockVisual(toggle, !!state.locks[key]);
    // A click must not put focus *into* the padlock. Nothing draws a ring for
    // it — the field's outline belongs to the input — but `:focus-within`
    // still counts it, which left the reveal lit after the pointer had gone:
    // a padlock the player never focused and couldn't make fade. Cancelling
    // the mousedown default leaves focus where it was, so the only focus the
    // sheet has is the one it shows. Tab still reaches the toggle, and the
    // click fires either way.
    toggle.addEventListener('mousedown', e => e.preventDefault());
    toggle.addEventListener('click', () => {
      if (state.locks[key]) {
        delete state.locks[key];
        setLockVisual(toggle, false);
        recomputeDerived();
      } else {
        state.locks[key] = true;
        setLockVisual(toggle, true);
      }
      saveNow();
    });
    // Typing into a derived field auto-locks it — but only if the value
    // actually changed. Restoring a closed tab replays the browser's own form
    // state onto every input and fires `input` for each one, values identical;
    // taking those at face value locked the whole sheet on reopen. `state`
    // still holds the pre-edit value here: this listener is on the input, so
    // it runs before the delegated one that writes the field.
    input.addEventListener('input', () => {
      if (input.value === String(state.fields[key] || '')) return;
      if (!state.locks[key]) {
        state.locks[key] = true;
        setLockVisual(toggle, true);
        saveNow();
      }
    });
  });
}

// ── DISPLAY PREFERENCES ──
// Each preference is one body class the stylesheet reacts to, so switching it
// off changes nothing but CSS and switching it back needs no repair.
const PREF_SWITCHES = {
  animations: {
    id: 'pref-animations', bodyClass: 'no-anim',
    on: 'Animations on', off: 'Animations off',
  },
  diceRoller: {
    id: 'pref-dice-roller', bodyClass: 'no-dice',
    on: 'Dice roller on', off: 'Dice roller hidden',
  },
  battleHelper: {
    id: 'pref-battle-helper', bodyClass: 'no-battle-helper',
    on: 'Battle helper on', off: 'Battle helper off',
  },
};

// A missing or malformed `prefs` reads as all-on, so a sheet saved before
// these switches existed loads with the behaviour it was written with.
function normalizePrefs(s) {
  const p = (s && s.prefs && typeof s.prefs === 'object') ? s.prefs : {};
  s.prefs = {
    animations: p.animations !== false,
    diceRoller: p.diceRoller !== false,
    // The odd one out: opt-in rather than opt-out, so a sheet saved before
    // the panel existed doesn't load with something new covering its edge.
    battleHelper: p.battleHelper === true,
    // Only remembered alongside the module being on: an opt-in panel that
    // arrives as a bare 30px rail is one nobody finds, so the first switch-on
    // always arrives expanded.
    battleHelperOpen: p.battleHelper === true ? p.battleHelperOpen !== false : true,
    fixedLayout: p.fixedLayout === true,
    collapsed: (p.collapsed && typeof p.collapsed === 'object') ? p.collapsed : {},
    tray: normalizeTrayGeom(p.tray),
    // Closed unless it has been opened, which is how the markup ships — an
    // older save has no say in it either way.
    trayOpen: p.trayOpen === true,
  };
}

// Four finite numbers or nothing. Anything else reads as "never moved", which
// puts the tray back in its corner rather than somewhere unreachable.
function normalizeTrayGeom(t) {
  if (!t || typeof t !== 'object') return null;
  const g = {};
  for (const k of ['x', 'y', 'w', 'h']) {
    if (typeof t[k] !== 'number' || !isFinite(t[k])) return null;
    g[k] = Math.round(t[k]);
  }
  return g;
}

function applyPrefs() {
  if (!state.prefs) normalizePrefs(state);
  Object.entries(PREF_SWITCHES).forEach(([key, cfg]) => {
    const on = state.prefs[key] !== false;
    document.body.classList.toggle(cfg.bodyClass, !on);
    const sw = document.getElementById(cfg.id);
    if (!sw) return;
    sw.classList.toggle('on', on);
    sw.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  applyTrayOpen();
  renderBattleHelper();
  applyLayout();
}

// The panel's own open/collapsed state, kept apart from the switch that makes
// it exist at all. Never open while hidden.
function renderBattleHelper() {
  if (!state.prefs) normalizePrefs(state);
  const panel = document.getElementById('battle-helper');
  if (!panel) return;
  const on = state.prefs.battleHelper === true;
  const open = on && state.prefs.battleHelperOpen === true;
  panel.classList.toggle('collapsed', !open);
  const rail = document.getElementById('bh-rail');
  if (rail) rail.setAttribute('aria-expanded', open ? 'true' : 'false');
  const caret = document.getElementById('bh-caret');
  if (caret) caret.textContent = open ? '▸' : '◂';
  renderBattleHelperBody();
}

function toggleBattleHelper() {
  if (!state.prefs) normalizePrefs(state);
  state.prefs.battleHelperOpen = !state.prefs.battleHelperOpen;
  renderBattleHelper();
  saveNow();
}

// ── BATTLE HELPER CONTENTS ──────────────────────────────────────────
// The panel owns no state: every line is read back out of `state` and the
// body is rebuilt whole. That makes keeping it in step one call from
// saveNow() rather than a subscription per widget. It reports; the sheet edits.

// Source tag per ability list, so a row can be traced back to its section.
// The class-dependent list takes its noun from CLASS_ABILITY_SECTION.
const ABILITY_TAGS = {
  kinPowers: 'Kin', features: 'Feature', talents: 'Talent',
  powers: 'Power', spells: 'Spell', magicItems: 'Magic item',
};
function abilityTag(listKey) {
  if (listKey !== 'powers') return ABILITY_TAGS[listKey];
  const spec = CLASS_ABILITY_SECTION[currentClassKey()];
  return (spec && spec.list === 'powers') ? spec.noun : ABILITY_TAGS.powers;
}

// Only one of the two class-dependent lists is on the sheet at a time, so the
// panel shows exactly what applyAbilitySections() does.
function abilityListVisible(listKey) {
  if (listKey !== 'spells' && listKey !== 'powers') return true;
  const spec = CLASS_ABILITY_SECTION[currentClassKey()];
  return !!spec && spec.list === listKey;
}

// Unticked boxes on one ability row.
function unspentUses(item) {
  const total = usageUses(item);
  let left = 0;
  for (let u = 0; u < total; u++) if (!useLevel(item.used && item.used[u], 2)) left++;
  return left;
}

// Every per-battle / per-arc use still unspent, in sheet order. Unprepared
// spells and nameless rows are left out — one can't be cast, and the other
// would flicker into the list a character at a time as it was typed.
function availableAbilities() {
  const out = [];
  ABILITY_LISTS.forEach(key => {
    if (!abilityListVisible(key)) return;
    (state[key] || []).forEach((item, i) => {
      // An At-Will row has no tracker to read — it is simply always there —
      // so it lists unconditionally, under its own heading. A Passive row
      // isn't an action at all and never lists.
      const track = usageMode(item) === 'atwill' ? 'atwill' : usageTrack(item);
      if (!track) return;
      if (key === 'spells' && item.prepared === false) return;
      // A skill check or a bit of roleplay isn't something to reach for
      // mid-fight.
      if (isOutOfBattle(item)) return;
      const name = (item.name || '').trim();
      if (!name) return;
      // `list` + `index` is the handle click-to-reveal points back with.
      const row = { name, trigger: triggerMode(item), source: abilityTag(key), track,
                    list: key, index: i };
      if (track === 'atwill') {
        out.push(Object.assign(row, { left: 1 }));
        return;
      }
      // An unspent desperate box is one more use of the same ability, so it
      // adds to the count rather than taking a second line.
      const desperate = USAGE_MODES[usageMode(item)].desperate
        && !useLevel(item.desperate && item.desperate[0], 2);
      const left = unspentUses(item) + (desperate ? 1 : 0);
      if (left) out.push(Object.assign(row, { left, desperate }));
    });
  });
  return out;
}

// Tells "you have spent everything" apart from "you have marked nothing as
// tracked yet" — the two empty lists want opposite advice.
function hasTrackedAbilities() {
  return ABILITY_LISTS.some(key => abilityListVisible(key)
    && (state[key] || []).some(item => usageTrack(item) && usageUses(item) > 0));
}

// A class module's own trackers. The hook returns every tracker the class
// owns and the panel does the filtering, so a class never has to know the rule.
function classAbilities() {
  const mod = activeClassModule();
  if (!mod || typeof mod.battleHelper !== 'function') return [];
  let rows = [];
  try { rows = mod.battleHelper() || []; } catch (e) { console.warn('class hook battleHelper', e); }
  const key = currentClassKey();
  const source = key ? key[0].toUpperCase() + key.slice(1) : '';
  return rows
    .filter(r => r && r.name && TRACK_TYPES[r.track] && (r.left === undefined || r.left > 0))
    .map(r => ({ name: r.name, note: r.note, title: r.title, source,
                 target: r.target,
                 trigger: TRIGGERS[r.trigger] ? r.trigger : TRIGGER_DEFAULT,
                 track: r.track, left: r.left === undefined ? 1 : r.left }));
}

// Drinking one is a standard action off a per-arc stock — the same shape as
// everything else here. The row points back at the Healing Potions section.
function potionAbilities() {
  return POTION_TIERS.map(t => {
    const left = potionsLeft(t.key);
    if (!left) return null;
    // No `note`: at 290px wide, and one click from the section itself.
    return {
      name: t.label + ' potion',
      trigger: 'standard', track: 'arc', left,
      title: potionTitle(t),
      target: '[data-section="potions"]',
    };
  }).filter(Boolean);
}

// ── The blocks the panel draws ──
// Each folds away when its heading is clicked, remembered in collapsedMap() —
// the same store the sheet's own sections use, under a prefixed key.
//
// The fold is re-implemented rather than borrowed from
// refreshCollapsibleSections(), which is bound to the `.section` chrome a
// 290px overlay panel has no room for. The store and the caret are shared.
function bhSection(key, title, children) {
  const mapKey = 'bh-' + key;
  const collapsed = !!collapsedMap()[mapKey];
  const caret = el('span', { class: 'section-caret', 'aria-hidden': 'true' },
                   collapsed ? '▸' : '▾');
  // Space/Enter arrive via the global keydown handler.
  const head = el('div', {
    class: 'bh-head', role: 'button', tabindex: '0',
    'aria-expanded': collapsed ? 'false' : 'true',
    title: 'Click to fold this away',
  }, title, caret);
  const sec = el('div', { class: 'bh-section' + (collapsed ? ' collapsed' : '') },
                 head, children);
  head.addEventListener('click', () => {
    const now = !sec.classList.contains('collapsed');
    if (now) collapsedMap()[mapKey] = true; else delete collapsedMap()[mapKey];
    // saveNow() redraws the panel off the map just updated.
    saveNow();
  });
  return sec;
}


// The actions everyone has, whatever their class. Neither carries a tick box
// on purpose: a basic attack has nothing to spend, and rally is gated on a
// save rather than a count, so a tracker would misdescribe both.
const BH_UNIVERSAL = [
  { name: 'Basic attack', trigger: 'standard', track: 'atwill',
    target: '[data-section="attacks"]' },
  { name: 'Rally', note: 'again: quick save 11+', trigger: 'standard', track: 'battle',
    title: 'Rally — standard action, once per battle for free. To rally '
         + 'again in the same battle, spend a quick action on a normal save '
         + '(11+): succeed and you may rally with this turn’s standard '
         + 'action; fail and the quick action is lost, with no retry until '
         + 'next round. No limit beyond making those saves.' },
];

// In the order they read during a turn: what you can always do, then what you
// are spending down.
const BH_GROUPS = [
  { key: 'atwill', label: 'At-will'    },
  { key: 'battle', label: 'Per battle' },
  { key: 'recharge', label: 'Recharge' },
  { key: 'arc',    label: 'Per arc'    },
];

// The tag column means one thing on every row: what the action costs you.
// Provenance is a hover away. `note` is a short rules reminder on the row
// itself — see .bh-item.has-note.
function rowTrigger(r) { return TRIGGERS[r.trigger] ? r.trigger : TRIGGER_DEFAULT; }

// ── CLICK TO REVEAL ─────────────────────────────────────────────────
// A row that has somewhere to point at scrolls the sheet to it and outlines it
// for a moment. Targets are resolved on click, never at render time: the lists
// and panels are rebuilt whenever anything changes, so an element captured
// when the row was drawn would already have left the document.
const ABILITY_LIST_IDS = {
  kinPowers: 'kin-powers-list', features: 'features-list',
  talents: 'talents-list', powers: 'powers-list', spells: 'spells-list',
};
// Matches the breakpoint in sheet.css, by hand — a stylesheet's media
// queries can't be read back out. Below it the panel covers most of the
// sheet, so a jump would land on something still hidden behind it.
const BH_NARROW = '(max-width: 600px)';
// The same, for the fixed layout's breakpoint: narrower than this the open
// panel covers the last zone instead of sitting beside it.
const BH_FIXED_BESIDE = '(min-width: 1900px)';
// Matches the .bh-target fade in sheet.css, which holds the final,
// transparent frame until this fires. The two have to agree.
const BH_TARGET_MS = 1500;
let _bhTargetEls = [];
let _bhTargetTimer = 0;

// Deliberately doesn't resolve the target — that would put a DOM query in
// every row of every redraw, and a click that resolves to nothing is harmless.
function bhHasTarget(r) { return r.list !== undefined || !!r.target; }

// Every element the row is about: a selector matches all of them, not just
// the first, because one row can be about a pair — the barbarian's raging
// strike and throw are two cards and one choice. The sheet scrolls to the
// first; all of them light.
//
// renderPowerLike draws `.power-block`s straight from the state array in
// order, so an ability row's index is its block's index. That is the
// invariant the ability half rests on.
function bhTargetEls(r) {
  if (r.list !== undefined) {
    const list = document.getElementById(ABILITY_LIST_IDS[r.list]);
    const block = list && list.querySelectorAll('.power-block')[r.index];
    return block ? [block] : [];
  }
  return r.target ? [...document.querySelectorAll(r.target)] : [];
}

// Cleared on a timer rather than on animationend — see .bh-target in the
// stylesheet for why the animation can't be trusted to fire at all.
//
// The `void offsetWidth` is what makes clicking an already-lit row restart
// its fade. Removing a class and re-adding it in one task is invisible to the
// animation: the browser only compares computed style at the end of the task,
// sees `.bh-target` both times and lets the running fade finish. Reading a
// layout property between the two commits the removal.
function bhFlash(nodes) {
  clearTimeout(_bhTargetTimer);
  _bhTargetEls.forEach(n => n.classList.remove('bh-target'));
  _bhTargetEls = nodes;
  nodes.forEach(n => { void n.offsetWidth; n.classList.add('bh-target'); });
  _bhTargetTimer = setTimeout(() => {
    nodes.forEach(n => n.classList.remove('bh-target'));
    if (_bhTargetEls === nodes) _bhTargetEls = [];
  }, BH_TARGET_MS);
}

function bhReveal(r) {
  const nodes = bhTargetEls(r);
  // Drawn against a state that has since moved on. Nothing to point at.
  if (!nodes.length) return;
  const node = nodes[0];
  // scrollIntoView does nothing for a display:none element. Open it, and
  // leave it open — you asked to see what is in there.
  const section = node.closest('.section[data-section]');
  if (section && section.classList.contains('collapsed') && !_fixedActive) {
    setSectionCollapsed(section, false);
    saveNow();
  }
  // Collapsing doesn't reflow the sheet — the rail's strip is reserved either
  // way.
  const covered = window.matchMedia(BH_NARROW).matches
    || (_fixedActive && !window.matchMedia(BH_FIXED_BESIDE).matches);
  if (state.prefs.battleHelperOpen && covered) {
    state.prefs.battleHelperOpen = false;
    renderBattleHelper();
    saveNow();
  }
  const still = state.prefs.animations === false
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  node.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
  bhFlash(nodes);
}

function bhItem(r) {
  const trigger = TRIGGERS[rowTrigger(r)];
  // role=button is what makes this keyboard-operable.
  const linked = bhHasTarget(r);
  return el('div', { class: 'bh-item' + (r.note ? ' has-note' : '')
                            + (linked ? ' linked' : ''),
                     title: r.title || r.source || null,
                     role: linked ? 'button' : null,
                     tabindex: linked ? '0' : null,
                     onclick: linked ? () => bhReveal(r) : null },
    el('span', { class: 'bh-item-name' }, r.name,
      // Mid-fight, which of these costs a spell is worth seeing at a glance.
      // Same glyph the Spells section head wears. Decorative — the row's own
      // title already says "Spell".
      r.list === 'spells'
        ? el('span', { class: 'bh-item-mark', 'aria-hidden': 'true' }, '✦') : null),
    r.note ? el('span', { class: 'bh-item-note' }, r.note) : null,
    el('span', { class: 'bh-item-tag' }, trigger.short),
    r.desperate ? el('span', { class: 'bh-item-mark', title: 'Desperate use' }, '☠') : null,
    r.left > 1 ? el('span', { class: 'bh-item-count' }, '×' + r.left) : null
  );
}

function buildBhUses() {
  const rows = availableAbilities().concat(classAbilities(), potionAbilities());
  // Kept out of `rows` so they can't stand in for having any: an otherwise
  // empty list still gets the note telling you how to fill it.
  const listed = rows.concat(BH_UNIVERSAL);
  const sec = bhSection('uses', 'Ready to use', []);
  BH_GROUPS.forEach(group => {
    const items = listed.filter(r => r.track === group.key);
    if (!items.length) return;
    sec.appendChild(el('div', { class: 'bh-group' },
      trackAnnotation(group.key), el('span', {}, group.label)));
    // Inside a cadence, rows cluster by what they cost you, in the order
    // TRIGGERS is declared — so declaration order *is* reading order. No
    // headings: the tag column already names the trigger on every row.
    TRIGGER_KEYS.forEach(key => {
      const cluster = items.filter(r => rowTrigger(r) === key);
      if (!cluster.length) return;
      sec.appendChild(el('div', { class: 'bh-subgroup' }, cluster.map(bhItem)));
    });
  });
  if (!rows.length) {
    sec.appendChild(el('div', { class: 'note' }, hasTrackedAbilities()
      ? 'Everything is spent — take a rest.'
      : 'Abilities set to anything but Passive show up here.'));
  }
  return sec;
}

// Post-battle healing in the order you think about it: what you have to
// spend, then the healing the rules make you do, then the healing you'd like
// to. The last two are separate rows because one is a floor and the other a
// ceiling, and when you're staggered both are true at once.
function buildBhStatus() {
  const max = maxRecoveries();
  const left = max - spentCount('rec_', max);
  const sec = bhSection('status', 'After the battle', [
    el('div', { class: 'bh-stat' },
      el('span', { class: 'bh-stat-num' + (left ? '' : ' bh-spent') }, String(left)),
      el('span', { class: 'bh-stat-label' },
         (left === 1 ? 'recovery' : 'recoveries') + ' left'),
      el('span', { class: 'note' }, 'of ' + max))
  ]);
  sec.appendChild(bhStaggerNode());
  const toMax = bhToMaxNode();
  if (toMax) sec.appendChild(toMax);
  return sec;
}

// "about 2 recoveries at 13 avg" — the same estimate both healing rows want.
// Empty when the average isn't known, so the sentence just ends earlier.
function bhRecoveryEstimate(hp) {
  const avg = intOrNull(state.fields.recovery_avg);
  if (avg === null || avg <= 0) return '';
  return 'about ' + plural(Math.ceil(hp / avg), 'recovery', 'recoveries')
       + ' at ' + avg + ' avg';
}

// The floor: staggered at a quick rest, you must heal at least once. It needn't
// get you out of the staggered range.
function bhStaggerNode() {
  const cur = intOrNull(state.fields.current_hp);
  const stag = intOrNull(state.fields.staggered);
  if (cur === null || stag === null) {
    return el('div', { class: 'note' },
      'Fill in current HP and the staggered value to track this.');
  }
  // Healing from below zero starts at zero — see healBy().
  const need = stag + 1 - Math.max(0, cur);
  if (need <= 0) {
    return el('div', { class: 'bh-status ok' }, '✔ Not staggered — healing is optional');
  }
  const est = bhRecoveryEstimate(need);
  return el('div', { class: 'bh-status warn' },
    el('div', { class: 'bh-status-line' },
      (cur > 0 ? '⚠ Staggered' : '☠ Down') + ' — heal at least once'),
    el('div', { class: 'note' },
      'A recovery or a healing spell. ' + need + ' HP ends the stagger'
      + (est ? ' · ' + est : ''))
  );
}

// The ceiling: absent at full HP rather than saying so — nothing to decide.
function bhToMaxNode() {
  const cur = intOrNull(state.fields.current_hp);
  const maxHp = intOrNull(state.fields.max_hp);
  if (cur === null || maxHp === null) return null;
  const gap = maxHp - Math.max(0, cur);
  if (gap <= 0) return null;
  const est = bhRecoveryEstimate(gap);
  return el('div', { class: 'bh-status' },
    el('div', { class: 'bh-status-line' }, gap + ' HP from maximum'),
    est ? el('div', { class: 'note' }, est) : null
  );
}

// The one block that isn't read out of `state`. Built here rather than in the
// HTML because the panel body is rebuilt on every change, and static markup
// inside it would not survive the first redraw.
function buildBhTurn() {
  return bhSection('turn', 'Anatomy of a turn', [
    el('div', { class: 'bh-turn' },
      el('div', { class: 'note' }, el('b', {}, 'Start'), ' — rarely anything.'),
      el('div', { class: 'note' }, el('b', {}, 'Middle'),
         ' — 1 standard, 1 move and 1 quick action, in any order.'),
      el('div', { class: 'note' }, el('b', {}, 'End'), ' — in this order:'),
      el('ol', { class: 'note bh-turn-steps' },
        el('li', {}, 'Take any ongoing damage.'),
        el('li', {}, 'Save against ongoing damage and any other save-ends condition.'),
        el('li', {}, 'Effects you created that end this turn end now.')),
      el('div', { class: 'note' }, el('b', {}, 'Rest of round'),
         ' — 1 interrupt action, any time until your next turn starts.'))
  ]);
}

// Rebuilt whole, and only while on screen — reopening draws it fresh. The
// body is the scrolling element, so its position is carried across the
// rebuild: an autosave firing mid-scroll must not jump the player to the top.
function renderBattleHelperBody() {
  if (!state.prefs) normalizePrefs(state);
  const body = document.getElementById('bh-body');
  if (!body) return;
  if (state.prefs.battleHelper !== true || state.prefs.battleHelperOpen !== true) return;
  const scrollTop = body.scrollTop;
  body.innerHTML = '';
  // What you need mid-battle comes first; the other two are read once the
  // fighting stops, so they sit under the list rather than pushing it down.
  body.appendChild(buildBhUses());
  body.appendChild(buildBhStatus());
  body.appendChild(buildBhTurn());
  body.scrollTop = scrollTop;
}

// Toasted rather than logged — one of these switches hides the log.
function togglePref(key) {
  if (!state.prefs) normalizePrefs(state);
  state.prefs[key] = state.prefs[key] === false;
  applyPrefs();
  showToast(state.prefs[key] ? PREF_SWITCHES[key].on : PREF_SWITCHES[key].off);
  saveNow();
}

// ── FIXED LAYOUT ──
// Not a PREF_SWITCHES entry: it only applies while the window is big enough,
// and it moves sections rather than just restyling them. The pref is what the
// player asked for; the body class is what the window allows. The switch
// shows the latter, so it never reads "on" over a sheet that isn't.
// Below the full size the whole layout is scaled down to fit, as far as
// FIXED_MIN_ZOOM — any further and the smallest labels stop being legible.
// The minimum window is what that zoom can still hold: a 1366×768 laptop
// screen, less the taskbar and the browser's own bars.
const FIXED_FULL_W = 1600;
const FIXED_FULL_H = 850;
const FIXED_MIN_ZOOM = 0.8;
const FIXED_MIN_W = 1340;
const FIXED_MIN_H = 600;
let _fixedActive = false;
let _printing = false;

function fixedLayoutFits() {
  return window.innerWidth >= FIXED_MIN_W && window.innerHeight >= FIXED_MIN_H;
}
function fixedLayoutActive() { return _fixedActive; }
function fixedLayoutZoom() {
  const z = Math.min(1, window.innerWidth / FIXED_FULL_W, window.innerHeight / FIXED_FULL_H);
  return Math.max(FIXED_MIN_ZOOM, Math.floor(z * 100) / 100);
}

// Each section is moved whole and returned to a marker left where it was, so
// nothing is rebuilt and every input keeps its value, listeners and locks.
function zoneItem(key) {
  return document.querySelector(`.section[data-section="${key}"]`)
      || document.querySelector(`[data-class-slot="${key}"]`)
      || document.querySelector(`[data-section-group="${key}"]`);
}

function applyLayout() {
  if (!state.prefs) normalizePrefs(state);
  const on = !_printing && state.prefs.fixedLayout === true && fixedLayoutFits();
  const sw = document.getElementById('pref-fixed-layout');
  if (sw) {
    sw.classList.toggle('on', on);
    sw.setAttribute('aria-checked', on ? 'true' : 'false');
  }
  document.body.style.setProperty('--fixed-zoom', on ? fixedLayoutZoom() : 1);
  if (on === _fixedActive) return;
  _fixedActive = on;
  const focused = document.activeElement;
  document.querySelectorAll('.zone[data-zone-holds]').forEach(zone => {
    zone.dataset.zoneHolds.split(/\s+/).forEach(key => {
      const node = zoneItem(key);
      if (!node) return;
      if (!node._zoneHome) {
        node._zoneHome = document.createComment(' ' + key + ' ');
        node.before(node._zoneHome);
      }
      if (on) zone.appendChild(node);
      else node._zoneHome.after(node);
    });
  });
  document.body.classList.toggle('layout-fixed', on);
  if (focused && focused !== document.activeElement && focused.isConnected) {
    focused.focus({ preventScroll: true });
  }
  autoGrowAll();
  // Class modules that measure (the barbarian's skull brackets) re-measure on
  // resize, and a new layout is the same event as far as they can tell.
  window.dispatchEvent(new Event('resize'));
}

function toggleFixedLayout() {
  if (!state.prefs) normalizePrefs(state);
  const turningOn = !_fixedActive;
  state.prefs.fixedLayout = turningOn && fixedLayoutFits();
  applyLayout();
  if (turningOn && !_fixedActive) {
    showToast(`The fixed layout needs a window at least ${FIXED_MIN_W} × ${FIXED_MIN_H} — `
      + `this one is ${window.innerWidth} × ${window.innerHeight}`, 6000);
  } else {
    showToast(_fixedActive ? 'Fixed layout on' : 'Fixed layout off');
  }
  saveNow();
}

// A window shrunk below the minimum falls back to the flowing sheet, and
// grows back into the fixed one, without touching the pref.
window.addEventListener('resize', applyLayout);
// The print stylesheet is written against the flowing sheet.
window.addEventListener('beforeprint', () => { _printing = true; applyLayout(); });
window.addEventListener('afterprint', () => { _printing = false; applyLayout(); });

// ── COLLAPSIBLE SECTIONS ────────────────────────────────────────────
// Which sections are folded is a display preference rather than character
// data, so it rides in state.prefs and survives "New Sheet".
function collapsedMap() {
  if (!state.prefs) normalizePrefs(state);
  if (!state.prefs.collapsed) state.prefs.collapsed = {};
  return state.prefs.collapsed;
}

// The half-width pair in a combo-row folds together, under one key: half a
// folded band reads as a layout bug rather than a choice.
function sectionPeers(section) {
  const group = section.closest('[data-section-group]');
  return group ? Array.from(group.querySelectorAll('.section[data-section]')) : [section];
}

function sectionKey(section) {
  const group = section.closest('[data-section-group]');
  return group ? group.dataset.sectionGroup : section.dataset.section;
}

// Folding is the class and nothing else — see COLLAPSED SECTIONS at the end
// of the stylesheet.
function setSectionCollapsed(section, collapsed) {
  sectionPeers(section).forEach(peer => {
    const head = peer.querySelector('.section-head');
    const caret = head && head.querySelector('.section-caret');
    peer.classList.toggle('collapsed', collapsed);
    if (head) head.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    if (caret) caret.textContent = collapsed ? '▸' : '▾';
    // Textareas measure zero while hidden, so re-measure on the way back.
    if (!collapsed) peer.querySelectorAll('textarea.field-block').forEach(autoGrow);
  });
  const map = collapsedMap();
  if (collapsed) map[sectionKey(section)] = true;
  else delete map[sectionKey(section)];
}

// Idempotent, so it can run again whenever new sections appear — a class
// module mounting its own, for instance.
function refreshCollapsibleSections() {
  const map = collapsedMap();
  document.querySelectorAll('.section[data-section]').forEach(section => {
    const head = section.querySelector('.section-head');
    if (!head) return;
    if (!head.dataset.collapsible) {
      head.dataset.collapsible = '1';
      head.setAttribute('role', 'button');
      head.setAttribute('tabindex', '0');
      head.title = 'Click to fold this section away';
      // Space/Enter arrive via the global keydown handler.
      head.appendChild(el('span', { class: 'section-caret', 'aria-hidden': 'true' }, '▾'));
      head.addEventListener('click', () => {
        // Folding would move the sections below it, which is the one thing
        // the fixed layout promises not to do.
        if (_fixedActive) return;
        setSectionCollapsed(section, !section.classList.contains('collapsed'));
        saveNow();
      });
    }
    setSectionCollapsed(section, !!map[sectionKey(section)]);
  });
}

function setTheme(t) {
  document.body.setAttribute('data-theme', t);
  state.theme = t;
  document.getElementById('theme-select').value = t;
  saveNow();
}

// Hiding is display-only — the rows stay in state and come back untouched if
// the class changes back.
function applyAbilitySections() {
  const spec = CLASS_ABILITY_SECTION[currentClassKey()] || null;
  const kind = spec ? spec.list : '';
  document.getElementById('spells-section').style.display = kind === 'spells' ? '' : 'none';
  document.getElementById('powers-section').style.display = kind === 'powers' ? '' : 'none';
  if (kind === 'spells') {
    document.getElementById('spells-heading').textContent = spec.label;
  } else if (kind === 'powers') {
    document.getElementById('powers-heading').textContent = spec.label;
    document.getElementById('add-power-btn').textContent = '+ Add ' + spec.noun;
  }
}

// One timer, not one per call: a second toast arriving before the first had
// timed out used to be cut short by the first one's pending removal, so the
// message you were actually meant to read flashed past.
let _toastTimer = 0;
// `action` ({ label, run }) adds a button to the toast; a later toast replaces
// it, so it can only ever act on the moment it was offered for.
function showToast(msg, ms = 2000, action) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.toggle('has-action', !!action);
  if (action) {
    t.append(' ', el('button', {
      class: 'toast-action', type: 'button',
      onclick: () => { clearTimeout(_toastTimer); t.classList.remove('show'); action.run(); }
    }, action.label));
  }
  t.classList.add('show');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// Deleting a row is one click on a small ×, so it can be taken back for a
// few seconds: a stray click must not cost a spell's whole description.
function removeRow(stateKey, i, rerender) {
  const [row] = state[stateKey].splice(i, 1);
  if (!row) return;
  rerender();
  saveNow();
  const name = String(row.name || '').trim();
  showToast((name || 'Row') + ' removed', 6000, { label: 'Undo', run: () => {
    const list = state[stateKey];
    list.splice(Math.min(i, list.length), 0, row);
    rerender();
    saveNow();
  }});
}

// Textareas grow to fit their text. Measuring `scrollHeight` forces a
// synchronous layout of a two-column sheet, so measuring inline with a
// keystroke re-flows everything between the keypress and the letter
// appearing. Queued and flushed on the next frame instead, in one
// write→read→write pass: N textareas cost one layout.
const _growQueue = new Set();
let _growFrame = 0;
function autoGrow(ta) {
  if (!ta) return;
  _growQueue.add(ta);
  if (!_growFrame) _growFrame = requestAnimationFrame(flushAutoGrow);
}
function flushAutoGrow() {
  _growFrame = 0;
  const list = [..._growQueue];
  _growQueue.clear();
  // Release all, read all, write all. Interleaving these — the obvious
  // per-textarea loop — makes each read re-run layout for the whole document.
  // Overflow is hidden while measuring: a scrollbar on the one-row box would
  // narrow it and wrap the text into extra lines.
  list.forEach(ta => { ta.style.height = 'auto'; ta.style.overflowY = 'hidden'; });
  // scrollHeight stops at the padding, and the box is sized border-box.
  const heights = list.map(ta => ta.scrollHeight && ta.scrollHeight + ta.offsetHeight - ta.clientHeight);
  // A textarea in a folded section measures zero; writing that back would
  // leave it collapsed when the section reopens.
  list.forEach((ta, i) => {
    if (heights[i]) ta.style.height = heights[i] + 'px';
    ta.style.overflowY = '';
  });
}
function autoGrowAll() {
  document.querySelectorAll('textarea.field-block').forEach(autoGrow);
}

// Deferring to the next frame is right for keystrokes, wrong after a list
// rebuild: the browser lays out once *before* that frame with every textarea
// still one row tall, and near the bottom of the sheet the document is
// briefly short enough for the scroll position to be clamped — growing the
// rows back afterwards doesn't restore it. Costs no extra layout, it just
// happens now instead of in a frame's time.
function autoGrowAllNow() {
  autoGrowAll();
  if (_growFrame) { cancelAnimationFrame(_growFrame); _growFrame = 0; }
  flushAutoGrow();
}

// Ordered checkbox rows (recoveries, skulls, potions): only the boundary
// boxes are interactive — the first unchecked and the last checked — so no
// gaps can form. That matches play (you spend the *next* recovery) and keeps
// Quick Rest's "preserve skull 0, clear the rest" meaningful.
// The ordered tracks keep their ticks in state.checkboxes as `<prefix><i>`.
// First unticked index of `count`, or -1 when all are spent.
function firstUnspent(prefix, count) {
  for (let i = 0; i < count; i++) if (!state.checkboxes[prefix + i]) return i;
  return -1;
}
function spentCount(prefix, count) {
  let n = 0;
  for (let i = 0; i < count; i++) if (state.checkboxes[prefix + i]) n++;
  return n;
}

function applySequentialState(boxes, prefix) {
  const firstUnchecked = firstUnspent(prefix, boxes.length);
  // All checked: only the final box is live. None checked: only box 0 is.
  const lastChecked = firstUnchecked === -1 ? boxes.length - 1 : firstUnchecked - 1;
  boxes.forEach((box, i) => {
    const checked = !!state.checkboxes[prefix + i];
    const interactive = (checked && i === lastChecked) || (!checked && i === firstUnchecked);
    box.classList.toggle('disabled', !interactive);
    if (interactive) {
      box.removeAttribute('aria-disabled');
      box.setAttribute('tabindex', '0');
    } else {
      box.setAttribute('aria-disabled', 'true');
      box.setAttribute('tabindex', '-1');
    }
  });
}

// An explicit 0 is respected, blank defaults to 8, and a typo like "888" is
// capped rather than rendering hundreds of boxes.
function maxRecoveries() {
  const n = intOrNull(state.fields.max_recoveries);
  if (n === null || n < 0) return DEFAULT_RECOVERIES;
  return Math.min(n, 30);
}

function renderRecoveries() {
  const row = document.getElementById('recoveries-row');
  const label = row.querySelector('.hp-label');
  row.innerHTML = '';
  row.appendChild(label);
  row.append(...sequentialBoxes('rec_', maxRecoveries(), {
    label: i => `Recovery ${i + 1}`,
  }), trackAnnotation('arc'));
}

// One ordered track's boxes, wired, for the caller to place. opts:
//   label  i → the box's aria-label
//   cls    box class (default 'check-box')
//   glyph  what it shows (default '✕')
function sequentialBoxes(prefix, count, opts) {
  const boxes = [];
  for (let i = 0; i < count; i++) {
    const key = prefix + i;
    const box = el('div', {
      class: (opts.cls || 'check-box') + (state.checkboxes[key] ? ' checked' : ''),
      role: 'checkbox',
      'aria-checked': state.checkboxes[key] ? 'true' : 'false',
      'aria-label': opts.label(i),
    }, opts.glyph || '✕');
    box.addEventListener('click', () => {
      // The gate for mouse and keyboard both — Space/Enter route via click().
      if (box.classList.contains('disabled')) return;
      const next = !state.checkboxes[key];
      state.checkboxes[key] = next;
      box.classList.toggle('checked', next);
      box.setAttribute('aria-checked', next ? 'true' : 'false');
      // Toggling moves the boundary, so every sibling's state needs reeval.
      applySequentialState(boxes, prefix);
      saveNow();
    });
    boxes.push(box);
  }
  applySequentialState(boxes, prefix);
  return boxes;
}

// Draws each tier's tick track from its stock field, and dims a tier the
// character has none of. The number box stays on a dimmed row on purpose: it
// is where a potion bought mid-arc gets typed in.
function renderPotions() {
  const arc = document.getElementById('potions-arc');
  if (!arc) return;
  arc.replaceChildren(trackAnnotation('arc'));
  POTION_TIERS.forEach(t => {
    const row = document.querySelector('.potion-row[data-potion-tier="' + t.key + '"]');
    if (!row) return;
    const stock = potionStock(t.key);
    row.classList.toggle('empty', stock === 0);
    const effect = row.querySelector('.potion-effect');
    if (effect) effect.textContent = potionEffect(t);
    const track = row.querySelector('.potion-ticks');
    if (!track) return;
    track.replaceChildren(...sequentialBoxes(potionPrefix(t.key), stock, {
      label: i => t.label + ' potion ' + (i + 1),
    }));
  });
}

// 5 by the book, 4 in its hard-core variant, more from a feat or talent.
function maxSkulls() {
  const n = intOrNull(state.fields.max_skulls);
  return n === null ? 5 : Math.min(8, Math.max(4, n));
}

function renderSkulls() {
  const row = document.getElementById('skulls-row');
  row.innerHTML = '';
  row.title = 'Gain a skull when you drop to 0 HP, and for each failed death save';
  const max = maxSkulls();
  state.fields.max_skulls = max;
  // The first skull is a lasting wound and the last is death, so the ones
  // between are bracketed as the per-battle part of the track.
  const skulls = sequentialBoxes('skull_', max, {
    cls: 'skull-box', glyph: '💀', label: i => `Skull ${i + 1}`,
  });
  row.append(trackAnnotation('arc'), skulls[0],
    el('span', { class: 'skull-bracket' }, '['), ...skulls.slice(1, -1),
    el('span', { class: 'skull-bracket' }, ']'), trackAnnotation('battle'),
    skulls[max - 1], el('span', { class: 'track-annotation skull-dead' }, 'DEAD'));
  const cfg = el('span', { class: 'skulls-config' },
    el('input', {
      class: 'field-inline', value: max,
      placeholder: '#', title: 'Number of skulls (4–8)',
      inputmode: 'numeric',
      onchange: e => { state.fields.max_skulls = e.target.value; renderSkulls(); saveNow(); }
    })
  );
  row.appendChild(cfg);
}

// Tiny hyperscript-style DOM helper. Attrs starting with `on` become event
// listeners, the rest become attributes (`class`/`value` are shortcuts).
// Children may be nodes, strings, arrays, or null.
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (v === null || v === undefined || v === false) return;
    if (k === 'class') node.className = v;
    else if (k === 'value') node.value = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  });
  children.flat().forEach(c => {
    if (c === null || c === undefined || c === false) return;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  });
  return node;
}

// Refresh-cadence annotations rendered next to a use-tracker.
const TRACK_TYPES = {
  arc:    { symbol: '↺', title: 'Refreshes per arc' },
  battle: { symbol: '⚔', title: 'Refreshes per battle' },
  recharge: { symbol: '⟳', title: 'Once spent, rolls to recharge on a Quick Rest' },
  // Nothing on the sheet draws this one — an at-will has no uses to tick. It
  // is here so the battle helper can head its at-will group like the others.
  atwill: { symbol: '∞', title: 'Always available' },
};
function trackAnnotation(type) {
  const t = TRACK_TYPES[type];
  return el('span', { class: 'track-annotation', title: t.title }, t.symbol);
}

// Shared "use" tracker: N check-boxes backed by state[stateKey][idx][prop][u],
// for powers, spells and icon relationships. opts:
//   prop    which map the ticks live in (default 'used'); icons pass
//           'available' for their second track, a desperate power 'desperate'
//   glyph   what a ticked box shows (default '✕')
//   states  2 (off/on) or 3 (off/on/"twist", the icon track's
//           available-but-with-a-guaranteed-complication state)
//   variant extra class, for a track that must read as a different kind of tick
//   title   hover text, when the box needs explaining on its own
//
// Level 0 deletes the key, keeping saves lean and reading the old boolean
// form as 1.
function useLevel(v, states) {
  let n = v === true ? 1 : (parseInt(v, 10) || 0);
  if (n < 0) n = 0;
  if (n > states - 1) n = states - 1;
  return n;
}
function boxClass(lvl, variant) {
  return 'check-box' + (variant ? ' ' + variant : '')
    + (lvl >= 1 ? ' checked' : '') + (lvl === 2 ? ' twist' : '');
}
// 2 = "mixed" is the natural ARIA value for the partial/twist state.
function boxAria(lvl) {
  return lvl === 2 ? 'mixed' : (lvl === 1 ? 'true' : 'false');
}

function appendUses(parent, stateKey, idx, count, valuesObj, opts = {}) {
  const states = opts.states || 2;
  for (let u = 0; u < count; u++) {
    const lvl = useLevel(valuesObj && valuesObj[u], states);
    const box = el('div', {
      class: boxClass(lvl, opts.variant),
      role: 'checkbox', tabindex: '0',
      'aria-checked': boxAria(lvl),
      'aria-label': opts.label || null,
      title: opts.title || null
    }, opts.glyph || '✕');
    box.addEventListener('click', () => cycleUse(stateKey, idx, u, box, opts));
    parent.appendChild(box);
  }
}

function cycleUse(stateKey, idx, useIdx, boxEl, opts = {}) {
  const prop = opts.prop || 'used';
  const states = opts.states || 2;
  const item = state[stateKey][idx];
  if (!item[prop]) item[prop] = {};
  const next = (useLevel(item[prop][useIdx], states) + 1) % states;
  if (next === 0) delete item[prop][useIdx];
  else item[prop][useIdx] = next;
  boxEl.className = boxClass(next, opts.variant);
  boxEl.setAttribute('aria-checked', boxAria(next));
  saveNow();
}

function renderBackgrounds() {
  const list = document.getElementById('backgrounds-list');
  list.innerHTML = '';
  state.backgrounds.forEach((bg, i) => {
    list.appendChild(el('div', { class: 'row' },
      el('input', {
        class: 'field-inline field-flex', value: bg.name, placeholder: 'Background name',
        oninput: e => { state.backgrounds[i].name = e.target.value; }
      }),
      el('input', {
        class: 'field-inline field-md', value: bg.bonus, placeholder: '+0',
        oninput: e => { state.backgrounds[i].bonus = e.target.value; }
      }),
      el('button', {
        class: 'roll-btn',
        title: 'Roll skill check: d20 + level + background (add the relevant ability mod yourself)',
        'aria-label': `Roll ${bg.name || 'background'} skill check`,
        onclick: () => {
          collectState();
          const b = state.backgrounds[i];
          const lvl = intOrZero(state.fields.level), bg = intOrZero(b.bonus);
          rollD20(b.name || 'Background', lvl + bg,
                  { breakdown: [['bg', bg], ['lvl', lvl]], totalNote: ' + mod' });
        }
      }, '🎲'),
      el('button', {
        class: 'remove-btn',
        onclick: () => removeRow('backgrounds', i, renderBackgrounds)
      }, '×')
    ));
  });
}
function addBackground() { state.backgrounds.push({ name: '', bonus: '' }); renderBackgrounds(); saveNow(); }

function renderIcons() {
  const list = document.getElementById('icons-list');
  list.innerHTML = '';
  state.icons.forEach((ic, i) => {
    const dice = Math.min(Math.max(parseInt(ic.dice) || 0, 0), 3);
    const availTrack = el('div', { class: 'icon-track' });
    const usedTrack  = el('div', { class: 'icon-track' });
    if (dice > 0) {
      appendUses(availTrack, 'icons', i, dice, ic.available, { prop: 'available', glyph: '✓', states: 3 });
      appendUses(usedTrack,  'icons', i, dice, ic.used);
    }
    list.appendChild(el('div', { class: 'icon-rel-row' },
      el('input', {
        class: 'field-inline icon-dice', value: ic.dice, placeholder: '#',
        inputmode: 'numeric',
        oninput: e => { state.icons[i].dice = e.target.value; },
        onchange: () => { renderIcons(); saveNow(); }
      }),
      el('input', {
        class: 'field-inline icon-mod', value: ic.mod, placeholder: '±',
        oninput: e => { state.icons[i].mod = e.target.value; }
      }),
      el('input', {
        class: 'field-inline icon-name', value: ic.name, placeholder: 'Icon name',
        oninput: e => { state.icons[i].name = e.target.value; }
      }),
      dice > 0 ? availTrack : el('span'),
      dice > 0 ? usedTrack  : el('span'),
      el('span', { style: 'display:flex; align-items:center;' },
        el('button', {
          class: 'roll-btn',
          title: 'Roll to earn uses: each 5 or 6 earns one (spending a use is a plain d20)',
          'aria-label': `Roll ${ic.name || 'icon'} relationship dice`,
          onclick: () => rollIconDice(i)
        }, '🎲'),
        el('button', {
          class: 'remove-btn',
          onclick: () => removeRow('icons', i, renderIcons)
        }, '×')
      )
    ));
  });
}
function addIcon() { state.icons.push({ dice: '', mod: '', name: '', used: {}, available: {} }); renderIcons(); saveNow(); }

// ── USAGE MODES ───────────────────────────────────────────────────────
// Every ability row is exactly one of these, so a single <select> answers both
// "is this tracked?" and "when does it refresh?" — splitting them would allow
// states like "passive, refreshes per arc" that mean nothing.
//
// `track` is the TRACK_TYPES annotation, and doubles as the flag for both
// "shows use checkboxes" and "a rest clears it". The stored value is the
// token, never the label, so renaming a label isn't a data migration.
//
// `uses` fixes the number of boxes and takes the Uses field away with it;
// `desperate` adds the second, differently-drawn box beside them.
const USAGE_MODES = {
  // The only mode with no trigger — the control isn't drawn, and the stored
  // value stays put.
  passive:   { label: 'Passive', trigger: false },
  atwill:    { label: 'At-Will' },
  battle:    { label: 'Battle', track: 'battle' },
  // Once spent, a Quick Rest rolls a d20 against the row's `recharge` number to
  // get it back; a Full Heal-Up always does.
  recharge:  { label: 'Battle / Recharge', track: 'recharge', uses: 1 },
  arc:       { label: 'Arc',    track: 'arc'    },
  // 1/arc, plus one recharge per arc off a failed death save or the last
  // recovery — two separate 1/arc uses, so two separate boxes.
  desperate: { label: 'Arc / Desperate', track: 'arc', uses: 1, desperate: true },
};
const USAGE_KEYS = Object.keys(USAGE_MODES);
const USAGE_DEFAULT = 'passive';

const RECHARGE_TARGETS = [6, 11, 16];
function rechargeTarget(item) {
  const n = intOrNull(item.recharge);
  return RECHARGE_TARGETS.includes(n) ? n : 11;
}

// ── TRIGGERS ──────────────────────────────────────────────────────────
// What sets an ability off. A closed set rather than the free text it was,
// so the battle helper has something it can reason about.
//
// `outOfBattle` is the one flag anything reads: a skill check has no place in
// a battle helper. `short` is what the tag column shows — the same word
// without the "action" the dropdown needs to read as a sentence.
//
// Declared in the order they happen in play, which is the order the battle
// helper reads down.
const TRIGGERS = {
  standard:    { label: 'Standard action', short: 'Standard' },
  free:        { label: 'Free action',     short: 'Free' },
  missed:      { label: 'Missed attack',   short: 'Missed' },
  hit:         { label: 'Getting hit',     short: 'Getting hit' },
  outofbattle: { label: 'Out of battle',   short: 'Out of battle', outOfBattle: true },
};
const TRIGGER_KEYS = Object.keys(TRIGGERS);
// Most abilities cost a standard action, and it is the reading that puts a
// row *in* the battle helper rather than quietly out of it.
const TRIGGER_DEFAULT = 'standard';
// An unknown token reads as the default rather than throwing, as usageMode()
// does.
function triggerMode(item) {
  return (item && TRIGGERS[item.trigger]) ? item.trigger : TRIGGER_DEFAULT;
}
function isOutOfBattle(item) { return TRIGGERS[triggerMode(item)].outOfBattle === true; }

// Every state array rendered by renderPowerLike.
const ABILITY_LISTS = ['kinPowers', 'features', 'talents', 'powers', 'spells'];

// An unknown token reads as Passive rather than throwing.
function usageMode(item) {
  return (item && USAGE_MODES[item.usage]) ? item.usage : USAGE_DEFAULT;
}
function usageTrack(item) { return USAGE_MODES[usageMode(item)].track; }
// The mode's fixed count, else whatever the player typed into Uses.
function usageUses(item) {
  const mode = USAGE_MODES[usageMode(item)];
  if (mode.uses) return mode.uses;
  return mode.track ? (parseInt(item.max_uses) || 0) : 0;
}

// Emptying a list drops the document's height, and the browser clamps the
// scroll position to the shorter page; re-appending the rows restores the
// height but not the position. Chrome's scroll anchoring usually papers over
// this, but it needs a node that stays put, and `innerHTML = ''` destroys
// every candidate — so from the bottom of a long spell list the jump sticks.
function captureScroll() { return { x: window.scrollX, y: window.scrollY }; }
function restoreScroll(pos) {
  if (window.scrollX !== pos.x || window.scrollY !== pos.y) window.scrollTo(pos.x, pos.y);
}

// A rebuild also destroys whatever control the player was using, dropping
// focus back to <body>. `preventScroll` matters: re-focusing must not undo
// the position restored above.
function captureListFocus(list) {
  const active = document.activeElement;
  if (!active || !list.contains(active) || !active.className) return null;
  const block = active.closest('.power-block');
  return block ? { row: [...list.children].indexOf(block), cls: active.className } : null;
}
function restoreListFocus(list, mark) {
  if (!mark || mark.row < 0) return;
  const block = list.children[mark.row];
  if (!block) return;
  const node = block.querySelector('.' + mark.cls.trim().split(/\s+/).join('.'));
  if (node) node.focus({ preventScroll: true });
}

// What the fixed layout's one-line row says in place of its two dropdowns. A
// tracked row's boxes already carry its cadence, and a standard action is
// what nearly everything is.
function usageSummary(item) {
  const mode = usageMode(item);
  if (mode === 'passive') return USAGE_MODES.passive.label;
  const trigger = triggerMode(item);
  return [mode === 'atwill' ? USAGE_MODES.atwill.label
          : mode === 'recharge' ? rechargeTarget(item) + '+' : '',
          trigger === TRIGGER_DEFAULT ? '' : TRIGGERS[trigger].short]
    .filter(Boolean).join(' · ');
}

// One ability row. Drawn in its list and, whole, in the popup; `rerender`
// redraws whichever of the two it belongs to.
function buildPowerBlock(opts, i, rerender) {
  const { stateKey, namePlaceholder, descPlaceholder, prepLabel, noUsage } = opts;
  const item = state[stateKey][i];
  // A Passive or At-Will row has nothing to track, so its Uses count and
  // checkboxes aren't drawn — hidden, never cleared.
  const track = usageTrack(item);
  const mode = USAGE_MODES[usageMode(item)];
  const maxU = usageUses(item);
  const useChecks = el('div', { class: 'use-checks' });
  if (maxU > 0) {
    appendUses(useChecks, stateKey, i, maxU, item.used);
    // A skull rather than one more ✕: it isn't one more of the same use.
    if (mode.desperate) {
      appendUses(useChecks, stateKey, i, 1, item.desperate, {
        prop: 'desperate', glyph: '☠', variant: 'desperate',
        label: 'Desperate use',
        title: 'Desperate use — regained once per arc when you fail a death '
             + 'save or spend your last recovery'
      });
    }
    useChecks.appendChild(trackAnnotation(track));
  }
  const prepBtn = prepLabel ? el('div', {
    class: 'prep-btn' + (item.prepared !== false ? ' active' : ''),
    role: 'checkbox', tabindex: '0',
    'aria-checked': item.prepared !== false ? 'true' : 'false',
    'aria-label': prepLabel, title: prepLabel,
    onclick: ev => togglePrepared(stateKey, i, ev.currentTarget)
  }, '✦') : null;
  const usageSel = el('select', {
    class: 'field-inline power-usage', 'aria-label': 'Usage',
    title: 'How this refreshes. Battle and Arc rows are cleared by the rest '
         + 'buttons, and a Quick Rest rolls for a spent Recharge row; Passive '
         + 'and At-Will rows are left alone.',
    onchange: e => {
      const row = state[stateKey][i];
      row.usage = e.target.value;
      // Battle and Arc almost always mean one use, and filling it in beats
      // a tracked row with no boxes to tick.
      if (usageTrack(row) && !USAGE_MODES[usageMode(row)].uses
          && !(parseInt(row.max_uses) > 0)) row.max_uses = '1';
      rerender();
      saveNow();
    }
  }, USAGE_KEYS.map(k => el('option', { value: k }, USAGE_MODES[k].label)));
  usageSel.value = usageMode(item);
  const rechargeSel = usageMode(item) === 'recharge' ? el('select', {
    class: 'field-inline power-usage power-recharge', 'aria-label': 'Recharge number',
    title: 'What the d20 must roll after a battle to get this back',
    onchange: e => { state[stateKey][i].recharge = e.target.value; rerender(); saveNow(); }
  }, RECHARGE_TARGETS.map(n => el('option', { value: n }, n + '+'))) : null;
  if (rechargeSel) rechargeSel.value = rechargeTarget(item);
  const triggerSel = el('select', {
    class: 'field-inline power-trigger', 'aria-label': 'Trigger',
    title: 'What sets this off. An Out of battle row — a skill check, '
         + 'a bit of roleplay — is left out of the battle helper.',
    onchange: e => { state[stateKey][i].trigger = e.target.value; rerender(); saveNow(); }
  }, TRIGGER_KEYS.map(k => el('option', { value: k }, TRIGGERS[k].label)));
  triggerSel.value = triggerMode(item);
  const header = el('div', { class: 'power-header' },
    el('span', { class: 'drag-handle', title: 'Drag to reorder' }, '⋮⋮'),
    prepBtn,
    el('input', {
      class: 'field-inline power-name', value: item.name, placeholder: namePlaceholder,
      oninput: e => { state[stateKey][i].name = e.target.value; }
    }),
    // The fixed layout's stand-ins for the name and the two dropdowns.
    el('button', {
      class: 'power-open' + (item.name ? '' : ' unnamed'), type: 'button',
      title: 'Show the whole ' + abilityTag(stateKey).toLowerCase(),
      onclick: () => openPowerDialog(stateKey, i)
    }, item.name || namePlaceholder),
    noUsage ? null : el('span', { class: 'power-summary' }, usageSummary(item)),
    (noUsage || mode.trigger === false) ? null : triggerSel,
    noUsage ? null : usageSel,
    noUsage ? null : rechargeSel,
    maxU > 0 ? useChecks : null,
    (track && !mode.uses) ? el('input', {
      class: 'field-inline field-sm', value: item.max_uses || '',
      placeholder: 'Uses', title: 'Number of use checkboxes',
      inputmode: 'numeric',
      onchange: e => { state[stateKey][i].max_uses = e.target.value; rerender(); saveNow(); }
    }) : null,
    el('button', {
      class: 'remove-btn',
      onclick: () => removeRow(stateKey, i, rerender)
    }, '×')
  );
  const desc = el('textarea', {
    rows: '1', class: 'field-block', placeholder: descPlaceholder,
    oninput: e => { state[stateKey][i].desc = e.target.value; }
  });
  desc.value = item.desc || '';
  const blockClasses = 'power-block' + (prepLabel && item.prepared === false ? ' unprepared' : '');
  return el('div', { class: blockClasses }, header, desc);
}

// Unified renderer for powers, spells and magic items. opts:
//   listId, stateKey, namePlaceholder, descPlaceholder,
//   prepLabel  the ✦ toggle's name ('Prepared'); omitted, no toggle
//   noUsage    no trigger or usage, so no use boxes either
function renderPowerLike(opts) {
  const list = document.getElementById(opts.listId);
  const focusMark = captureListFocus(list);
  const scrollPos = captureScroll();
  // The fixed layout's section scroll box clamps the same way.
  const box = list.closest('.section-body');
  const boxTop = box ? box.scrollTop : 0;
  list.innerHTML = '';
  const rerender = () => renderPowerLike(opts);
  state[opts.stateKey].forEach((item, i) => {
    list.appendChild(buildPowerBlock(opts, i, rerender));
  });
  enableReorder(opts.listId, opts.stateKey, rerender);
  autoGrowAllNow();
  restoreScroll(scrollPos);
  if (box) box.scrollTop = boxTop;
  restoreListFocus(list, focusMark);
}

function abilityListOpts(stateKey) {
  switch (stateKey) {
    case 'kinPowers':
      return { listId: 'kin-powers-list', stateKey, namePlaceholder: 'Kin power name',
               descPlaceholder: 'What it does…' };
    case 'features':
      return { listId: 'features-list', stateKey, namePlaceholder: 'Feature name',
               descPlaceholder: 'What it does…' };
    case 'talents':
      return { listId: 'talents-list', stateKey, namePlaceholder: 'Talent name',
               descPlaceholder: 'What it does…' };
    case 'powers':
      return { listId: 'powers-list', stateKey, namePlaceholder: abilityTag('powers') + ' name',
               descPlaceholder: 'Target, effect…' };
    case 'spells':
      return { listId: 'spells-list', stateKey, namePlaceholder: 'Spell name',
               descPlaceholder: 'Target, attack, effect…', prepLabel: 'Prepared' };
    case 'magicItems':
      return { listId: 'magic-items-list', stateKey, namePlaceholder: 'Magic item name',
               descPlaceholder: 'Chakra, bonus, quirk…',
               prepLabel: 'Attuned', noUsage: true };
  }
}
function renderAbilityList(stateKey) { renderPowerLike(abilityListOpts(stateKey)); }

function renderKinPowers() { renderAbilityList('kinPowers'); }
function renderFeatures() { renderAbilityList('features'); }
function renderTalents() { renderAbilityList('talents'); }
function renderPowers() { renderAbilityList('powers'); }
function renderSpells() { renderAbilityList('spells'); }
function renderMagicItems() { renderAbilityList('magicItems'); }

// ── ABILITY POPUP ──
// Held by the row object rather than its index, so a deleted row can't leave
// the popup showing whichever row slid into the gap.
let _powerDialog = null;   // { stateKey, item }

function openPowerDialog(stateKey, index) {
  const dlg = document.getElementById('power-dialog');
  const item = state[stateKey][index];
  if (!dlg || !item) return;
  _powerDialog = { stateKey, item };
  if (!dlg.open) dlg.showModal();
  renderPowerDialog();
  if (!item.name) {
    const name = dlg.querySelector('.power-name');
    if (name) name.focus();
  }
}

function renderPowerDialog() {
  const body = document.getElementById('power-dialog-body');
  const d = _powerDialog;
  if (!body || !d) return;
  const index = state[d.stateKey].indexOf(d.item);
  if (index < 0) { closePowerDialog(); return; }
  const focusMark = captureListFocus(body);
  const opts = abilityListOpts(d.stateKey);
  document.getElementById('power-dialog-title').textContent = abilityTag(d.stateKey);
  body.innerHTML = '';
  body.appendChild(buildPowerBlock(opts, index, () => {
    renderAbilityList(d.stateKey);
    renderPowerDialog();
  }));
  autoGrowAllNow();
  restoreListFocus(body, focusMark);
}

function closePowerDialog() {
  const dlg = document.getElementById('power-dialog');
  const d = _powerDialog;
  _powerDialog = null;
  if (dlg && dlg.open) dlg.close();
  document.getElementById('power-dialog-body').innerHTML = '';
  // Picks up anything typed in the popup.
  if (d) renderAbilityList(d.stateKey);
}

function wirePowerDialog() {
  const dlg = document.getElementById('power-dialog');
  if (!dlg) return;
  document.getElementById('power-dialog-close').addEventListener('click', closePowerDialog);
  // The row's own × is hidden in here: beside the close button it read as one.
  document.getElementById('power-dialog-delete').addEventListener('click', () => {
    const d = _powerDialog;
    const index = d ? state[d.stateKey].indexOf(d.item) : -1;
    closePowerDialog();
    if (index >= 0) removeRow(d.stateKey, index, () => renderAbilityList(d.stateKey));
  });
  // Esc closes the dialog natively, without redrawing the list.
  dlg.addEventListener('close', () => { if (_powerDialog) closePowerDialog(); });
  // A backdrop click lands on the dialog element itself.
  dlg.addEventListener('click', e => { if (e.target === dlg) closePowerDialog(); });
}

// A new, nameless row in the fixed layout has nothing to click, so it opens
// straight into the popup.
function addAbilityRow(add, stateKey) {
  add();
  if (fixedLayoutActive()) openPowerDialog(stateKey, state[stateKey].length - 1);
}

// The rest hooks clear trackers across every ability list, so all five redraw.
function renderAbilityLists() {
  renderKinPowers(); renderFeatures(); renderTalents(); renderPowers(); renderSpells();
}

function blankPowerRow() {
  return { name: '', trigger: TRIGGER_DEFAULT, usage: USAGE_DEFAULT, desc: '',
           max_uses: '', used: {} };
}
function addKinPower() { state.kinPowers.push(blankPowerRow()); renderKinPowers(); saveNow(); }
function addFeature() { state.features.push(blankPowerRow()); renderFeatures(); saveNow(); }
function addTalent() { state.talents.push(blankPowerRow()); renderTalents(); saveNow(); }
function addPower() { state.powers.push(blankPowerRow()); renderPowers(); saveNow(); }
function addSpell() { state.spells.push(Object.assign(blankPowerRow(), { prepared: true })); renderSpells(); saveNow(); }
function addMagicItem() { state.magicItems.push(blankMagicItem()); renderMagicItems(); saveNow(); }
function blankMagicItem() { return { name: '', desc: '', prepared: true }; }

// Absent reads as on, as it is drawn.
function togglePrepared(stateKey, i, btn) {
  const item = state[stateKey][i];
  item.prepared = item.prepared === false;
  btn.classList.toggle('active', item.prepared);
  btn.setAttribute('aria-checked', item.prepared ? 'true' : 'false');
  btn.closest('.power-block').classList.toggle('unprepared', !item.prepared);
  saveNow();
}

// Drag-and-drop reordering for any `.power-block` list. Only the
// `.drag-handle` arms the row, so text selection inside the inputs still
// works. HTML5 drag events don't fire on touch devices, hence the parallel
// touch path below.
function enableReorder(listId, stateKey, render) {
  const list = document.getElementById(listId);
  if (!list) return;
  const blocks = list.querySelectorAll('.power-block');
  blocks.forEach((block, idx) => {
    const handle = block.querySelector('.drag-handle');
    if (!handle) return;
    handle.addEventListener('mousedown', () => { block.draggable = true; });

    // ── Touch reorder ──
    handle.addEventListener('touchstart', e => {
      // Suppress page scroll + synthetic mouse events for the gesture.
      e.preventDefault();
      block.classList.add('dragging');
      let targetBlock = null;
      let dropBefore = true;

      const clearHint = () => {
        if (targetBlock) targetBlock.classList.remove('drag-over-top', 'drag-over-bottom');
      };

      const onMove = ev => {
        ev.preventDefault();
        const t = ev.touches[0];
        if (!t) return;
        const under = document.elementFromPoint(t.clientX, t.clientY);
        const newTarget = under && under.closest('.power-block');
        if (newTarget !== targetBlock) clearHint();
        targetBlock = newTarget;
        // Restrict to the same list so a power can't be dropped into spells.
        if (!targetBlock || targetBlock === block || !list.contains(targetBlock)) return;
        const rect = targetBlock.getBoundingClientRect();
        dropBefore = t.clientY < rect.top + rect.height / 2;
        targetBlock.classList.toggle('drag-over-top', dropBefore);
        targetBlock.classList.toggle('drag-over-bottom', !dropBefore);
      };

      const onEnd = () => {
        document.removeEventListener('touchmove', onMove);
        document.removeEventListener('touchend', onEnd);
        document.removeEventListener('touchcancel', onEnd);
        block.classList.remove('dragging');
        clearHint();
        if (!targetBlock || targetBlock === block || !list.contains(targetBlock)) return;
        const siblings = Array.from(list.querySelectorAll('.power-block'));
        const targetIdx = siblings.indexOf(targetBlock);
        if (targetIdx < 0) return;
        let to = targetIdx + (dropBefore ? 0 : 1);
        const from = idx;
        if (from < to) to -= 1;
        if (from === to) return;
        const arr = state[stateKey];
        const [moved] = arr.splice(from, 1);
        arr.splice(to, 0, moved);
        render();
        saveNow();
      };

      // passive:false so onMove can preventDefault the scroll.
      document.addEventListener('touchmove', onMove, { passive: false });
      document.addEventListener('touchend', onEnd);
      document.addEventListener('touchcancel', onEnd);
    }, { passive: false });

    block.addEventListener('dragstart', e => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `${stateKey}:${idx}`);
      block.classList.add('dragging');
    });
    block.addEventListener('dragend', () => {
      block.draggable = false;
      block.classList.remove('dragging');
      list.querySelectorAll('.power-block').forEach(b => {
        b.classList.remove('drag-over-top', 'drag-over-bottom');
      });
    });
    block.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const rect = block.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      block.classList.toggle('drag-over-top', before);
      block.classList.toggle('drag-over-bottom', !before);
    });
    block.addEventListener('dragleave', () => {
      block.classList.remove('drag-over-top', 'drag-over-bottom');
    });
    block.addEventListener('drop', e => {
      e.preventDefault();
      const data = e.dataTransfer.getData('text/plain') || '';
      const [srcKey, srcIdxStr] = data.split(':');
      if (srcKey !== stateKey) return;
      const from = parseInt(srcIdxStr, 10);
      const rect = block.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      let to = idx + (before ? 0 : 1);
      if (from < to) to -= 1;
      if (from === to || isNaN(from)) return;
      const arr = state[stateKey];
      const [moved] = arr.splice(from, 1);
      arr.splice(to, 0, moved);
      render();
      saveNow();
    });
  });
}

function renderFeats() {
  const list = document.getElementById('feats-list');
  list.innerHTML = '';
  state.feats.forEach((ft, i) => {
    list.appendChild(el('div', { class: 'row' },
      el('input', {
        class: 'field-inline field-flex', value: ft.name,
        placeholder: 'Feat name / source',
        oninput: e => { state.feats[i].name = e.target.value; }
      }),
      el('button', {
        class: 'remove-btn',
        onclick: () => removeRow('feats', i, renderFeats)
      }, '×')
    ));
  });
}
function addFeat() { state.feats.push({ name: '' }); renderFeats(); saveNow(); }

const ADVANCES = [
  { key: 'feat',           label: 'Feat' },
  { key: 'max_hp',         label: 'Max HP ↑' },
  { key: 'attunement',     label: '+1 Attunement' },
  { key: 'pd',             label: '+1 PD' },
  { key: 'md',             label: '+1 MD' },
  { key: 'skill_init',     label: '+1 Skill & Init' },
  { key: 'power_spell',    label: 'Power/Spell' },
  { key: 'class_feature',  label: 'Class Feature',    note: 'some classes' },
  { key: 'talent',         label: 'Talent',           note: 'some classes' },
  { key: 'ability_scores', label: '+1 Ability Scores', note: 'lvl 3/6/9' },
  { key: 'ability_mults',  label: 'Ability ×2/×4',   note: 'lvl 4/7' },
];

function renderAdvances() {
  const grid = document.getElementById('advances-grid');
  grid.innerHTML = '';
  ADVANCES.forEach(adv => {
    const item = document.createElement('div');
    item.className = 'advance-item';
    item.setAttribute('role', 'checkbox');
    item.setAttribute('tabindex', '0');
    item.setAttribute('aria-checked', state.advances[adv.key] ? 'true' : 'false');
    item.setAttribute('aria-label', adv.label);
    const box = document.createElement('div');
    box.className = 'check-box' + (state.advances[adv.key] ? ' checked' : '');
    box.textContent = '✕';
    box.setAttribute('aria-hidden', 'true');
    const lbl = document.createElement('span');
    lbl.className = 'advance-label';
    lbl.textContent = adv.label;
    if (adv.note) {
      const note = document.createElement('span');
      note.className = 'advance-note';
      note.textContent = ` (${adv.note})`;
      lbl.appendChild(note);
    }
    item.appendChild(box);
    item.appendChild(lbl);
    item.addEventListener('click', () => {
      const next = !state.advances[adv.key];
      state.advances[adv.key] = next;
      box.classList.toggle('checked', next);
      item.setAttribute('aria-checked', next ? 'true' : 'false');
      saveNow();
    });
    grid.appendChild(item);
  });
}

// ══════════════════════════════════════════════════════════════════════
//  CLASS MODULES — per-class sections, attacks, fields and behaviour
// ══════════════════════════════════════════════════════════════════════
//
// A module is one declarative entry in CLASS_MODULES, keyed by the string the
// class <select> stores. Every part of it is optional; classes/_template.js
// documents the whole API and is the place to keep that current. Adding a slot
// = add a host div to the HTML and its name to CLASS_SLOTS below.
//
// ── NOTHING IS EVER LOST WHEN SWITCHING CLASS ─────────────────────────
// Class content is *unmounted*, never cleared. Class FIELDS are ordinary
// `data-field` inputs with a class-prefixed key, and collectState() only reads
// inputs currently on screen — so an unmounted one can't be blanked. Everything
// else goes in state.classData[<class>]. Only "New Sheet" clears either.
const CLASS_SLOTS = ['attacks', 'recovery', 'armor', 'hp-side', 'skulls-under', 'sections'];
const CLASS_DIR = 'classes/';

// Populated by registerClass() as class files load; empty at startup.
const CLASS_MODULES = {};
const _classLoad = {};   // class name → Promise<boolean loaded>

// The entry point every `classes/*.js` file calls.
function registerClass(name, mod) {
  if (!name || !mod) return;
  CLASS_MODULES[name] = mod;
  if (mod.css) injectClassCss(name, mod.css);
}

// A class file ships its own styles so its look travels with it.
function injectClassCss(name, css) {
  const id = 'class-css-' + name;
  if (document.getElementById(id)) return;
  document.head.appendChild(el('style', { id }, css));
}

// A classic <script> tag, not fetch() or import(): both are blocked on file://
// pages. Lazy and one-shot per class, and a missing file is not an error — the
// sheet falls back to manual defenses and HP.
function loadClassModule(name) {
  if (_classLoad[name]) return _classLoad[name];
  _classLoad[name] = new Promise(resolve => {
    const script = document.createElement('script');
    script.src = CLASS_DIR + name + '.js';
    script.onload  = () => resolve(true);
    script.onerror = () => {
      console.warn(`No class module found at ${script.src} — using the base sheet.`);
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return _classLoad[name];
}

function currentClassKey() { return state.fields.class || ''; }
function activeClassModule() { return CLASS_MODULES[currentClassKey()] || null; }

// The current class's bucket of non-field state, created on first use. Pass a
// name to reach another class's bucket.
function classData(className) {
  const key = className || currentClassKey() || '_none';
  if (!state.classData) state.classData = {};
  if (!state.classData[key]) state.classData[key] = {};
  return state.classData[key];
}

// Errors are contained so a broken module can't take the sheet down with it.
function classHook(name) {
  const mod = activeClassModule();
  if (!mod || typeof mod[name] !== 'function') return;
  try { mod[name](); } catch (e) { console.warn('class hook ' + name, e); }
}

let _mountedClass = null;

function mountClassSlot(name) {
  const host = document.querySelector(`[data-class-slot="${name}"]`);
  if (!host) return;
  host.innerHTML = '';
  const mod = activeClassModule();
  const build = mod && mod.slots && mod.slots[name];
  // Re-applied on every mount, so it leaves with the class.
  host.classList.toggle('slot-fit',
    !!(build && mod.slotFit && mod.slotFit.includes(name)));
  if (!build) return;
  try {
    const node = build();
    if (node) host.appendChild(node);
  } catch (e) { console.warn('class slot ' + name, e); }
}

// Re-render every slot, then wire up what was built. Safe to call before the
// class file has loaded — it renders what's known, kicks off the load and runs
// again on arrival. `opts.notify` toasts a missing file: worth saying when the
// user just picked the class, not on a page load they didn't ask for.
function renderClassContent(opts = {}) {
  const key = currentClassKey();
  if (key && !CLASS_MODULES[key] && !_classLoad[key]) {
    loadClassModule(key).then(ok => {
      if (!ok && opts.notify) showToast(`No ${key} module found`);
      renderClassContent();
    });
  }
  if (_mountedClass !== key) {
    const prev = CLASS_MODULES[_mountedClass];
    if (prev && typeof prev.onUnmount === 'function') {
      try { prev.onUnmount(); } catch (e) { console.warn('onUnmount', e); }
    }
    _mountedClass = key;
  }
  refreshDerivedIndex();
  // A property of the class name alone, so it runs whether or not the file
  // loaded.
  applyAbilitySections();
  renderPowers();       // the row placeholders follow the section's noun
  CLASS_SLOTS.forEach(mountClassSlot);
  document.querySelectorAll('[data-class-slot] [data-field]').forEach(node => {
    node.value = state.fields[node.dataset.field] || '';
  });
  initLocks();          // skips inputs already wrapped; wires the new ones
  recomputeDerived();
  classHook('onMount');
  refreshCollapsibleSections();
  autoGrowAll();
  // Where a newly arrived class file's battleHelper() rows become reachable.
  renderBattleHelperBody();
}

const STORAGE_KEY = '13a_sheet';
let _saveTimer;
let _initializing = true;
let _applying = false;
function saveNow() {
  clearTimeout(_saveTimer);
  if (_initializing || _applying) return;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(collectState())); } catch(e) {}
  // Every mutation ends here, and after collectState(), so this is the one
  // place the battle helper has to be redrawn from.
  renderBattleHelperBody();
}
function autoSave() {
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(saveNow, 400);
}
// Flush a pending save when the tab is hidden or closing, so keystrokes inside
// the 400ms window aren't lost.
window.addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveNow();
});

function collectState() {
  document.querySelectorAll('[data-field]').forEach(el => { state.fields[el.dataset.field] = el.value; });
  return JSON.parse(JSON.stringify(state));
}

function saveToFile() {
  const data = collectState();
  const name = (data.fields.name || 'character').replace(/[^\p{L}\p{N}_-]/gu, '_');
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name + '.json';
  a.click();
  // Revoked in the same task, some browsers cancel the download it started.
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  showToast('Sheet saved');
}

// Old saves carry one combined `powers` list and a free-text `talents` box.
// The combined list becomes Class Features — which every sheet shows — rather
// than the class-dependent Powers section.
function migrateAbilityLists(s) {
  if (!s || typeof s !== 'object') return;
  if (!Array.isArray(s.features)) {
    s.features = Array.isArray(s.powers) ? s.powers : [];
    s.powers = [];
  }
  if (!Array.isArray(s.talents)) {
    const text = s.fields && s.fields.talents;
    s.talents = text ? [Object.assign(blankPowerRow(), { desc: text })] : [];
    if (s.fields) delete s.fields.talents;
  }
}

// Magic items were one free-text box. Whatever it held becomes the description
// of a single item, for the player to split up.
function migrateMagicItems(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s.magicItems)) return;
  const text = s.fields && s.fields.magic_items;
  s.magicItems = text ? [Object.assign(blankMagicItem(), { desc: text })] : [];
  if (s.fields) delete s.fields.magic_items;
}

// Usage was free text before it became a closed set. Map what's recognisable
// and drop the rest to Passive. Idempotent, so it runs on every load.
const USAGE_PATTERNS = [
  [/at.?-?will/i, 'atwill'],
  [/battle|encounter/i, 'battle'],
  [/arc|daily/i, 'arc'],
];
function migrateUsage(s) {
  if (!s || typeof s !== 'object') return;
  ABILITY_LISTS.forEach(key => {
    if (!Array.isArray(s[key])) return;
    s[key].forEach(item => {
      if (!item || typeof item !== 'object') return;
      if (USAGE_MODES[item.usage]) return;
      const hit = USAGE_PATTERNS.find(([re]) => re.test(String(item.usage || '')));
      item.usage = hit ? hit[1] : USAGE_DEFAULT;
    });
  });
}

// Same story as usage: "Std", "Skill check", "Interrupt action (Getting hit)",
// "Miss with attack". Map what's recognisable, default the rest.
//
// It never deletes `action`. The mapping is a judgement call on rows the closed
// set can't describe ("Multiple triggers", "All actions"), so the original text
// stays in the row, unrendered, as the record of it.
const TRIGGER_PATTERNS = [
  // Before the /attack/ fallback below, which would otherwise swallow
  // "Miss with attack" into a standard action.
  [/miss/i, 'missed'],
  // Interrupts included — very nearly the only thing they are spent on.
  [/hit|damaged|interrupt/i, 'hit'],
  [/out.?of.?(battle|combat)|skill|ritual/i, 'outofbattle'],
  [/free/i, 'free'],
  [/standard|std|attack|melee|ranged/i, 'standard'],
];
function migrateTrigger(s) {
  if (!s || typeof s !== 'object') return;
  ABILITY_LISTS.forEach(key => {
    if (!Array.isArray(s[key])) return;
    s[key].forEach(item => {
      if (!item || typeof item !== 'object') return;
      if (TRIGGERS[item.trigger]) return;
      const raw = String(item.trigger || item.action || '');
      const hit = TRIGGER_PATTERNS.find(([re]) => re.test(raw));
      item.trigger = hit ? hit[1] : TRIGGER_DEFAULT;
    });
  });
}

// Attack bonus and hit damage were hand-typed before they were derived. The
// weapon die is the tell: a card with a value but no die predates the
// automation, so its fields are locked and the sheet opens as it was left.
// Typing the die and clicking the padlock is how you opt in.
const LEGACY_ATTACK_FIELDS = {
  melee:  ['melee_damage', 'melee_vs_ac', 'melee_miss'],
  ranged: ['ranged_damage', 'ranged_vs_ac_near', 'ranged_vs_ac_far', 'ranged_miss'],
};
function migrateAttackAutoCalc(s) {
  if (!s || !s.fields || s.schema >= 2) return;
  if (!s.locks) s.locks = {};
  Object.entries(LEGACY_ATTACK_FIELDS).forEach(([kind, keys]) => {
    if (String(s.fields[kind + '_weapon_die'] || '').trim()) return;
    keys.forEach(key => {
      if (String(s.fields[key] || '').trim()) s.locks[key] = true;
    });
  });
}

// Armor was a free-text box and Base AC a number you typed. The tell is an
// `armor_type` that isn't one of the three rows: whatever was typed moves to
// the name field beside it and becomes a locked category if the word is
// recognisable, and a hand-typed Base AC is locked so it isn't recomputed away.
const ARMOR_WORDS = [
  [/plate|chain|scale|banded|splint|brigandine|heavy/i, 'heavy'],
  [/leather|hide|padded|studded|light/i,                'light'],
  [/none|naked|unarmou?red|no armou?r/i,                'none'],
];
function migrateArmorType(s) {
  if (!s || !s.fields) return;
  if (!s.locks) s.locks = {};
  const typed = String(s.fields.armor_type || '').trim();
  if (ARMOR_KEYS.includes(typed)) return;   // already a category
  if (String(s.fields.base_ac || '').trim()) s.locks.base_ac = true;
  if (!typed) return;
  if (!String(s.fields.armor_name || '').trim()) s.fields.armor_name = typed;
  const hit = ARMOR_WORDS.find(([re]) => re.test(typed));
  if (hit) {
    s.fields.armor_type = hit[1];
    s.locks.armor_type = true;
  } else {
    // The name is kept; the category falls back to the class default.
    delete s.fields.armor_type;
  }
}

// Max Recoveries used to be typed by hand: anything but the old default is the
// player's own number, so it is locked. The melee style was the bard's
// recovery-die dropdown, and for rangers and druids a locked attack ability.
const MELEE_STYLE_CLASSES = ['bard', 'druid', 'ranger'];
function migrateClassNumbers(s) {
  if (s.schema >= 2) return;
  const f = s.fields;
  const typed = String(f.max_recoveries || '').trim();
  if (typed && typed !== String(DEFAULT_RECOVERIES)) s.locks.max_recoveries = true;

  const attack = s.locks.melee_atk_ability ? f.melee_atk_ability : '';
  const style = f.class === 'druid' || f.class === 'ranger' ? attack : f.bard_recovery_ability;
  if (style === 'str' || style === 'dex') f.melee_style = style;
  if (MELEE_STYLE_CLASSES.includes(f.class) && attack && attack === f.melee_style) {
    delete s.locks.melee_atk_ability;
  }
  delete f.bard_recovery_ability;

  if (s.activeConditions.hampered) {
    s.activeConditions.hindered = true;
    delete s.activeConditions.hampered;
  }
  s.schema = 2;
}

// Drop top-level keys the sheet no longer has. collectState() clones the whole
// of `state`, so anything ever written to it rode along through every
// save → load → save from then on: real saves still carry `showSpells` and
// `defensesMigrated` from features removed long ago.
//
// Top level only. `fields`, `checkboxes` and `classData` are keyed by class and
// by tracker, and a key belonging to a class you aren't playing right now is
// exactly what the sheet promises to keep. `prefs` needs no pruning either —
// normalizePrefs() rebuilds it from a fixed set of keys.
//
// Runs after the migrations, which are the one thing entitled to read an old
// key.
function pruneState(s) {
  Object.keys(s).forEach(key => {
    if (!STATE_KEYS.includes(key)) delete s[key];
  });
}

// Everything downstream dereferences `fields` without checking, so both load
// paths gate on it first.
function isSheetData(parsed) {
  return !!parsed && typeof parsed === 'object'
      && typeof parsed.fields === 'object' && parsed.fields !== null;
}

// Migrates and fills in a parsed save, shared by both load paths. Works on the
// object it is given and returns it, so a caller assigns `state` only once
// this has succeeded — a throw part-way leaves the current sheet untouched.
function normalizeState(s) {
  migrateAbilityLists(s);
  migrateMagicItems(s);
  if (!s.schema) s.schema = 1;
  // Anything missing or of the wrong shape takes the schema's empty value, so
  // a key added to blankState() needs nothing here. `prefs` has its own.
  Object.entries(blankState()).forEach(([k, empty]) => {
    if (k === 'prefs') return;
    const v = s[k];
    const ok = Array.isArray(empty) ? Array.isArray(v)
             : typeof empty === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v)
             : typeof v === typeof empty && v !== '';
    if (!ok) s[k] = empty;
  });
  migrateUsage(s);
  migrateTrigger(s);
  migrateAttackAutoCalc(s);
  migrateArmorType(s);
  migrateClassNumbers(s);
  pruneState(s);
  normalizePrefs(s);
  return s;
}

function loadFromFile(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      // Catches a mis-selected file before it overwrites the current state.
      if (!isSheetData(parsed)) {
        showToast('Not a valid character sheet');
        return;
      }
      state = normalizeState(parsed);
      applyState();
      autoSave();
      showToast('Sheet loaded');
    } catch (err) { showToast('Error reading file'); }
  };
  reader.readAsText(file);
  event.target.value = '';
}

function applyState() {
  _applying = true;
  try {
    setTheme(state.theme || 'necromancer');
    applyPrefs();
    document.querySelectorAll('[data-field]').forEach(el => { el.value = state.fields[el.dataset.field] || ''; });
    recomputeDerived();
    // Visuals were created once at init; locks may have flipped since.
    document.querySelectorAll('.lock-toggle').forEach(toggle => {
      const input = toggle.previousElementSibling;
      if (!input) return;
      const key = input.dataset.field;
      if (key) setLockVisual(toggle, !!state.locks[key]);
    });
    [renderRecoveries, renderPotions, renderSkulls, renderBackgrounds, renderIcons, renderKinPowers, renderFeatures, renderTalents, renderPowers, renderSpells, renderMagicItems, renderFeats, renderAdvances, renderConditions, renderEscalation, renderClassContent, updateHpState].forEach(fn => {
      try { fn(); } catch(e) { console.warn(fn.name, e); }
    });
    // After renderClassContent, so a class module's own sections are wired.
    refreshCollapsibleSections();
  } finally {
    _applying = false;
  }
}

// ── REST / HEAL ACTIONS ──────────────────────────────────────────────
// Skull and recovery state lives in `state.checkboxes` as `skull_3` / `rec_2`;
// these mutate that map and re-render the affected trackers.

// Matched on refresh cadence rather than usage mode, so a mode added later
// refreshes with whichever track it declares and no call site changes.
// Returns how many rows actually had ticks, for the log line.
function clearUses(tracks) {
  let n = 0;
  ABILITY_LISTS.forEach(key => {
    (state[key] || []).forEach(item => {
      if (!tracks.includes(usageTrack(item))) return;
      if (Object.keys(item.used || {}).length
          || Object.keys(item.desperate || {}).length) n++;
      item.used = {};
      item.desperate = {};
    });
  });
  return n;
}

// Rolled fresh each arc, so both tracks go — rolled-but-unspent and spent.
function clearIconTracks() {
  let n = 0;
  (state.icons || []).forEach(ic => {
    if (Object.keys(ic.used || {}).length || Object.keys(ic.available || {}).length) n++;
    ic.used = {};
    ic.available = {};
  });
  return n;
}

function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

// ── RESTS ──────────────────────────────────────────────────────
// A rest touches more of the sheet than any other button and none of it is
// undoable, so each says what it will do in three places that must agree: the
// tooltip, the confirm, and the log entry after. One list read three ways —
// the log swaps in what actually changed.
const REST_PLANS = {
  quick: {
    label: 'Quick Rest',
    lead: 'Between battles:',
    ask: 'Take a quick rest?',
    effects: [
      'Clears every skull except the first',
      'Refreshes every per-battle ability',
      'Rolls to recharge each spent Recharge ability',
      'Clears temp HP and all conditions',
      'Resets the escalation die',
      'Ends any class effect that stops with the battle (rage, bravado…)',
    ],
  },
  full: {
    label: 'Full Heal-Up',
    lead: 'Ends the arc:',
    ask: 'Take a full heal-up?',
    effects: [
      'Sets current HP to max and clears temp HP',
      'Restores every recovery',
      'Clears every skull',
      'Refreshes every per-battle, recharge and per-arc ability',
      'Resets every icon relationship',
      'Restocks potions at your current level',
      'Clears all conditions and resets the escalation die',
      'Ends any class effect that stops with the battle',
    ],
  },
};

function restBullets(plan) { return plan.effects.map(e => '• ' + e).join('\n'); }
function restTooltip(plan) { return plan.lead + '\n' + restBullets(plan); }
// Native, like New Sheet's: a rest is rare enough that a plain browser prompt
// is the honest cost.
function confirmRest(plan) {
  return confirm(plan.ask + '\n\n' + restBullets(plan) + '\n\nThis cannot be undone.');
}
// One line per thing that actually changed — a rest that found nothing to do
// says so rather than logging a list of zeroes.
function logRest(plan, done) {
  logAction(plan.label, done.length
    ? done.map(d => '• ' + d).join('\n')
    : 'Nothing needed refreshing');
}

// Unticking writes `false` rather than removing the key, so counting keys
// would over-report.
function clearCheckboxes(re) {
  let n = 0;
  Object.keys(state.checkboxes).forEach(key => {
    if (!re.test(key)) return;
    if (state.checkboxes[key]) n++;
    delete state.checkboxes[key];
  });
  return n;
}

function quickRest() {
  if (!confirmRest(REST_PLANS.quick)) return;
  const done = [];
  // skull_0 survives — a lasting wound that carries across rests.
  const skulls = clearCheckboxes(/^skull_(?!0$)\d+$/);
  if (skulls) done.push(plural(skulls, 'skull', 'skulls') + ' cleared (the first is kept)');
  const refreshed = clearUses(['battle']);
  if (refreshed) done.push(plural(refreshed, 'per-battle ability', 'per-battle abilities') + ' refreshed');
  const byHand = rollRecharges(done);
  endBattle(done);
  renderSkulls();
  renderAbilityLists();
  logRest(REST_PLANS.quick, done);
  saveNow();
  showToast('Quick rest' + (byHand.length ? ' — roll to recharge ' + byHand.join(', ') : ''));
}

// One d20 per spent Recharge ability. With the dice roller hidden the player
// rolls their own, so nothing is rolled and the names come back instead.
function rollRecharges(done) {
  const byHand = [];
  ABILITY_LISTS.filter(abilityListVisible).forEach(key => {
    (state[key] || []).forEach(item => {
      if (usageMode(item) !== 'recharge' || unspentUses(item)) return;
      const target = rechargeTarget(item);
      const name = (item.name || '').trim() || abilityTag(key);
      if (state.prefs.diceRoller === false) {
        byHand.push(`${name} (${target}+)`);
        return;
      }
      const n = rollDie(20);
      if (n >= target) item.used = {};
      done.push(`${name} ${n >= target ? 'recharged' : 'still spent'} (rolled ${n}, needs ${target}+)`);
    });
  });
  return byHand;
}

// What ends with a battle, whichever rest follows it: a heal-up taken
// straight after a fight ends that fight too.
function endBattle(done) {
  const temp = intOrZero(state.fields.temp_hp);
  if (temp) done.push(temp + ' temp HP cleared');
  state.fields.temp_hp = '';
  setFieldDom('temp_hp');
  // Conditions run out at the end of a battle, not at the end of an arc.
  const conds = Object.keys(state.activeConditions || {}).length;
  if (conds) done.push(plural(conds, 'condition', 'conditions') + ' cleared');
  state.activeConditions = {};
  // The die climbs within a battle and starts the next one at zero.
  const escalation = state.escalation || 0;
  state.escalation = 0;
  if (escalation) done.push('Escalation die → 0 (was ' + escalation + ')');
  renderConditions();
  renderEscalation();
  classHook('onQuickRest');
}

function fullHealUp() {
  if (!confirmRest(REST_PLANS.full)) return;
  const done = [];
  // Potions are restocked, not refreshed: the stock fields are level-derived,
  // so clearing the ticks *is* the restock, at whatever level you are now.
  const skulls = clearCheckboxes(/^skull_\d+$/);
  const recs = clearCheckboxes(/^rec_\d+$/);
  const potionTicks = clearCheckboxes(/^potion_[a-z]+_\d+$/);
  // If max is blank, leave current blank rather than writing stale data.
  const max = state.fields.max_hp || '';
  const prevHp = state.fields.current_hp || '';
  state.fields.current_hp = max;
  setFieldDom('current_hp');
  // The log reports changes, not intentions.
  if (max !== prevHp) {
    done.push(max
      ? 'Current HP → ' + max + (prevHp ? ' (was ' + prevHp + ')' : '')
      : 'Current HP cleared (no Max HP set)');
  }
  if (recs) done.push(plural(recs, 'recovery', 'recoveries') + ' restored');
  if (skulls) done.push(plural(skulls, 'skull', 'skulls') + ' cleared');
  // Ends the arc, so per-battle *and* per-arc trackers go, icons included.
  const refreshed = clearUses(['battle', 'recharge', 'arc']);
  if (refreshed) done.push(plural(refreshed, 'ability', 'abilities') + ' refreshed');
  const iconsReset = clearIconTracks();
  if (iconsReset) done.push(plural(iconsReset, 'icon relationship', 'icon relationships') + ' reset');
  endBattle(done);
  renderSkulls();
  renderRecoveries();
  renderPotions();
  renderAbilityLists();
  renderIcons();
  classHook('onFullHeal');
  updateHpState();
  // Read after the ticks are gone, so it is the stock they now have.
  if (potionTicks) {
    const potions = potionSummary();
    done.push(potions ? 'Potions restocked (' + potions + ')'
                      : plural(potionTicks, 'potion tick', 'potion ticks') + ' cleared');
  }
  logRest(REST_PLANS.full, done);
  saveNow();
  showToast('Fully healed');
}

// Staggered, down and dead are read off current HP alone: temp HP sits on
// top of it and moves no threshold. The card says which it is; what that
// costs is the player's to know.
function updateHpState() {
  const card = document.getElementById('hp-current-card');
  const label = document.getElementById('hp-current-label');
  if (!card || !label) return;
  const cur = intOrNull(state.fields.current_hp);
  const stag = intOrNull(state.fields.staggered);
  const dead = intOrNull(state.fields.dead);
  let cls = '', text = 'Current HP';
  if (cur !== null) {
    if (dead !== null && cur <= dead) { cls = 'dead'; text = 'Dead'; }
    else if (cur <= 0) { cls = 'down'; text = 'Down'; }
    else if (stag !== null && cur <= stag) { cls = 'staggered'; text = 'Staggered'; }
  }
  ['staggered', 'down', 'dead'].forEach(k => card.classList.toggle(k, cls === k));
  label.textContent = text;
  const save = document.getElementById('death-save-btn');
  if (save) save.hidden = cls !== 'down';
}

// The reverse of the input listener's sync, for actions that mutate fields
// directly.
function setFieldDom(key) {
  const node = document.querySelector(`[data-field="${key}"]`);
  if (node) node.value = state.fields[key] || '';
}

// 13A: healing a character below 0 counts up from 0, not from the negative.
// Capped at max HP when there is one. Returns the new current HP.
function healBy(n) {
  const maxHp = intOrNull(state.fields.max_hp);
  let cur = Math.max(0, intOrZero(state.fields.current_hp)) + n;
  if (maxHp !== null && cur > maxHp) cur = maxHp;
  state.fields.current_hp = String(cur);
  setFieldDom('current_hp');
  updateHpState();
  return cur;
}

// ── DAMAGE / HEAL QUICK-APPLY ───────────────────────────────────────
function hpAdjustAmount() {
  const inp = document.getElementById('hp-adjust-amt');
  const n = parseInt(inp.value, 10);
  if (isNaN(n) || n <= 0) { showToast('Enter an amount first'); return null; }
  inp.value = '';
  return n;
}

// "47/60"-style suffix for log lines; just "47" when max HP is unknown.
function hpFraction(cur) {
  const maxHp = intOrNull(state.fields.max_hp);
  return cur + (maxHp !== null ? '/' + maxHp : '');
}

function applyDamage() {
  const n = hpAdjustAmount();
  if (n === null) return;
  collectState();
  let temp = intOrZero(state.fields.temp_hp);
  let remaining = n;
  const absorbed = Math.min(temp, remaining);
  temp -= absorbed;
  remaining -= absorbed;
  const before = intOrZero(state.fields.current_hp);
  const cur = before - remaining;
  const dropped = before > 0 && cur <= 0;
  state.fields.temp_hp = temp ? String(temp) : '';
  state.fields.current_hp = String(cur);
  setFieldDom('temp_hp');
  setFieldDom('current_hp');
  updateHpState();
  logAction('Damage taken',
    (absorbed ? `${absorbed} soaked by temp HP · ` : '') + `HP → ${hpFraction(cur)}`
    + (dropped ? ' · down: mark a skull' : ''),
    '−' + n);
  saveNow();
  showToast((absorbed ? `−${n} (${absorbed} soaked by temp HP)` : `−${n} HP`)
    + (dropped ? ' — you’re down: mark a skull' : ''));
}

function applyHeal() {
  const n = hpAdjustAmount();
  if (n === null) return;
  collectState();
  const cur = healBy(n);
  logAction('Healed', `HP → ${hpFraction(cur)}`, '+' + n);
  saveNow();
  showToast(`+${n} HP`);
}

// ── DICE ROLLER ─────────────────────────────────────────────────────
function rollDie(sides) { return Math.floor(Math.random() * sides) + 1; }

// Roll an "NdX+B" expression (reuses parseRecoveryDice). Returns
// { rolls, bonus, total } or null if unparseable / absurdly large.
function rollExpr(str) {
  const d = parseRecoveryDice(str);
  if (!d || d.count > 50 || d.sides > 1000 || d.sides < 1) return null;
  const rolls = [];
  let sum = 0;
  for (let i = 0; i < d.count; i++) {
    const v = rollDie(d.sides);
    rolls.push(v);
    sum += v;
  }
  return { rolls, bonus: d.bonus, total: sum + d.bonus };
}
function exprDetail(expr, r) {
  return `${expr}: [${r.rolls.join(', ')}]` + (r.bonus ? ' ' + signed(r.bonus) : '');
}

// A preference like the tray's position, not a fact about the DOM: a roll that
// pops it open should leave it open after a reload.
function applyTrayOpen() {
  const tray = trayEl();
  if (!tray) return;
  const open = !!(state.prefs && state.prefs.trayOpen);
  tray.classList.toggle('collapsed', !open);
  document.getElementById('dice-tray-head').setAttribute('aria-expanded', open ? 'true' : 'false');
  document.getElementById('dice-tray-caret').textContent = open ? '▾' : '▸';
  applyTrayGeometry();
}

function setTrayOpen(open) {
  if (!state.prefs) normalizePrefs(state);
  const changed = state.prefs.trayOpen !== !!open;
  state.prefs.trayOpen = !!open;
  applyTrayOpen();
  // Every roll opens the tray; only a real change is worth a save.
  if (changed) saveNow();
}

function openDiceTray() { setTrayOpen(true); }
function toggleDiceTray() { setTrayOpen(!(state.prefs && state.prefs.trayOpen)); }

// ── DICE TRAY AS A WINDOW ───────────────────────────────────────
// Drag the header to move it, the corner grip to resize it. The four numbers
// live in `state.prefs.tray`, so a layout survives a reload and rides along in
// a saved file — clamped back into view on arrival, since a sheet can be
// opened on a smaller screen than it was saved on. No stored geometry means
// the corner the stylesheet gives it.
const TRAY_MIN_W = 240;   // narrower and the quick-roll buttons wrap
const TRAY_MIN_H = 170;   // header, escalation row, buttons, one log entry
const TRAY_EDGE  = 8;     // never let the whole of an edge leave the viewport
// The open height a tray takes the first time it is moved while collapsed:
// it has no open height to measure yet, and this is the CSS one.
const TRAY_OPEN_H = 340;

function trayEl() { return document.getElementById('dice-tray'); }
function trayGeom() { return (state.prefs && state.prefs.tray) || null; }

// Size is clamped to the viewport; position to what is actually on screen, so
// a collapsed tray can sit lower than an open one. Opening clamps again.
function clampTray(g) {
  const tray = trayEl();
  const vw = window.innerWidth, vh = window.innerHeight;
  g.w = Math.max(TRAY_MIN_W, Math.min(g.w, vw - TRAY_EDGE * 2));
  g.h = Math.max(TRAY_MIN_H, Math.min(g.h, vh - TRAY_EDGE * 2));
  let w = g.w, h = g.h;
  if (tray && tray.classList.contains('collapsed')) {
    const r = tray.getBoundingClientRect();
    w = r.width; h = r.height;
  }
  g.x = Math.round(Math.max(TRAY_EDGE, Math.min(g.x, vw - w - TRAY_EDGE)));
  g.y = Math.round(Math.max(TRAY_EDGE, Math.min(g.y, vh - h - TRAY_EDGE)));
}

const TRAY_GEOM_PROPS = ['left', 'top', 'right', 'bottom', 'width', 'height'];

function applyTrayGeometry() {
  const tray = trayEl();
  if (!tray) return;
  const g = trayGeom();
  if (!g) {
    TRAY_GEOM_PROPS.forEach(prop => tray.style.removeProperty(prop));
    tray.classList.remove('sized');
    return;
  }
  clampTray(g);
  // Anchored top-left once moved: mixing that with the stylesheet's
  // bottom-left corner makes a resize grow in the wrong direction.
  tray.style.left = g.x + 'px';
  tray.style.top = g.y + 'px';
  tray.style.right = 'auto';
  tray.style.bottom = 'auto';
  // A collapsed tray is exactly its header; the stored size waits.
  const open = !tray.classList.contains('collapsed');
  if (open) { tray.style.width = g.w + 'px'; tray.style.height = g.h + 'px'; }
  else { tray.style.removeProperty('width'); tray.style.removeProperty('height'); }
  tray.classList.toggle('sized', open);
}

// The first drag turns the corner-anchored tray into a positioned one.
// Measuring it first is what makes that conversion move nothing.
function trayGeomForEdit() {
  if (!state.prefs) normalizePrefs(state);
  if (state.prefs.tray) return state.prefs.tray;
  const tray = trayEl();
  const r = tray.getBoundingClientRect();
  const open = !tray.classList.contains('collapsed');
  state.prefs.tray = {
    x: Math.round(r.left), y: Math.round(r.top),
    w: Math.round(r.width), h: open ? Math.round(r.height) : TRAY_OPEN_H,
  };
  return state.prefs.tray;
}

function resetTrayGeometry() {
  if (!state.prefs) normalizePrefs(state);
  if (!state.prefs.tray) return;
  state.prefs.tray = null;
  applyTrayGeometry();
  showToast('Dice tray back in its corner');
  saveNow();
}

// One drag state for both gestures — they differ only in what the pointer's
// travel is added to. `moved` is what keeps a plain click on the header a
// toggle.
let _trayDrag = null;
const TRAY_DRAG_SLOP = 4;

function trayPointerDown(mode, e) {
  if (e.button) return;
  if (!trayEl()) return;
  _trayDrag = { mode, id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false,
                g: null, ox: 0, oy: 0 };
  e.currentTarget.setPointerCapture(e.pointerId);
  // A resize means nothing else, so it doesn't wait for the slop.
  if (mode === 'size') trayDragBegin();
}

function trayDragBegin() {
  const d = _trayDrag;
  d.moved = true;
  d.g = trayGeomForEdit();
  d.ox = d.mode === 'move' ? d.g.x : d.g.w;
  d.oy = d.mode === 'move' ? d.g.y : d.g.h;
  trayEl().classList.add(d.mode === 'move' ? 'dragging' : 'resizing');
  applyTrayGeometry();
}

function trayPointerMove(e) {
  const d = _trayDrag;
  if (!d || e.pointerId !== d.id) return;
  const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
  if (!d.moved) {
    if (Math.abs(dx) < TRAY_DRAG_SLOP && Math.abs(dy) < TRAY_DRAG_SLOP) return;
    trayDragBegin();
  }
  if (d.mode === 'move') { d.g.x = d.ox + dx; d.g.y = d.oy + dy; }
  else { d.g.w = d.ox + dx; d.g.h = d.oy + dy; }
  applyTrayGeometry();
}

// Set while a drag ends, so the click the browser sends afterwards doesn't
// also collapse the tray. Cleared by that click, and by the next press.
let _traySuppressClick = false;

function trayPointerUp(e) {
  const d = _trayDrag;
  if (!d || e.pointerId !== d.id) return;
  _trayDrag = null;
  trayEl().classList.remove('dragging', 'resizing');
  if (!d.moved) return;
  _traySuppressClick = d.mode === 'move';
  applyTrayGeometry();
  saveNow();
}

function trayHeadClick() {
  if (_traySuppressClick) { _traySuppressClick = false; return; }
  toggleDiceTray();
}

function wireDiceTrayWindow() {
  const head = document.getElementById('dice-tray-head');
  const grip = document.getElementById('dice-tray-grip');
  if (!head) return;
  head.addEventListener('click', trayHeadClick);
  // Both clicks of a double-click reach the toggle and cancel out: the reset
  // is about where the tray is, not whether it is open.
  head.addEventListener('dblclick', resetTrayGeometry);
  head.addEventListener('pointerdown', e => { _traySuppressClick = false; trayPointerDown('move', e); });
  head.addEventListener('pointermove', trayPointerMove);
  head.addEventListener('pointerup', trayPointerUp);
  head.addEventListener('pointercancel', trayPointerUp);
  if (grip) {
    grip.addEventListener('pointerdown', e => trayPointerDown('size', e));
    grip.addEventListener('pointermove', trayPointerMove);
    grip.addEventListener('pointerup', trayPointerUp);
    grip.addEventListener('pointercancel', trayPointerUp);
  }
  // A shrinking viewport would put a tray parked at the edge out of reach.
  window.addEventListener('resize', () => { if (trayGeom()) applyTrayGeometry(); });
  // The header is set in a webfont, so its collapsed width — what a parked
  // tray clamps against — isn't final until that font arrives.
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { if (trayGeom()) applyTrayGeometry(); });
  }
}

// Newest on top, capped at 30, and pops the tray open. Not persisted — it's
// table chatter, not character data.
function logRoll(title, detail, total, cls) {
  openDiceTray();
  const log = document.getElementById('roll-log');
  log.prepend(el('div', { class: 'roll-entry' + (cls ? ' ' + cls : '') },
    el('div', { class: 'roll-entry-main' },
      el('div', { class: 'roll-entry-title', title: title }, title),
      detail ? el('div', { class: 'roll-entry-detail' }, detail) : null
    ),
    (total === '' || total === null || total === undefined)
      ? null
      : el('div', { class: 'roll-entry-total' }, String(total))
  ));
  while (log.children.length > 30) log.removeChild(log.lastChild);
}
// Automated actions (damage, rests, …) log here too, so every button that
// mutates state leaves a visible summary.
function logAction(title, detail, value) {
  logRoll(title, detail, value === undefined ? '' : value, 'action');
}

// Reports the natural die (13A cares about even/odd triggers), flags nat 1/20,
// and adds the escalation die for attacks only — an active Fear pill blocks
// it. `opts.critFrom` widens the crit range.
function rollD20(title, bonus, opts = {}) {
  const critFrom = opts.critFrom || 20;
  const nat = rollDie(20);
  const fearBlocked = !!(opts.escalation && state.activeConditions && state.activeConditions.fear);
  const esc = (opts.escalation && !fearBlocked) ? (state.escalation || 0) : 0;
  const total = nat + bonus + esc;
  const parts = [`d20: ${nat} (${nat % 2 === 0 ? 'even' : 'odd'})`];
  // A named breakdown replaces the lump bonus where the player still owes the
  // roll something the sheet can't know — see the background button.
  if (opts.breakdown) opts.breakdown.forEach(([label, v]) => { if (v) parts.push(`${label} ${signed(v)}`); });
  else if (bonus) parts.push(signed(bonus));
  if (esc) parts.push(`esc +${esc}`);
  if (fearBlocked && (state.escalation || 0) > 0) parts.push('fear: no esc');
  if (critFrom < 20) parts.push(`crit ${critFrom}+`);
  let cls = '';
  if (nat >= critFrom) { cls = 'crit'; title += ' — CRIT!'; }
  else if (nat === 1) { cls = 'fumble'; title += ' — natural 1 😔'; }
  logRoll(title, parts.join('  '), total + (opts.totalNote || ''), cls);
}

function rollAttack(weaponField, fallbackTitle, bonusField) {
  collectState();
  rollD20(state.fields[weaponField] || fallbackTitle,
          intOrZero(state.fields[bonusField]), { escalation: true });
}

function rollDamage(field, title) {
  collectState();
  const expr = (state.fields[field] || '').trim();
  const r = rollExpr(expr);
  if (!r) { showToast('Set damage like "2d6+3" first'); return; }
  logRoll(title, exprDetail(expr, r), r.total);
}

// A recovery always heals at least 1, whatever a negative Con does to the roll.
function recoveryHeal(r) { return Math.max(1, r.total); }

// Spend the next unspent recovery, roll it, and apply the healing. Returns
// what to log, or { error } having changed nothing.
function spendRecovery() {
  const expr = (state.fields.recovery_dice || '').trim();
  const r = rollExpr(expr);
  if (!r) return { error: 'Set Recovery Dice (e.g. "3d8+2") first' };
  const max = maxRecoveries();
  const slot = firstUnspent('rec_', max);
  if (slot === -1) return { error: 'No recoveries left!' };
  state.checkboxes['rec_' + slot] = true;
  const healed = recoveryHeal(r);
  const cur = healBy(healed);
  renderRecoveries();
  return { healed, left: max - slot - 1,
           detail: `${exprDetail(expr, r)} · HP → ${hpFraction(cur)}` };
}

function rollRecovery() {
  collectState();
  const rec = spendRecovery();
  if (rec.error) { showToast(rec.error); return; }
  logRoll(`Recovery (${rec.left} left)`, rec.detail, '+' + rec.healed);
  saveNow();
}

// 15 or less is another skull; 16+ spends a recovery and gets you up, and a 20
// leaves you your turn as well.
function rollDeathSave() {
  collectState();
  const n = rollDie(20);
  if (n < 16) {
    const max = maxSkulls();
    const slot = firstUnspent('skull_', max);
    if (slot !== -1) state.checkboxes['skull_' + slot] = true;
    const count = spentCount('skull_', max);
    renderSkulls();
    logRoll('Death save — ' + (count >= max ? 'your last skull' : 'failed'),
            `d20: ${n} · skull ${count} of ${max}`, n, 'fumble');
  } else {
    const rec = spendRecovery();
    logRoll('Death save — ' + (n === 20 ? 'up, and you can act this turn' : 'up, but your turn ends'),
            `d20: ${n} · ` + (rec.error ? rec.error + ' Heal by hand.'
              : `${rec.detail} · ${plural(rec.left, 'recovery', 'recoveries')} left`),
            n, 'crit');
  }
  saveNow();
}

// A potion spends a potion *and* a recovery: you heal the recovery's worth
// plus the potion's dice, up to the tier's cap. With no recoveries left it
// declines rather than half-working — the potion is still there to spend by
// hand.
function drinkPotion(tier) {
  const t = POTION_TIERS.find(x => x.key === tier);
  if (!t) return;
  collectState();
  const expr = (state.fields.recovery_dice || '').trim();
  const rec = rollExpr(expr);
  if (!rec) { showToast('Set Recovery Dice (e.g. "3d8+2") first'); return; }
  const stock = potionStock(tier);
  const slot = firstUnspent(potionPrefix(tier), stock);
  if (slot === -1) { showToast('No ' + t.label.toLowerCase() + ' potions left!'); return; }
  const maxRec = maxRecoveries();
  const recSlot = firstUnspent('rec_', maxRec);
  if (recSlot === -1) { showToast('No recoveries left — a potion spends one'); return; }
  const potion = rollExpr(t.bonus);
  const rolled = recoveryHeal(rec) + potion.total;
  const healed = t.cap === null ? rolled : Math.min(rolled, t.cap);
  state.checkboxes[potionPrefix(tier) + slot] = true;
  state.checkboxes['rec_' + recSlot] = true;
  const cur = healBy(healed);
  renderPotions();
  renderRecoveries();
  logRoll(`${t.label} potion (${stock - slot - 1} left)`,
          `${exprDetail(expr, rec)} · ${exprDetail(t.bonus, potion)}`
          + (healed < rolled ? ` · capped at ${t.cap}` : '')
          + ` · HP → ${hpFraction(cur)}`
          + ` · ${plural(maxRec - recSlot - 1, 'recovery', 'recoveries')} left`,
          '+' + healed);
  saveNow();
}

// Nd6, each 5 or 6 earning a use. This roll only *earns* uses — spending one
// is an ordinary d20, so the log says "gained" and totals in ticks rather than
// a bare number that could be read either way. Whether a use comes with a
// twist is decided when it's played — that's the 3-state "available" track.
function rollIconDice(i) {
  const ic = state.icons[i];
  const n = Math.min(Math.max(parseInt(ic.dice) || 0, 0), 3);
  if (!n) { showToast('Set the number of dice first'); return; }
  const rolls = [];
  for (let k = 0; k < n; k++) rolls.push(rollDie(6));
  const gained = rolls.filter(v => v >= 5).length;
  logRoll(`${ic.name || 'Icon'} — ${gained ? plural(gained, 'use', 'uses') + ' gained!' : 'nothing gained'}`,
          `${n}d6: [${rolls.join(', ')}]  each 5–6 earns a use`,
          gained ? '✓'.repeat(gained) : '—',
          gained ? 'crit' : '');
}

function rollSave(label, target) {
  const n = rollDie(20);
  logRoll(`${label} (${target}+) — ` + (n >= target ? 'success' : 'failed'), `d20: ${n}`,
          n, n >= target ? 'crit' : 'fumble');
}

// 11+, at −1 for each engaged enemy past the first. The sheet doesn't know how
// many there are, so it says how many this roll gets you away from.
function rollDisengage() {
  const n = rollDie(20);
  const foes = n - 10;
  logRoll('Disengage — ' + (foes > 0 ? 'success' : 'failed'),
          `d20: ${n}` + (foes > 0 ? ` · enough for up to ${plural(foes, 'enemy', 'enemies')}` : ''),
          n, foes > 0 ? 'crit' : 'fumble');
}

const ROLL_HANDLERS = {
  d20:    () => rollD20('d20', 0),
  d20esc: () => rollD20('d20 + escalation', 0, { escalation: true }),
  d6:     () => logRoll('d6', '', rollDie(6)),
  '2d6':  () => { const a = rollDie(6), b = rollDie(6); logRoll('2d6', `${a} + ${b}`, a + b); },
  save6:     () => rollSave('Easy save', 6),
  save11:    () => rollSave('Save', 11),
  save16:    () => rollSave('Hard save', 16),
  disengage: rollDisengage,
  init:            () => { collectState(); rollD20('Initiative', intOrZero(state.fields.initiative)); },
  melee_atk:       () => rollAttack('melee_weapon', 'Melee attack', 'melee_vs_ac'),
  ranged_atk_near: () => rollAttack('ranged_weapon', 'Ranged attack (near)', 'ranged_vs_ac_near'),
  ranged_atk_far:  () => rollAttack('ranged_weapon', 'Ranged attack (far)', 'ranged_vs_ac_far'),
  melee_dmg:       () => rollDamage('melee_damage', 'Melee damage'),
  ranged_dmg:      () => rollDamage('ranged_damage', 'Ranged damage'),
};

// Persisted in state.escalation (0–6). Attack rolls add it automatically.
function renderEscalation() {
  const v = state.escalation || 0;
  const big = document.getElementById('esc-value');
  const mini = document.getElementById('esc-mini-value');
  if (big) big.textContent = v;
  if (mini) mini.textContent = v;
}
function bumpEscalation(delta) {
  state.escalation = Math.min(6, Math.max(0, (state.escalation || 0) + delta));
  renderEscalation();
  saveNow();
}

// Standard 13A 2e conditions as toggleable chips, tooltips carrying the rules
// reminder. How long one lasts is up to the attack that caused it. Active keys persist in state.activeConditions.
const CONDITIONS = [
  { key: 'charmed',    label: 'Charmed',    tip: 'You can\'t attack. Ends if an enemy attacks you.' },
  { key: 'confused',   label: 'Confused',   tip: 'No actions when it isn\'t your turn. On your turn, make a half-damage no-trigger attack against a random nearby ally.' },
  { key: 'dazed',      label: 'Dazed',      tip: '−4 to attacks.' },
  { key: 'fear',       label: 'Fear',       tip: '−4 to attacks and you can\'t use the escalation die.' },
  { key: 'grabbed',    label: 'Grabbed',    tip: 'Engaged with the grabber: no opportunity attacks, and you can\'t move away unless you teleport, pop free or disengage. Usually takes automatic damage each turn.' },
  { key: 'helpless',   label: 'Helpless',   tip: '−4 to defenses, and you can be the target of a coup de grace.' },
  { key: 'hindered',   label: 'Hindered',   tip: 'No spells, powers or limited-use abilities, and only no-trigger attacks. You can still move, rally and drink potions.' },
  { key: 'shocked',    label: 'Shocked',    tip: 'Roll every d20 twice and use the lower. Abilities that let you roll extra d20s don\'t work.' },
  { key: 'stuck',      label: 'Stuck',      tip: 'You can\'t move, disengage, pop free or be moved. You can teleport.' },
  { key: 'stunned',    label: 'Stunned',    tip: '−4 to defenses and no actions. At the start of your turn, a hard save (16+) lets you take one action.' },
  { key: 'vulnerable', label: 'Vulnerable', tip: 'Attacks against you deal extra damage, hit or miss: double the attacker\'s level, or triple on a crit (mooks: just their level). None on a natural 1.' },
  { key: 'weakened',   label: 'Weakened',   tip: '−4 to attacks and defenses. Penalties from conditions don\'t stack.' },
];

function renderConditions() {
  const wrap = document.getElementById('cond-pills');
  if (!wrap) return;
  wrap.innerHTML = '';
  CONDITIONS.forEach(c => {
    const active = !!state.activeConditions[c.key];
    const pill = el('div', {
      class: 'cond-pill' + (active ? ' active' : ''),
      role: 'checkbox', tabindex: '0',
      'aria-checked': active ? 'true' : 'false',
      title: c.tip
    }, c.label);
    pill.addEventListener('click', () => {
      const next = !state.activeConditions[c.key];
      if (next) state.activeConditions[c.key] = true;
      else delete state.activeConditions[c.key];
      pill.classList.toggle('active', next);
      pill.setAttribute('aria-checked', next ? 'true' : 'false');
      saveNow();
    });
    wrap.appendChild(pill);
  });
}

function resetSheet() {
  if (!confirm('Start a new blank sheet? Any unsaved changes will be lost.')) return;
  // Settings (theme, prefs) survive a reset; only character data is cleared.
  state = Object.assign(blankState(), { theme: state.theme, prefs: state.prefs });
  try { localStorage.removeItem(STORAGE_KEY); } catch(e) {}
  applyState();
  seedBlankRows();
  showToast('New sheet');
}

// An empty list gets one row to type into — two for backgrounds.
function seedBlankRows() {
  if (state.backgrounds.length === 0) { addBackground(); addBackground(); }
  if (state.icons.length === 0) { addIcon(); }
  if (state.kinPowers.length === 0) { addKinPower(); }
  if (state.features.length === 0) { addFeature(); }
  if (state.talents.length === 0) { addTalent(); }
  if (state.powers.length === 0) { addPower(); }
  if (state.spells.length === 0) { addSpell(); }
  if (state.magicItems.length === 0) { addMagicItem(); }
  if (state.feats.length === 0) { addFeat(); }
}


document.addEventListener('input', (e) => {
  if (e.target.tagName === 'TEXTAREA') autoGrow(e.target);
  if (e.target.dataset && e.target.dataset.field) {
    const key = e.target.dataset.field;
    // Synchronous, or recomputeDerived reads the last saved value.
    state.fields[key] = e.target.value;
    // Only when the edited field actually feeds a derived value — typing in
    // `notes` shouldn't walk DERIVED_FIELDS.
    if (DERIVED_SOURCES.has(key)) recomputeDerived();
    // Swaps the whole class-module layer; nothing is cleared.
    if (key === 'class') renderClassContent({ notify: true });
    // Not derived sources, but the autosave below would redraw the battle
    // helper 400ms late.
    if (['current_hp', 'temp_hp', 'staggered', 'dead', 'max_hp'].includes(key)) {
      updateHpState();
      renderBattleHelperBody();
    }
  }
  autoSave();
});

// Space / Enter toggle any focused custom checkbox, switch or button.
document.addEventListener('keydown', (e) => {
  if (e.key !== ' ' && e.key !== 'Enter') return;
  const el = e.target;
  if (!el || !el.getAttribute) return;
  const role = el.getAttribute('role');
  if (role !== 'checkbox' && role !== 'switch' && role !== 'button') return;
  e.preventDefault();
  el.click();
});

// Only after the value is committed (blur / Enter), so typing "12" doesn't
// briefly redraw with one box.
document.addEventListener('change', (e) => {
  if (!e.target.dataset) return;
  if (e.target.dataset.field === 'max_recoveries') renderRecoveries();
  if (/^potions_/.test(e.target.dataset.field || '')) renderPotions();
});

// Load from localStorage on init. Gated on the same check the file loader
// makes: a stored blob that parses but isn't a sheet was assigned to `state`
// regardless. A stored `null` then threw on the first dereference below, and
// this try swallowed it — leaving `state` as null for the init further down,
// which died outside the try and took the whole page with it. Anything else
// shaped wrong (an array, a hand-edited file) came through as a sheet with no
// fields. Neither is recoverable, so an unusable blob is now left where it is
// and the sheet opens blank.
try {
  const saved = localStorage.getItem(STORAGE_KEY);
  const parsed = saved ? JSON.parse(saved) : null;
  if (isSheetData(parsed)) state = normalizeState(parsed);
} catch(e) {}

// Wired here rather than with inline onclick, so the markup stays CSP-friendly
// and every entry point that mutates state is listed in one place.
function wireStaticHandlers() {
  const ACTIONS = {
    'add-background': addBackground,
    'add-icon':       addIcon,
    'add-kin-power':  () => addAbilityRow(addKinPower, 'kinPowers'),
    'add-feature':    () => addAbilityRow(addFeature, 'features'),
    'add-talent':     () => addAbilityRow(addTalent, 'talents'),
    'add-power':      () => addAbilityRow(addPower, 'powers'),
    'add-spell':      () => addAbilityRow(addSpell, 'spells'),
    'add-magic-item': () => addAbilityRow(addMagicItem, 'magicItems'),
    'add-feat':       addFeat,
    'quick-rest':     quickRest,
    'full-heal':      fullHealUp,
    'hp-damage':      applyDamage,
    'hp-heal':        applyHeal,
    'roll-recovery':  rollRecovery,
    'death-save':     rollDeathSave,
  };
  // One drink action per tier, generated from POTION_TIERS.
  POTION_TIERS.forEach(t => { ACTIONS['drink-' + t.key] = () => drinkPotion(t.key); });
  document.querySelectorAll('[data-action]').forEach(btn => {
    const fn = ACTIONS[btn.dataset.action];
    if (fn) btn.addEventListener('click', fn);
  });
  // Static roll buttons (attacks, damage, initiative, dice-tray quick rolls).
  document.querySelectorAll('[data-roll]').forEach(btn => {
    const fn = ROLL_HANDLERS[btn.dataset.roll];
    if (fn) btn.addEventListener('click', fn);
  });
  wireDiceTrayWindow();
  wirePowerDialog();
  wireBonusDialog();
  document.querySelectorAll('[data-action="quick-rest"]').forEach(b => { b.title = restTooltip(REST_PLANS.quick); });
  document.querySelectorAll('[data-action="full-heal"]').forEach(b => { b.title = restTooltip(REST_PLANS.full); });
  document.getElementById('bh-rail').addEventListener('click', toggleBattleHelper);
  document.getElementById('esc-plus').addEventListener('click', () => bumpEscalation(1));
  document.getElementById('esc-minus').addEventListener('click', () => bumpEscalation(-1));
  document.getElementById('esc-reset').addEventListener('click', () => {
    state.escalation = 0; renderEscalation(); saveNow();
  });
  // Enter applies damage — the common case in play.
  document.getElementById('hp-adjust-amt').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); applyDamage(); }
  });
  Object.entries(PREF_SWITCHES).forEach(([key, cfg]) => {
    const sw = document.getElementById(cfg.id);
    if (sw) sw.addEventListener('click', () => togglePref(key));
  });
  document.getElementById('pref-fixed-layout').addEventListener('click', toggleFixedLayout);
  const armorSwitch = document.getElementById('armor-no-penalty');
  if (armorSwitch) armorSwitch.addEventListener('click', toggleArmorPenalty);
  document.getElementById('theme-select').addEventListener('change', e => setTheme(e.target.value));
  document.getElementById('btn-save').addEventListener('click', saveToFile);
  document.getElementById('btn-load').addEventListener('click', () => document.getElementById('load-input').click());
  document.getElementById('btn-reset').addEventListener('click', resetSheet);
  document.getElementById('load-input').addEventListener('change', loadFromFile);
}

// Numeric keypad on mobile, positive integers only. Signed values (mods,
// vs-AC, initiative) and dice notation stay plain text: iOS's numeric keypad
// has no `-`, so those fields would become untypeable.
const NUMERIC_FIELDS = [
  'level',
  'str_score','dex_score','con_score','wis_score','int_score','cha_score',
  'ac','pd','md',
  'max_hp','temp_hp','staggered',
  'max_recoveries','recovery_avg',
  'melee_avg','melee_miss','ranged_avg','ranged_miss',
  'max_spells','max_magic','base_ac','shield',
  'potions_adventurer','potions_champion','potions_epic',
];
function applyInputModes() {
  NUMERIC_FIELDS.forEach(key => {
    const input = document.querySelector(`[data-field="${key}"]`);
    if (input) input.setAttribute('inputmode', 'numeric');
  });
}

// Init
wireStaticHandlers();
populateClassOptions();
populateAbilityOptions();
populateArmorOptions();
applyInputModes();
initLocks();
applyState();
autoGrowAll();
seedBlankRows();
_initializing = false;

// Fallback-font metrics differ enough to mis-wrap text and lock in a too-tall
// height, so re-measure once the webfonts land — and again when a resize moves
// the wrap points.
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(autoGrowAll);
}
window.addEventListener('resize', autoGrowAll);
