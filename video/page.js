import { monde } from "./monde.js";

// Exécuté dans la page. window.poser(t) met la vidéo dans l'état exact de
// l'instant t : aucune horloge, donc rien ne dépend de la vitesse du rendu.
const { pages, fond, titreJusqua, clic } = window.PLAN;
const borne = (x) => Math.min(1, Math.max(0, x));
const rebond = (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;

const dessiner = monde(document.querySelector("canvas"), fond);
const titre = document.querySelector(".titre");
const vues = [...document.querySelectorAll("[data-page]")].map((el, n) => ({ el, ...pages[n], fin: pages[n + 1]?.debut ?? Infinity, parts: [...el.querySelectorAll("[data-t]")].map((e) => ({ e, t: Number(e.dataset.t) })) }));

window.poser = (t) => {
  dessiner(t);
  titre.style.display = t < titreJusqua ? "" : "none";
  vues.forEach((v, n) => {
    const visible = t >= v.debut && t < v.fin;
    v.el.style.display = visible ? "" : "none";
    if (!visible) return;
    if (v.ecran) {
      const a = borne((t - v.debut) / 0.28);
      v.el.style.transform = `translateY(${(1 - rebond(a)) * 500}px)`;
      v.el.style.opacity = borne(a * 3);
    }
    v.parts.forEach(({ e, t: quand }, i) => {
      if (e.className === "doigt") {
        const a = borne((t - clic + 0.45) / 0.35);
        e.style.opacity = a;
        e.style.transform = `scale(${t > clic ? 0.8 : 1.5 - 0.5 * a})`;
      } else if (e.className === "cadre") {
        const a = borne((t - quand) / 0.2);
        e.style.opacity = a;
        e.style.transform = `scale(${1.25 - 0.25 * rebond(a)})`;
      } else {
        // Le tout premier message est déjà là sur la première image.
        const a = n === 0 && i === 0 ? 1 : borne((t - quand) / 0.22);
        e.style.display = a > 0 ? "" : "none";
        e.style.transform = `scale(${0.6 + 0.4 * rebond(a)})`;
        e.style.opacity = borne(a * 3);
      }
    });
  });
};

await document.fonts.ready;
await Promise.all([...document.images].map((i) => i.decode()));
window.pret = true;
