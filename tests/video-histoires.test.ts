import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dire, HISTOIRES, soude, sousTitre } from "../video/histoires.ts";

// Une vidéo publiée ne se corrige pas : ses chiffres doivent sortir du moteur,
// et la voix doit dire ce que l'écran montre. HISTOIRES lève déjà une erreur
// quand un verdict n'est plus celui du moteur.

const histoires = HISTOIRES.map((faire) => faire());
const ecrans = histoires.flatMap((h) => h.pages.flatMap((p, i) => (Array.isArray(p) ? [] : [{ nom: `${h.id}, page ${i}`, ecran: p }])));
const resultats = ecrans.flatMap(({ nom, ecran }) => (ecran.ecran === "resultat" ? [{ nom, ecran }] : []));

describe("les histoires filmées", () => {
  it("la voix lit l'écrit, sans emoji, sans symbole et sans balise", () => {
    expect(dire("« À vie », 300 € 😊 chez NegoScore 🕯️")).toBe("À vie , 300 euros chez Négoscore");
    for (const h of histoires) {
      for (const page of h.pages) {
        const textes = Array.isArray(page) ? page.map((m) => dire(m.ecrit)) : [page.voix];
        for (const texte of textes) {
          expect(texte).not.toBe("");
          expect(texte).not.toMatch(/[[\]<>€%«»]|\p{Extended_Pictographic}/u);
        }
      }
    }
  });

  it.each(resultats)("$nom : la voix dit le verdict et les repères de l'écran", ({ ecran }) => {
    expect(ecran.voix.toLowerCase()).toContain(ecran.resultat.verdict.toLowerCase());
    expect(ecran.voix).toContain(ecran.reperes.verdict);
    expect(ecran.voix).toContain(ecran.reperes.prix);
  });

  it("le sous-titre redonne la voix en chiffres lisibles, sans couper un nombre de son unité", () => {
    expect(sousTitre("Deal faible. Ça vaut entre 700 et 1770 euros.")).toBe("Deal faible. Ça vaut entre 700\u00a0et 1\u00a0770\u00a0€");
    expect(soude("« À vie », 6 mois 😊")).toBe("«\u00a0À vie\u00a0», 6\u00a0mois\u00a0😊");
  });

  it("aucune fourchette n'est écrite à la main", () => {
    expect(readFileSync("video/histoires.ts", "utf8")).not.toMatch(/\d+ (?:à|et|-) \d+ (?:€|euros)/);
  });

  it("chaque histoire montre l'outil et porte un identifiant unique", () => {
    for (const h of histoires) expect(h.pages.some((p) => !Array.isArray(p) && p.ecran === "resultat")).toBe(true);
    expect(new Set(histoires.map((h) => h.id)).size).toBe(histoires.length);
  });

  it("l'écran annonce que l'histoire est inventée", () => {
    expect(readFileSync("video/rendre.ts", "utf8")).toContain("Histoire inventée");
  });

  it("ni vidéo, ni voix, ni capture dans le dossier", () => {
    expect(readdirSync("video").filter((f) => !/\.(ts|js|css)$/.test(f))).toEqual([]);
  });
});
