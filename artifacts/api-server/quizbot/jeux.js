// Fabrique une manche : { titre, texte, image?, drapeau?, choix?, reponse, secondes }
const { PAYS, CULTURE, MOTS } = require("./data");

const hasard = (n) => Math.floor(Math.random() * n);
const pioche = (l) => l[hasard(l.length)];
const melanger = (l) => {
  const r = [...l];
  for (let i = r.length - 1; i > 0; i--) {
    const j = hasard(i + 1);
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
};
const qcm = (bonne, fausses) => ({ choix: melanger([bonne, ...fausses.slice(0, 3)]), reponse: bonne });

// Des nombres proches de la bonne réponse, tous différents.
function leurres(n) {
  const s = new Set();
  while (s.size < 3) {
    const x = n + pioche([-20, -11, -10, -3, -2, -1, 1, 2, 3, 9, 10, 11]);
    if (x !== n) s.add(x);
  }
  return [...s];
}

function calcul(niveau) {
  const e = (min, max) => min + hasard(max - min + 1);
  let t, n;
  if (niveau === "facile") {
    const a = e(2, 30), b = e(2, 30);
    [t, n] = Math.random() < 0.5 ? [`${a} + ${b}`, a + b] : [`${a + b} − ${a}`, b];
  } else if (niveau === "moyen") {
    const a = e(3, 12), b = e(3, 12), c = e(5, 50);
    [t, n] = [`${a} × ${b} + ${c}`, a * b + c];
  } else {
    const a = e(12, 39), b = e(6, 19), c = e(3, 12), d = e(20, 99);
    [t, n] = [`${a} × ${b} − ${c * d} ÷ ${c}`, a * b - d];
  }
  return { texte: `${t} = ?`, ...qcm(String(n), leurres(n).map(String)) };
}

const tousLesPays = Object.values(PAYS).flat();

const JEUX = {
  drapeau: {
    nom: "Drapeaux", emoji: "🚩",
    creer(niveau) {
      const [code, nom] = pioche(PAYS[niveau]);
      return { texte: "À quel pays est ce drapeau ?", drapeau: code, ...qcm(nom, melanger(PAYS[niveau].filter((p) => p[0] !== code)).map((p) => p[1])) };
    },
  },
  capitale: {
    nom: "Capitales", emoji: "🏛️",
    creer(niveau) {
      const [code, nom, cap] = pioche(PAYS[niveau]);
      return { texte: `Capitale : ${nom} ?`, drapeau: code, ...qcm(cap, melanger(tousLesPays.filter((p) => p[0] !== code)).map((p) => p[2])) };
    },
  },
  calcul: { nom: "Calcul", emoji: "🧮", creer: calcul },
  culture: {
    nom: "Culture G", emoji: "🧠",
    creer(niveau) {
      const [texte, bonne, ...fausses] = pioche(CULTURE[niveau]);
      return { texte, ...qcm(bonne, fausses) };
    },
  },
  mot: {
    nom: "Mot mélangé", emoji: "🔤",
    creer(niveau) {
      const mot = pioche(MOTS[niveau]);
      let m = mot;
      while (m === mot) m = melanger([...mot]).join("");
      return { texte: "Écris le mot dans le salon", gros: m.toUpperCase(), reponse: mot, secondes: 30 };
    },
  },
  memoire: {
    nom: "Mémoire", emoji: "👀",
    creer(niveau) {
      const taille = { facile: 4, moyen: 6, difficile: 9 }[niveau];
      const suite = () => Array.from({ length: taille }, () => hasard(10)).join("");
      const bonne = suite();
      const fausses = new Set();
      while (fausses.size < 3) {
        const c = [...bonne];
        c[hasard(taille)] = String(hasard(10));
        if (c.join("") !== bonne) fausses.add(c.join(""));
      }
      return { texte: "Retiens ce nombre !", gros: bonne, cache: "Quel était le nombre ?", ...qcm(bonne, [...fausses]) };
    },
  },
};

const NIVEAUX = { facile: { nom: "Facile", points: 1, couleur: "#57d68d" }, moyen: { nom: "Moyen", points: 2, couleur: "#f5b041" }, difficile: { nom: "Difficile", points: 3, couleur: "#f0647a" } };

module.exports = { JEUX, NIVEAUX };
