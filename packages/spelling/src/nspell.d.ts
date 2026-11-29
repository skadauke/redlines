// nspell ships no types: what this package uses of it.
declare module 'nspell' {
  interface NSpell {
    correct(word: string): boolean;
    suggest(word: string): string[];
    add(word: string): NSpell;
  }
  export default function nspell(aff: string, dic: string): NSpell;
}

// A file imported as text, which the bundler puts in the code (`?raw`).
declare module '*?raw' {
  const text: string;
  export default text;
}
