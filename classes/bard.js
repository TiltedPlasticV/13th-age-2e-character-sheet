// ── BARD — 13th Age 2e ──  See _template.js for the module API.
registerClass('bard', {

  defenses: { pd: 10, md: 11 },

  armor: {
    none:   { ac: 10 },
    light:  { ac: 12 },
    heavy:  { ac: 13, atk: -2 },
    shield: { ac: 1, atk: f => (meleeStyle(f) === 'str' ? 0 : -1) },
    default: 'light',
  },

  baseHp: 7,
  recoveryDie: f => (meleeStyle(f) === 'str' ? 8 : 6),
  recoveries: f => (meleeStyle(f) === 'str' ? 9 : 8),

  meleeStyle: {
    tip: 'Strength: d8 recovery dice, 9 recoveries and no shield attack penalty.\n'
       + 'Dexterity: d6 recovery dice, 8 recoveries.\n'
       + 'Also sets your basic melee attack.',
    note: f => (meleeStyle(f) === 'str' ? 'No shield penalty' : ''),
  },
  slots: { recovery: buildMeleeStyle },

});
