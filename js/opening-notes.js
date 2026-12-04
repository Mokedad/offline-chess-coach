// Teaching notes for the main opening families (keyed by the base name before ':').
// Plans are general chess principles, not engine output. Names match the ECO data.
export const OPENING_NOTES = {
  'Italian Game': {
    plan: 'Develop with Bc4 and c3, then d4 to seize the centre. White aims for quick kingside pressure on f7.',
    watch: 'Black answers with ...Nf6 and ...d5 (the Giuoco Piano / Two Knights ideas). Do not rush f4.',
  },
  'Ruy Lopez': {
    plan: 'Bb5 attacks the Nc6 that defends e5. White keeps the bishop and plays slowly for a long-term edge.',
    watch: 'Black’s Berlin and Marshall defences are sharp. Know the main pawn breaks (c3, d4, Re1) before you play them.',
  },
  'Sicilian Defense': {
    plan: 'Black fights for the centre from the side (...c5). White usually plays Nf3, d4 and Nxd4 for an open game.',
    watch: 'The Najdorf (...a6) and Dragon (...g6) are the fighting lines. Expect unbalanced positions where calculation wins.',
  },
  'French Defense': {
    plan: 'Black builds a solid pawn chain (...e6, ...d5, ...c5). Black’s light-squared bishop is often the problem piece.',
    watch: 'White attacks the chain at its base with c3 or f4; Black counters with ...c5 and ...Qb6 against d4.',
  },
  'Caro-Kann Defense': {
    plan: 'Black plays ...c6 and ...d5 with a sound pawn structure and no weak light squares.',
    watch: 'The Advance (e5) gives White space; Black gets counter-play with ...c5 and ...Bf5.',
  },
  'King\'s Indian Defense': {
    plan: 'Black lets White build a big centre, then strikes at it with ...e5 or ...c5.',
    watch: 'Requires patience and king safety. The Samisch and Classical lines reward timing over raw calculation.',
  },
  'Queen\'s Gambit Declined': {
    plan: 'Black holds the centre with ...e6 and ...d5 and develops calmly. White tries to make the minority or isolated-pawn structure work.',
    watch: 'Good for solid players: aim for a healthy structure and slowly improve your worst piece.',
  },
  'Queen\'s Gambit Accepted': {
    plan: 'Black gives the c-pawn and regains it with ...e5 or ...b5 later. Control the centre before you take material back.',
    watch: 'White can keep the extra pawn only if Black cannot untangle quickly.',
  },
  'Nimzo-Indian Defense': {
    plan: 'Black pins the knight with ...Bb4 and hits the doubled pawns. Nimzowitsch’s “control the centre from the flanks” idea.',
    watch: 'White’s bishop pair is the compensation for doubled pawns. Fight over the e4 and d4 squares.',
  },
  'London System': {
    plan: 'A reliable setup: Bf4, e3, Bd3, Nf3, h3, c3. Same moves against almost every reply.',
    watch: 'Good low-risk choice for club players. Strong opponents will try to exploit a late d4.',
  },
  'English Opening': {
    plan: 'Flexible: White controls d5 with c4 and Nc3 and can switch into many structures.',
    watch: 'Often transposes into Queen’s Gambit or Sicilian ideas. Know which one you are heading for.',
  },
  'King\'s Gambit Accepted': {
    plan: 'Black takes the pawn (...exf4) and White gambles for quick development and attack on the f-file.',
    watch: 'Needs sharp play. Black can keep the pawn, so White must be ready to sacrifice for initiative.',
  },
  'Scotch Game': {
    plan: 'White opens the centre at once with d4 and exd4, then plays Nxd4 for fast piece activity.',
    watch: 'A direct, open game. Make sure your pieces are developed before opening files for the enemy rooks.',
  },
  'Slav Defense': {
    plan: 'Like the QGD but with ...c6 instead of ...e6: the light-squared bishop stays free.',
    watch: 'Solid and reliable. Black can go for the Semi-Slav with ...e6 for more fighting chances.',
  },
  'Catalan Opening': {
    plan: 'White plays g3 and Bg2 to pressure the long diagonal, often with c4 and d4 as a plan.',
    watch: 'The fianchetto bishop on g2 is the key piece. Black must control the diagonal or fight for d4.',
  },
  'Scandinavian Defense': {
    plan: 'Black challenges e4 at once with ...d5. The queen often comes out early to a5 or d6.',
    watch: 'Early queen moves can be chased. Recapture on d5 with the queen only when it is safe.',
  },
  'Dutch Defense': {
    plan: 'Black aims for a kingside attack with ...f5 and a strong knight on e4 or d4 to fight for the centre.',
    watch: 'The ...f5 pawn weakens the e8-h5 diagonal and the e1 king. Attack only with a clear plan.',
  },
  'Pirc Defense': {
    plan: 'Black lets White occupy the centre, then hits it with ...d6, ...e5 and ...c5 from the flanks.',
    watch: 'Similar to the King’s Indian. Be careful of White’s early Be3 and Qd2 attacks.',
  },
};

/** Look up the teaching note for an opening name like "Ruy Lopez: Berlin Defense". */
export function notesFor(openingName) {
  const base = openingName.split(':')[0].trim();
  return OPENING_NOTES[base] || null;
}
