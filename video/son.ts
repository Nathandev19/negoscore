// Toute la bande-son hors voix est calculée ici : aucune musique empruntée,
// donc aucun droit à vérifier avant de publier.
export const HZ = 44100;

function ajouter(piste: Float32Array, debut: number, duree: number, f: (t: number) => number): void {
  const i0 = Math.max(0, Math.round(debut * HZ));
  const n = Math.min(piste.length - i0, Math.round(duree * HZ));
  for (let i = 0; i < n; i++) piste[i0 + i] += f(i / HZ);
}

const sin = (hz: number, t: number) => Math.sin(2 * Math.PI * hz * t);

// Bruit déterministe : deux rendus de la même vidéo donnent le même fichier.
let graine = 1;
const bruit = () => ((graine = (graine * 16807) % 2147483647) / 2147483647) * 2 - 1;

export function bruitage(piste: Float32Array, nom: string, t0: number): void {
  if (nom === "bulle") ajouter(piste, t0, 0.14, (t) => 0.2 * Math.exp(-t * 34) * sin(520 + 2600 * t, t));
  if (nom === "tic") ajouter(piste, t0, 0.05, (t) => 0.2 * Math.exp(-t * 130) * (0.6 * sin(1900, t) + 0.4 * bruit()));
  if (nom === "coup") ajouter(piste, t0, 0.4, (t) => 0.5 * Math.exp(-t * 11) * sin(52 + 90 * Math.exp(-t * 30), t) + 0.12 * Math.exp(-t * 70) * bruit());
  if (nom === "cloche") ajouter(piste, t0, 0.9, (t) => 0.13 * Math.exp(-t * 5) * (sin(1318.5, t) + 0.5 * sin(1975.5, t)) * (t < 0.004 ? t / 0.004 : 1));
  if (nom === "souffle") {
    let y = 0;
    ajouter(piste, t0, 0.4, (t) => {
      y += 0.18 * (bruit() - y);
      return 0.3 * Math.sin((Math.PI * t) / 0.4) * y;
    });
  }
}

const ACCORDS = [
  [220, 261.63, 329.63, 392],
  [174.61, 220, 261.63, 329.63],
  [196, 261.63, 329.63, 392],
  [196, 246.94, 293.66, 392],
];

export function musique(duree: number): Float32Array {
  const piste = new Float32Array(Math.ceil(duree * HZ));
  const temps = 60 / 104;
  for (let n = 0; n * temps < duree; n++) {
    const accord = ACCORDS[Math.floor(n / 4) % 4];
    const t0 = n * temps;
    ajouter(piste, t0, 0.22, (t) => 0.5 * Math.exp(-t * 18) * sin(48 + 70 * Math.exp(-t * 40), t));
    ajouter(piste, t0 + temps / 2, 0.05, (t) => 0.09 * Math.exp(-t * 90) * bruit());
    if (n % 2 === 0) ajouter(piste, t0, temps * 1.9, (t) => 0.22 * Math.min(1, t * 60) * Math.exp(-t * 1.6) * sin(accord[0] / 2, t));
    for (let k = 0; k < 2; k++) {
      const hz = accord[(n * 2 + k * 3) % 4] * 2;
      ajouter(piste, t0 + (k * temps) / 2, 0.5, (t) => 0.13 * Math.min(1, t * 300) * Math.exp(-t * 9) * (sin(hz, t) + 0.3 * sin(hz * 2, t)));
    }
  }
  return piste;
}
