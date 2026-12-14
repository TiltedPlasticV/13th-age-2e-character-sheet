// ── RANGER — 13th Age 2e ──  See _template.js for the module API.
(function () {

const RANGER_MIN_STR = 17;
// Choosing Strength only pays off with the score to back it.
function strongStyle(f) {
  return meleeStyle(f) === 'str' && intOrZero(f.str_score) >= RANGER_MIN_STR;
}

registerClass('ranger', {

  defenses: { pd: 11, md: 10 },

  armor: {
    none:   { ac: 10 },
    light:  { ac: 13 },
    heavy:  { ac: 14, atk: -2 },
    shield: { ac: 1, atk: f => strongStyle(f) ? 0 : -2 },
    default: 'light',
  },

  baseHp: 7,
  recoveryDie: f => (strongStyle(f) ? 10 : 6),
  recoveries: f => (strongStyle(f) ? 9 : 8),

  meleeStyle: {
    tip: 'Strength: with Str ' + RANGER_MIN_STR + '+, d10 recovery dice, '
       + '9 recoveries and no shield attack penalty.\n'
       + 'Dexterity: d6 recovery dice, 8 recoveries.\n'
       + 'Also sets your basic melee attack.',
    note: f => meleeStyle(f) === 'dex' ? ''
             : strongStyle(f) ? 'No shield penalty'
             : 'Bonuses need Str ' + RANGER_MIN_STR + '+',
  },
  slots: { recovery: buildMeleeStyle },

  attacks: {
    ranged: { missDamage: true },
  },

});

})();
