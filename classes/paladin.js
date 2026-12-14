// ── PALADIN — 13th Age 2e ──  See _template.js for the module API.
registerClass('paladin', {

  defenses: { pd: 10, md: 12 },

  // Blessing of Heaven: Cha may replace Dex for AC. A higher mod never lowers
  // the middle of three, so the better one is always right and nobody is asked.
  defenseMods: {
    ac: f => ['con_mod',
              intOrZero(f.cha_mod) >= intOrZero(f.dex_mod) ? 'cha_mod' : 'dex_mod',
              'wis_mod'],
  },
  derived: {
    ac: { sources: [...DERIVED_FIELDS.ac.sources, 'cha_mod'], calc: acCalc },
  },

  armor: {
    none:   { ac: 10 },
    light:  { ac: 12 },
    heavy:  { ac: 16 },
    shield: { ac: 1 },
    default: 'heavy',
  },

  baseHp: 8,
  recoveryDie: 10,

  attacks: { ranged: { note: 'Thrown weapons add Strength damage instead of Dexterity.' } },

});
