# Rules review: what's left

A check of the sheet against the 13th Age 2e core books, plus *13 True Ways*
(1e) for the commander, druid, monk, necromancer and occultist.

- **HH** = Heroes' Handbook, **GMG** = Gamemaster's Guide, **13TW** = 13 True
  Ways. Page numbers are the printed ones; in the HH PDF, add 18.
- PDFs: `G:\My Drive\D&D\13th Age\Core` and `...\Expansions`.

In each item, **Sheet** is what the code does today and **Rules** is what the
book says.

## Done

- Class numbers: fighter, paladin, bard, druid, ranger, necromancer.
- Max Recoveries is calculated per class (8 unless the class says otherwise).
- Melee Style: one Strength/Dexterity choice for bard, druid and ranger.
- Paladin AC uses the better of Cha and Dex automatically.
- Conditions rewritten for 2e.
- Temp HP clears on a Quick Rest.
- Skull label, the four-skull variant, the stagger wording, and recoveries
  healing at least 1 HP.
- "Battle / Recharge" usage (6+, 11+, 16+), rolled on a Quick Rest. With the
  dice roller hidden, the sheet names what to roll instead.
- Death Save button (shown while down), easy and hard saves, disengage.

**Decided:** triggers stay as they are. They say what sets an ability off, not
which action it costs, so Quick, Move and Interrupt aren't added.

**Decided:** every 2e class deals damage equal to its level on a basic melee
miss, so that is treated as a 2e rule. The necromancer keeps it, although 13TW
gives them none.

## Corrections still to make

Both need new behaviour, and were set aside on purpose.

1. **Out of recoveries** (`spendRecovery`, `drinkPotion`)
   - Sheet: refuses to heal at 0 recoveries. A successful death save still gets
     you up, but the log says to heal by hand.
   - Rules: you can still heal for half, taking a cumulative −1 to attacks and
     all defenses until your next full heal-up (HH 304).
   - To decide: whether the sheet applies the −1 or only counts it.
2. **Icon rolls** (`rollIconDice`)
   - Sheet: rolls one icon at a time and can say "nothing gained".
   - Rules: if none of the dice across *all* your icons show a 5 or 6, you get
     one connection with an icon the GM picks, with an automatic twist (HH 269).
   - Needs a roll that covers every icon; see idea 4.

## Feature ideas

Nothing here is an error. Best value first.

1. **Magic item uses and triggers**, with the same boxes as spells and a place
   in the battle helper. Items are only a name and description today, so
   Grimhilde L4 tracks the Stalwart Cloak as a talent, and the Ghostplate's
   recharge 11+ isn't tracked at all.
2. **Bonus popups for initiative, max HP and recoveries**, like the ones on
   defenses and abilities. For Toughness, Improved Initiative, the fighter's
   Extra Tough feat and so on.
3. **Incremental advances that take effect.** Ticking "Max HP ↑" or "+1 PD"
   only records the choice today.
4. **Roll all icons at once** and fill in the Available track. Fixes
   correction 2.
5. **Expected choices by level**, overridable. "Spells Prepared" is typed by
   hand today. Counts for levels 1–10:

   | Class | Choices |
   |---|---|
   | Bard | 2 3 3 4 4 5 5 6 6 7 |
   | Cleric | 3 4 4 5 5 6 6 7 7 8 (+1 at-will with Vestments) |
   | Sorcerer | 2 3 3 4 4 5 5 6 6 7, plus 2 at-will |
   | Wizard | 3 4 5 5 6 6 7 7 8 9, plus 2 at-will |
   | Fighter maneuvers, rogue powers | 3 4 4 5 5 6 6 7 7 8 (fighter −1 with Flexible Attack) |

6. **Average recoveries** instead of rolling, which the book recommends.
7. **Conditions that affect rolls**: −4 to attacks while dazed, weakened or
   afraid (it doesn't stack), and two dice while shocked. Only Fear's block on
   the escalation die is applied today.
8. **Class panels**, like the barbarian's:
    - Paladin: Smite and Lay on Hands uses.
    - Monk: ki points, and the AC bonus from forms (+1 opening, +2 flow,
      +3 finishing).
    - Commander: command points (start each battle with 1, lost at the end).
    - Occultist: whether you have focus.
    - Sorcerer: whether you've gathered power.
    - Necromancer: a reminder that a positive Con mod is subtracted from spell
      attacks.

## 13 True Ways classes in 2e

Official conversion notes: Rob Heinsoo, "Converting 13 True Ways Classes to
13th Age 2E", July 2025.

- Use the 2e ability increases: 3 at 4th level, 4 at 7th, 5 at 10th.
- HP, recoveries and weapon damage use ×4 ability mods at epic, and recoveries
  and weapon damage add +5 per epic level. The sheet already does the recovery
  and weapon parts; its max HP follows the class table.
- Epic spell damage (×3 or ×4) is left open, so leave it to the player.
- These casters still cast at their highest odd level.
