// Exécuté dans la page. window.poser(t) met la vidéo dans l'état exact de
// l'instant t : aucune horloge, donc deux rendus donnent les mêmes images.
(() => {
  const borne = (x) => Math.min(1, Math.max(0, x));
  const sortie = (x) => 1 - Math.pow(1 - x, 3);
  const rebond = (x) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2);
  const nombre = new Intl.NumberFormat("fr-FR");

  const EFFETS = {
    monte: (el, p) => { el.style.opacity = borne(p * 2); el.style.transform = `translateY(${(1 - sortie(p)) * 70}px)`; },
    pop: (el, p) => { el.style.opacity = borne(p * 3); el.style.transform = `scale(${0.7 + 0.3 * rebond(p)})`; },
    tampon: (el, p) => { el.style.transformOrigin = "0 50%"; el.style.opacity = borne(p * 4); el.style.transform = `scale(${1 + (1 - sortie(p)) * 0.5}) rotate(${-4 * sortie(p)}deg)`; },
    fondu: (el, p) => { el.style.opacity = p; },
    largeur: (el, p) => { el.style.transform = `scaleX(${sortie(p)})`; },
    hauteur: (el, p) => { el.style.transform = `scaleY(${sortie(p)})`; },
    surligne: (el, p) => { el.style.backgroundSize = `${sortie(p) * 100}% 100%`; },
    tape: (el, p) => {
      if (!el.lettres) {
        el.lettres = [];
        const marche = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const textes = [];
        while (marche.nextNode()) textes.push(marche.currentNode);
        for (const noeud of textes) {
          const bloc = document.createDocumentFragment();
          for (const lettre of noeud.data) {
            const s = document.createElement("span");
            s.textContent = lettre;
            el.lettres.push(s);
            bloc.append(s);
          }
          noeud.replaceWith(bloc);
        }
      }
      const vues = Math.round(p * el.lettres.length);
      el.lettres.forEach((s, i) => { s.style.opacity = i < vues ? 1 : 0; });
    },
    compte: (el, p) => { el.textContent = nombre.format(Math.round(Number(el.dataset.v) * sortie(p))); },
    rebours: (el, p) => { el.textContent = String(Math.max(1, Math.ceil(Number(el.dataset.v) * (1 - p)))); },
    anneau: (el, p) => { el.style.strokeDashoffset = String(Number(el.dataset.v) * p); },
  };

  const scenes = [...document.querySelectorAll(".scene")].map((el) => ({
    el,
    debut: Number(el.dataset.debut),
    duree: Number(el.dataset.duree),
    cadre: el.querySelector(".cadre"),
    gestes: [...el.querySelectorAll("[data-a]")].map((cible) => {
      const [effet, debut, duree] = cible.dataset.a.split(" ");
      return { cible, effet, debut: Number(debut), duree: Number(duree) };
    }),
  }));
  const entete = document.querySelector(".entete");

  window.poser = (t) => {
    scenes.forEach((s, i) => {
      const visible = t >= s.debut && (t < s.debut + s.duree || i === scenes.length - 1);
      s.el.style.visibility = visible ? "visible" : "hidden";
      if (!visible) return;
      const local = t - s.debut;
      s.cadre.style.transform = `scale(${1 + 0.025 * borne(local / s.duree)})`;
      entete.classList.toggle("sur-fonce", !s.el.classList.contains("creme"));
      for (const g of s.gestes) EFFETS[g.effet](g.cible, borne((local - g.debut) / g.duree));
    });
  };
})();
