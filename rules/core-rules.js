// =====================================================================================
//  Core rules wording – shown when you hover over (or tap) a rule reference such as
//  "(10.05)" in a rule or ability.
//
//  HOW TO FILL THIS IN
//  - Paste each section's text between the two ` marks after  text:
//  - Leave it empty ( text: `` ) and that reference shows no popup.
//  - Quotes, apostrophes and new lines are all fine. Just don't use the ` character itself.
//  - **double stars** around words make them bold, as in the army data.
//  - To add a section that isn't listed, copy one entry and change the number and title.
//
//  WHILE TESTING
//  SHOW_EMPTY = true  -> references with no wording yet still show a popup saying so,
//                        so you can see where they are.
//  SHOW_EMPTY = false -> only references with wording are underlined (use this when done).
// =====================================================================================

window.CORE_RULES_SHOW_EMPTY = false;

window.CORE_RULES = {

  "04.01": { title: "Select Weapons", text: `
` },

  "05.03": { title: "Allocation Order", text: `
` },

  "06.03": { title: "Hazard Rolls", text: `To make a hazard roll for a unit, roll one D6: 
  on a 1-2, that roll fails and that unit suffers 1 mortal wound,
  or 3 mortal wounds instead if each model in that unit is a MONSTER/VEHICLE model. 
  If more than one hazard roll is required for a unit, 
  make all of those rolls simultaneously.
` },

  "10.05": { title: "Assault Shooting", text: `
` },

  "10.06": { title: "Close-quarters Shooting", text: `
` },

  "10.07": { title: "Indirect Shooting", text: `
` },

  "12.04": { title: "Fight Step (Fights First Combats)", text: `
` },

  "13.06": { title: "Terrain and Movement", text: `
` },

  "13.08": { title: "Benefit of Cover", text: `Each time a ranged attack targets a unit, if every model in that unit meets one or more of the following conditions, that unit has the benefit of cover against that attack:

That model has the INFANTRY/BEASTS/SWARM keyword and is within a terrain area.

That model is not fully visible to the attacking model due to one or more intervening terrain features and/or one or more intervening obscuring terrain areas (see below).

Each time a ranged attack targets a unit that has the benefit of cover against it, worsen the BS characteristic of that attack by 1.
` },

  "20.04": { title: "Ingress Move", text: `
` },

  "21.03": { title: "Flying Models (Taking to the Skies)", text: `
` },

};

// =====================================================================================
//  Keyword rules – shown in a unit's Rules section (in gold) when something GIVES the unit
//  one of these keywords, e.g. the Lancet of the Worldsore enhancement gives a vehicle MOBILE.
//  (The army data has no rule text for these core-rule keywords.) Paste the wording between
//  the ` marks, as above. Add any other keyword the same way – the name must match the keyword.
// =====================================================================================

window.CORE_KEYWORDS = {

  "MOBILE": { title: "Mobile", text: `
` },

  "FLY": { title: "Fly", text: `
` },

  "PSYKER": { title: "Psyker", text: `
` },

  "GRENADES": { title: "Grenades", text: `
` },

  "SMOKE": { title: "Smoke", text: `
` },

  "MOUNTED": { title: "Mounted", text: `
` },

  "CHARACTER": { title: "Character", text: `
` },

  "SWARM": { title: "Swarm", text: `
` },

  "WALKER": { title: "Walker", text: `
` },

};
