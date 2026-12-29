import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VIDEOS } from "../video/scenes.ts";

// Une vidéo publiée ne se corrige pas : ses chiffres doivent sortir du moteur,
// et ce que dit la voix doit être ce que montre l'écran.

const videos = VIDEOS.map((faire) => faire());
const sansBalises = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;|\u00a0/g, " ").replace(/\s+/g, " ");

describe("les vidéos", () => {
  it("n'écrivent aucune fourchette à la main", () => {
    const source = readFileSync("video/scenes.ts", "utf8");
    expect(source).not.toMatch(/\d+ à \d+/);
  });

  it.each(videos)("$id : chaque fourchette dite est affichée dans la même scène", ({ scenes }) => {
    for (const { voix, html } of scenes) {
      const ecran = sansBalises(html).replace(/(\d) (\d{3})/g, "$1$2");
      for (const [dite] of voix.matchAll(/\d+ à \d+/g)) expect(ecran).toContain(dite);
    }
  });

  it.each(videos)("$id : chaque repère de voix existe dans la phrase de sa scène", ({ scenes }) => {
    for (const { voix, html } of scenes) {
      for (const [, repere] of html.matchAll(/data-a="\w+ @([^"]*) [\d.]+"/g)) {
        if (repere !== "FIN") expect(voix).toContain(repere);
      }
    }
  });

  it.each(videos)("$id : annonce que l'offre est inventée", ({ mention }) => {
    expect(mention).toMatch(/^Offres? inventée/);
  });
});
