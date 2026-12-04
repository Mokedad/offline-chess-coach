// Plain-language names and notes for a candidate move, e.g. "King's Pawn Opening" +
// "Takes the centre and opens lines for the bishop and queen".
import { Chess } from '../lib/chess.js';

const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const HOME_RANK = { w: '1', b: '8' };

/**
 * @param fen      position before the move
 * @param uci      move in UCI form, e.g. "e2e4"
 * @param bookName optional opening name from the book for this move
 * @returns {{ san, name, note }}
 */
export function describeMove(fen, uci, bookName = null) {
  const game = new Chess(fen);
  const move = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (!move) return { san: uci, name: uci, note: '' };

  const notes = [];
  const to = move.to;
  let name = null;

  if (move.flags.includes('k') || move.flags.includes('q')) {
    name = 'Castling';
    notes.push('Tucks the king to safety and connects the rooks');
  } else if (move.piece === 'p' && Math.abs(Number(move.to[1]) - Number(move.from[1])) === 2) {
    const opening = { e: "King's Pawn Opening", d: "Queen's Pawn Opening", c: 'English-style start' }[move.from[0]];
    name = opening || 'Flank pawn push';
    notes.push('Claims space in the centre and opens lines for your pieces');
  } else if (move.piece === 'n') {
    name = 'Knight move';
    notes.push(move.from[1] === HOME_RANK[move.color] ? 'Gets a knight off the back rank' : 'Repositions the knight');
  } else if (move.piece === 'b') {
    name = 'Bishop move';
    notes.push('Puts the bishop on an active diagonal');
  } else if (move.piece === 'q') {
    name = 'Queen move';
    notes.push('Brings the queen into the action; check it is not exposed');
  } else if (move.piece === 'r') {
    name = 'Rook move';
    notes.push('Brings a rook toward an open or useful file');
  } else if (move.piece === 'p') {
    name = 'Pawn move';
    notes.push(CENTRE.includes(to) ? 'Strengthens the centre' : 'Gains space');
  } else {
    name = 'King move';
    notes.push('Moves the king: only do this when it is safe');
  }

  if (move.captured) {
    name = `Takes the ${PIECE[move.captured]}`;
    notes.unshift(`Wins a ${PIECE[move.captured]} from the opponent`);
  }
  if (move.promotion) {
    name = 'Promotion';
    notes.unshift('Turns the pawn into a stronger piece');
  }
  if (game.isCheckmate()) {
    name = 'Checkmate';
    notes.unshift('Game over: the opponent has no escape');
  } else if (game.isCheck()) {
    if (notes.length) notes[0] += ' and gives check';
    else notes.unshift('Check: the opponent must respond');
  }

  if (bookName) name = bookName.split(':')[0].trim();
  return { san: move.san, name, note: notes[0] || '' };
}

const CENTRE = ['d4', 'e4', 'd5', 'e5'];
