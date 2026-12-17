import { describe, expect, it } from "vitest";
import { parseSettings } from "../src/layout";

// The Forge's owner (crispy, OT.R112), 2026-12-17: "add a custom loading image and have it save properly in the forge
// project and export zip" -- a browser adaptation with no original: Map Settings' loading picture, an image of the
// project's own (its `textures/` file name), shown in the place of the binding's `load_picture` bitmap (research 125).
describe("settings.loading.picture (a custom loading picture)", () => {
  it("reads a project image's file name beside the map, title and description", () => {
    expect(parseSettings({ loading: { from: null, title: "Yard", description: null, picture: "my shot.png" } }).loading)
      .toEqual({ from: null, title: "Yard", description: null, picture: "my shot.png" });
    expect(parseSettings({ loading: { from: null, title: null, description: null, picture: "a.JPG" } }).loading?.picture).toBe("a.JPG");
  });
  it("leaves a setting without one as it was (no picture key written)", () => {
    expect(parseSettings({ loading: { from: "MP2", title: "Night", description: null } }).loading).toEqual({ from: "MP2", title: "Night", description: null });
    expect(parseSettings({ loading: { from: null, title: "x", description: null, picture: null } }).loading).toEqual({ from: null, title: "x", description: null });
  });
  it("refuses a name that is not one image file of the project", () => {
    for (const picture of ["", "../x.png", "a/b.png", "x.gif", "x", 5, "a".repeat(200) + ".png"]) {
      expect(() => parseSettings({ loading: { from: null, title: null, description: null, picture } })).toThrow(/settings\.loading picture/);
    }
  });
});
