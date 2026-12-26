// Recipe library: one recipe per UPC, stored in DATA_DIR/recipes.json.
// The PLC asks for a recipe by UPC (scanner or manual entry) and the server answers from here.

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';

// Handoff doc ingredient table: 1-4 bulk, 5-8 dyes (dyes only run on the color station)
export const INGREDIENTS = ['Regular', 'Cozy', 'Neutral', 'Iso', 'Red', 'Blue', 'Yellow', 'Black'] as const;
export const BULK = 4;

export type Recipe = {
  upc: string;
  name: string;
  setpoints: number[];   // grams, one per ingredient in INGREDIENTS order; 0 = not used
};

// Sizes of the PLC's string registers (handoff doc: String 15 and String 30)
const UPC_MAX = 15;
const NAME_MAX = 30;
const SETPOINT_MAX = 100000;   // g; a sanity limit, not a process limit
const ASCII = /^[\x20-\x7e]*$/;

export class RecipeStore {
  private recipes: Recipe[] = [];

  // seedFile: starting library, copied in on first run when there's no recipes.json yet
  constructor(private readonly file: string, private readonly seedFile?: string) {}

  load() {
    if (!existsSync(this.file) && this.seedFile && existsSync(this.seedFile)) {
      mkdirSync(path.dirname(this.file), { recursive: true });
      copyFileSync(this.seedFile, this.file);
      console.log(`Recipes: first run, copied ${path.basename(this.seedFile)} in as the starting library`);
    }
    if (existsSync(this.file)) this.recipes = JSON.parse(readFileSync(this.file, 'utf8'));

    // Recipes saved before the dyes were added have 4 setpoints: add the dyes at 0
    let padded = 0;
    for (const r of this.recipes) {
      if (r.setpoints.length < INGREDIENTS.length) {
        r.setpoints = [...r.setpoints, ...Array(INGREDIENTS.length - r.setpoints.length).fill(0)];
        padded++;
      }
    }
    if (padded) {
      this.write();
      console.log(`Recipes: added dye setpoints (0 g) to ${padded} older recipes`);
    }
    console.log(`Recipes: ${this.recipes.length} loaded`);
  }

  list(): Recipe[] {
    return [...this.recipes].sort((a, b) => a.name.localeCompare(b.name));
  }

  // UPC match ignores surrounding spaces and letter case
  find(upc: string): Recipe | undefined {
    const key = upc.trim().toUpperCase();
    return this.recipes.find((r) => r.upc.toUpperCase() === key);
  }

  // Create, or update the recipe at originalUpc (which may change its UPC)
  save(input: unknown, originalUpc?: unknown): Recipe {
    const recipe = this.check(input);
    const original = typeof originalUpc === 'string' ? this.find(originalUpc) : undefined;
    if (typeof originalUpc === 'string' && !original) throw new Error('That recipe no longer exists');

    const clash = this.find(recipe.upc);
    if (clash && clash !== original) throw new Error(`UPC ${recipe.upc} is already used by ${clash.name}`);

    if (original) Object.assign(original, recipe);
    else this.recipes.push(recipe);
    this.write();
    return recipe;
  }

  remove(upc: unknown) {
    const recipe = typeof upc === 'string' ? this.find(upc) : undefined;
    if (!recipe) throw new Error('That recipe no longer exists');
    this.recipes = this.recipes.filter((r) => r !== recipe);
    this.write();
  }

  private check(input: unknown): Recipe {
    const r = (input ?? {}) as Partial<Recipe>;
    const upc = typeof r.upc === 'string' ? r.upc.trim() : '';
    const name = typeof r.name === 'string' ? r.name.trim() : '';

    if (!upc) throw new Error('Enter a UPC');
    if (upc.length > UPC_MAX) throw new Error(`UPC can be up to ${UPC_MAX} characters`);
    if (!ASCII.test(upc)) throw new Error('UPC takes plain letters and numbers only');
    if (!name) throw new Error('Enter a name');
    if (name.length > NAME_MAX) throw new Error(`Name can be up to ${NAME_MAX} characters`);
    if (!ASCII.test(name)) throw new Error('Name takes plain letters, numbers and symbols only');

    if (!Array.isArray(r.setpoints) || r.setpoints.length !== INGREDIENTS.length) {
      throw new Error(`A recipe needs ${INGREDIENTS.length} setpoints`);
    }
    const setpoints = r.setpoints.map((v, i) => {
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > SETPOINT_MAX) {
        throw new Error(`${INGREDIENTS[i]} needs a weight from 0 to ${SETPOINT_MAX} g`);
      }
      return v;
    });
    // The PLC alarms (301) when no bulk ingredient runs. Dyes alone aren't a batch.
    if (setpoints.slice(0, BULK).every((v) => v <= 0)) {
      throw new Error(`At least one of ${INGREDIENTS.slice(0, BULK).join(', ')} needs a weight`);
    }
    return { upc, name, setpoints };
  }

  // Write to a temp file, then rename, so a power loss mid-write can't corrupt the library
  private write() {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.recipes, null, 2));
    renameSync(tmp, this.file);
  }
}
