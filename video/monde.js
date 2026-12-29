import * as T from "three";

// Le fond : une course de cube en cube, entièrement calculée. Aucune image,
// texture ou carte ne vient d'un jeu existant, et deux rendus du même instant
// donnent la même image.

const CIELS = {
  jour: { haut: "#8fd0ff", brume: "#a9dbff", eau: "#3fb4e8", ambiance: "#ffffff", sol: "#9a86d8", force: 2.1, soleil: "#fff1d0", eclat: 2.2, nuage: "#ffffff" },
  soir: { haut: "#ff9e7d", brume: "#ffb795", eau: "#a5528f", ambiance: "#ffe3d6", sol: "#8b5bb0", force: 1.9, soleil: "#ffd08a", eclat: 2.4, nuage: "#ffe1d2" },
  nuit: { haut: "#1d1f4d", brume: "#2b2d66", eau: "#16275c", ambiance: "#b9c3ff", sol: "#5b46a8", force: 1.9, soleil: "#a9c4ff", eclat: 1.5, nuage: "#5a5f9e" },
};

export function monde(canvas, { graine, ciel, saut, largeur, hauteur }) {
  let g = graine;
  const hasard = () => (g = (g * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 5; i++) hasard();
  const auHasard = (liste) => liste[Math.floor(hasard() * liste.length)];
  const c = CIELS[ciel];

  // Une texture de 16 × 16 points tirés entre deux couleurs. `herbe` pose une
  // frange de la première matière en haut de la seconde.
  function matiere(a, b, herbe) {
    const toile = document.createElement("canvas");
    toile.width = toile.height = 16;
    const x = toile.getContext("2d");
    for (let i = 0; i < 16; i++) {
      const frange = herbe ? 4 + Math.floor(hasard() * 3) : 0;
      for (let j = 0; j < 16; j++) {
        const [de, vers] = j < frange ? herbe : [a, b];
        x.fillStyle = `#${new T.Color(de).lerp(new T.Color(vers), hasard() ** 2).getHexString()}`;
        x.fillRect(i, j, 1, 1);
      }
    }
    const t = new T.CanvasTexture(toile);
    t.magFilter = T.NearestFilter;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.colorSpace = T.SRGBColorSpace;
    return new T.MeshLambertMaterial({ map: t });
  }
  const cube = (h1, h2, b1, b2) => {
    const cote = matiere(b1, b2, [h1, h2]);
    return [cote, cote, matiere(h1, h2), matiere(b1, b2), cote, cote];
  };
  const SOLS = [cube("#ff8fc7", "#ffb3dc", "#8a5bd6", "#6f43bd"), cube("#5fe0c0", "#8ff0d6", "#3b7fd1", "#2f66b0"), cube("#ffd24d", "#ffe58a", "#e8743b", "#c95a28"), cube("#b9a2ff", "#d4c6ff", "#54489c", "#43387f")];
  const FEUILLES = [cube("#ff9ecf", "#ffc6e4", "#ff8fc7", "#ffb3dc"), cube("#7df0cf", "#a8f7e0", "#5fe0c0", "#8ff0d6")];
  const TRONC = cube("#a9744f", "#b98660", "#8a5b3c", "#754b30");
  const premierSol = Math.floor(hasard() * 4);

  const scene = new T.Scene();
  scene.background = new T.Color(c.haut);
  scene.fog = new T.Fog(c.brume, 22, 74);
  scene.add(new T.HemisphereLight(c.ambiance, c.sol, c.force));
  const soleil = new T.DirectionalLight(c.soleil, c.eclat);
  soleil.position.set(-4, 9, 5);
  scene.add(soleil);

  const lots = new Map();
  const poser = (m, x, y, z, l = 1, h = 1, p = 1) => {
    if (!lots.has(m)) lots.set(m, []);
    lots.get(m).push([x, y, z, l, h, p]);
  };

  const N = 130;
  const chemin = [[0, 0, 0]];
  for (let i = 1, x = 0, y = 0, z = 0; i < N; i++) {
    z -= 3 + Math.floor(hasard() * 2);
    x += Math.floor(hasard() * 5) - 2;
    if (Math.abs(x) > 5) x -= Math.sign(x) * 2;
    y = Math.min(6, Math.max(-2, y + auHasard([0, 0, 1, 1, -1])));
    chemin.push([x, y, z]);
  }
  chemin.forEach(([x, y, z], i) => {
    const m = SOLS[(premierSol + Math.floor(i / 14)) % 4];
    poser(m, x, y, z);
    if (hasard() < 0.35) poser(m, x, y - 1, z);
    if (hasard() < 0.2) poser(m, x + (hasard() < 0.5 ? 1 : -1), y - 1, z);
  });
  const bout = chemin[N - 1][2] - 60;
  for (let z = 8; z > bout; z -= 7) {
    for (const cote of [-1, 1]) {
      const [ix, iy, iz] = [cote * (8 + Math.floor(hasard() * 9)), Math.floor(hasard() * 9) - 6, Math.round(z + hasard() * 5)];
      const m = auHasard(SOLS);
      const t = 2 + Math.floor(hasard() * 2);
      for (let a = -t; a <= t; a++) {
        for (let b = -t; b <= t; b++) {
          if (Math.abs(a) + Math.abs(b) > t + 1) continue;
          const h = 1 + Math.floor((t + 1 - Math.max(Math.abs(a), Math.abs(b))) * (0.7 + hasard() * 0.8));
          for (let k = 0; k < h; k++) poser(m, ix + a, iy - k, iz + b);
        }
      }
      if (hasard() > 0.7) continue;
      const haut = 3 + Math.floor(hasard() * 2);
      const feuille = auHasard(FEUILLES);
      for (let k = 1; k <= haut; k++) poser(TRONC, ix, iy + k, iz);
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (let k = 0; k < 3; k++) if (Math.abs(a) + Math.abs(b) + k < 4) poser(feuille, ix + a, iy + haut + k, iz + b);
    }
  }
  const nuage = new T.MeshBasicMaterial({ color: c.nuage, transparent: true, opacity: 0.85 });
  for (let z = 0; z > bout; z -= 9) poser(nuage, (hasard() - 0.5) * 70, 15 + hasard() * 5, z, 5 + hasard() * 8, 1, 4 + hasard() * 5);

  const forme = new T.BoxGeometry(1, 1, 1);
  const objet = new T.Object3D();
  for (const [m, liste] of lots) {
    const lot = new T.InstancedMesh(forme, m, liste.length);
    liste.forEach(([x, y, z, l, h, p], i) => {
      objet.position.set(x, y, z);
      objet.scale.set(l, h, p);
      objet.updateMatrix();
      lot.setMatrixAt(i, objet.matrix);
    });
    lot.frustumCulled = false;
    scene.add(lot);
  }
  const eau = new T.Mesh(new T.PlaneGeometry(260, 900), new T.MeshBasicMaterial({ color: c.eau }));
  eau.rotation.x = -Math.PI / 2;
  eau.position.y = -12;
  scene.add(eau);

  const rendu = new T.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  rendu.setSize(largeur, hauteur, false);
  const camera = new T.PerspectiveCamera(82, largeur / hauteur, 0.05, 120);
  const cap = (i) => {
    const [a, b] = [chemin[i], chemin[Math.min(N - 1, i + 2)]];
    return Math.atan2(a[0] - b[0], a[2] - b[2]);
  };

  // Un cube toutes les `saut` secondes : un court appui, puis le vol.
  const APPUI = 0.16;
  return (t) => {
    const u = t / saut;
    const i = Math.min(N - 4, Math.floor(u));
    const f = u - i;
    const [a, b] = [chemin[i], chemin[i + 1]];
    const vol = f < APPUI ? 0 : (f - APPUI) / (1 - APPUI);
    const appui = f < APPUI ? f / APPUI : 1;
    const entre = (k) => a[k] + (b[k] - a[k]) * vol;
    camera.position.set(entre(0), entre(1) + 4.5 * vol * (1 - vol) + 2.12 - 0.13 * Math.sin(Math.PI * appui), entre(2) + 0.25 * (1 - appui) * (i > 0 ? 1 : 0));
    camera.rotation.set(-0.4 + 0.05 * Math.sin(f * Math.PI), cap(i) + (cap(i + 1) - cap(i)) * f * f * (3 - 2 * f), 0.012 * Math.sin(u * Math.PI), "YXZ");
    eau.position.z = camera.position.z - 300;
    rendu.render(scene, camera);
  };
}
