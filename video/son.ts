// La bande-son, calculée : aucun fichier audio tiers n'entre dans une vidéo.

export const HZ = 44_100;

export function poserSon(piste: Float32Array, son: Float32Array, t: number, gain: number): void {
  const de = Math.round(t * HZ);
  for (let i = 0; i < son.length; i++) if (de + i >= 0 && de + i < piste.length) piste[de + i] += son[i] * gain;
}

function glisse(de: number, vers: number, duree: number, chute: number): Float32Array {
  const s = new Float32Array(Math.round(duree * HZ));
  let phase = 0;
  for (let i = 0; i < s.length; i++) {
    phase += (2 * Math.PI * (de + ((vers - de) * i) / s.length)) / HZ;
    s[i] = Math.sin(phase) * Math.exp((-chute * i) / HZ) * Math.min(1, (400 * i) / HZ);
  }
  return s;
}

// Un souffle assourdi (moyenne glissante sur `lissage` points), déterministe.
function souffle(duree: number, lissage: number, enveloppe: (u: number) => number): Float32Array {
  let g = 4;
  const brut = Float32Array.from({ length: Math.round(duree * HZ) }, () => ((g = (g * 16807) % 2147483647) / 2147483647) * 3.4 - 1.7);
  let somme = 0;
  return brut.map((x, i) => {
    somme += x - (i >= lissage ? brut[i - lissage] : 0);
    return (somme / lissage) * enveloppe(i / brut.length);
  });
}

const RECU = glisse(520, 900, 0.13, 18);
const ENVOYE = glisse(900, 620, 0.11, 18);
const GLISSE = souffle(0.35, 18, (u) => Math.sin(Math.PI * u) ** 2);
const CLIC = glisse(1500, 1100, 0.05, 60);
const SOURD = glisse(240, 130, 0.35, 9);
const PAS = souffle(0.07, 40, (u) => Math.exp(-7 * u));

export const bruit = {
  recu: (p: Float32Array, t: number) => poserSon(p, RECU, t, 0.1),
  envoye: (p: Float32Array, t: number) => poserSon(p, ENVOYE, t, 0.1),
  ecran: (p: Float32Array, t: number) => poserSon(p, GLISSE, t, 0.35),
  clic: (p: Float32Array, t: number) => poserSon(p, CLIC, t, 0.18),
  perdu: (p: Float32Array, t: number) => poserSon(p, SOURD, t, 0.35),
  gagne: (p: Float32Array, t: number) => [660, 880, 1320].forEach((f, k) => poserSon(p, glisse(f, f, 0.5, 7), t + k * 0.07, 0.1)),
  pas: (p: Float32Array, t: number) => poserSon(p, PAS, t, 0.3),
};
