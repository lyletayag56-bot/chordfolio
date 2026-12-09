// Light or dark. Until the viewer chooses, the page follows the device; a choice is kept on this device only,
// since a phone on a dark stage and a laptop in a bright room may well want different ones.
import { local } from './util.js';

const KEY = 'chordfolio.theme'; // the page's own first script reads this too, so the right colours show at once
const device = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const watchers = new Set();
let choice = null; // 'light', 'dark', or null: as the device is set

const tell = () => { for (const fn of watchers) fn(); };

function apply() {
  const root = document.documentElement;
  if (choice) root.dataset.theme = choice; else delete root.dataset.theme;
}

// 'auto', 'light' or 'dark': what was chosen
export const themeChoice = () => choice || 'auto';
// 'light' or 'dark': what is on screen
export const themeShown = () => choice || (device && device.matches ? 'dark' : 'light');

export function setTheme(next) {
  choice = next === 'light' || next === 'dark' ? next : null;
  if (choice) local.set(KEY, choice); else local.remove(KEY);
  apply();
  tell();
}

export function toggleTheme() {
  setTheme(themeShown() === 'dark' ? 'light' : 'dark');
}

// fn is called whenever what is chosen or shown changes; gives a function that stops it
export function watchTheme(fn) {
  watchers.add(fn);
  return () => watchers.delete(fn);
}

export function startTheme() {
  const kept = local.get(KEY);
  choice = kept === 'light' || kept === 'dark' ? kept : null;
  apply();
  if (device && device.addEventListener) device.addEventListener('change', tell);
}
