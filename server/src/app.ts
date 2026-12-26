// Packers server-side logic. Runs inside the HMI server, so it keeps working with no screen open.
//
//   Heartbeat       Global.WatchdogWord counts up once a second (handoff doc section 3)
//   Recipe lookup   answers the PLC's RequestSeq handshake from the recipe library (section 6)
//   Manual UPC      writes ManualUPC, then ManualSubmit, in that order (section 6)
//   Recipe library  list for every screen; create, edit and delete for Supervisor and up

import path from 'path';
import { App, AppContext } from './app-api';
import { hasRole, Role } from './roles';
import { INGREDIENTS, RecipeStore } from './recipes';

const STATIONS = 3;              // keep in step with tools/make-tags.mjs
const HEARTBEAT_MS = 1000;
const RECIPE_EDIT_ROLE: Role = 'supervisor';
const UPC_MAX = 15;

let ctx: AppContext;
let recipes: RecipeStore;

// --- Heartbeat --------------------------------------------------------------------------------

let watchdog = 0;
let heartbeatFailing = false;

function heartbeat() {
  if (!ctx.plcConnected()) return;
  watchdog = (watchdog + 1) & 0xffff;
  ctx.write('Global.WatchdogWord', watchdog).then(
    () => { heartbeatFailing = false; },
    (err) => {
      if (!heartbeatFailing) console.error('Heartbeat write failed:', err instanceof Error ? err.message : err);
      heartbeatFailing = true;
    });
}

// --- Recipe lookup handshake --------------------------------------------------------------------

const lastSeq: (number | undefined)[] = [];   // last RequestSeq seen, per station
const busy: boolean[] = [];

function checkRequests() {
  if (!ctx.plcConnected()) return;

  for (let n = 1; n <= STATIONS; n++) {
    const seq = ctx.value(`Station${n}.RequestSeq`);
    if (typeof seq !== 'number' || busy[n]) continue;

    if (lastSeq[n] === undefined) {
      // First look after startup: answer only if the PLC is still waiting on this request
      lastSeq[n] = seq;
      if (seq !== 0 && ctx.value(`Station${n}.ResponseSeq`) !== seq) answer(n, seq);
    } else if (seq !== lastSeq[n]) {
      lastSeq[n] = seq;
      if (seq !== 0) answer(n, seq);
    }
  }
}

// Order matters: the reply first, ResponseSeq last. The PLC acts when ResponseSeq matches.
// Sent as one writeMany so no poll runs between the writes (one write per poll took ~5 s).
async function answer(n: number, seq: number) {
  busy[n] = true;
  const station = `Station${n}`;
  const upc = String(ctx.value(`${station}.RequestUPC`) ?? '').trim();
  const recipe = upc ? recipes.find(upc) : undefined;

  try {
    const writes: { path: string; value: unknown }[] = [];
    if (recipe) {
      writes.push({ path: `${station}.PendingName`, value: recipe.name });
      for (let i = 0; i < INGREDIENTS.length; i++) {
        writes.push({ path: `${station}.PendingSetpoint${i + 1}`, value: recipe.setpoints[i] });
      }
      writes.push({ path: `${station}.ResponseFound`, value: 1 });
    } else {
      writes.push({ path: `${station}.ResponseFound`, value: 2 });
    }
    writes.push({ path: `${station}.ResponseSeq`, value: seq });   // last: the commit
    await ctx.writeMany(writes);
    console.log(`Station ${n}: UPC "${upc}" ${recipe ? `found (${recipe.name})` : 'not found'} [seq ${seq}]`);
  } catch (err) {
    // No retry: the PLC times out (ScanStatus 420) and the operator scans again
    console.error(`Station ${n}: recipe reply failed:`, err instanceof Error ? err.message : err);
  } finally {
    busy[n] = false;
  }
}

// --- Requests from the screens -------------------------------------------------------------------

function stationNumber(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > STATIONS) throw new Error('Unknown station');
  return n;
}

function sendRecipes() {
  ctx.broadcast({ type: 'recipes', recipes: recipes.list() });
}

export const app: App = {
  start(context) {
    ctx = context;
    recipes = new RecipeStore(path.join(ctx.dataDir, 'recipes.json'), path.resolve('recipes-seed.json'));
    recipes.load();
    setInterval(heartbeat, HEARTBEAT_MS);
  },

  onCycle: checkRequests,

  onConnect(send) {
    send({ type: 'recipes', recipes: recipes.list() });
  },

  async handle(msg, role) {
    switch (msg.type) {
      // Same path as a barcode scan: the PLC then asks for the recipe through the handshake
      case 'manualUpc': {
        if (!hasRole(role, 'operator')) throw new Error('Log in to make changes');
        const n = stationNumber(msg.station);
        const upc = typeof msg.upc === 'string' ? msg.upc.trim() : '';
        if (!upc) throw new Error('Enter a UPC');
        if (upc.length > UPC_MAX || !/^[\x20-\x7e]*$/.test(upc)) throw new Error(`UPC: up to ${UPC_MAX} plain characters`);
        await ctx.write(`Station${n}.ManualUPC`, upc);
        await ctx.write(`Station${n}.ManualSubmit`, true);
        return true;
      }

      case 'recipes.save':
        if (!hasRole(role, RECIPE_EDIT_ROLE)) throw new Error('Only a Supervisor or above can change recipes');
        recipes.save(msg.recipe, msg.originalUpc);
        sendRecipes();
        return true;

      case 'recipes.delete':
        if (!hasRole(role, RECIPE_EDIT_ROLE)) throw new Error('Only a Supervisor or above can change recipes');
        recipes.remove(msg.upc);
        sendRecipes();
        return true;

      default:
        return false;
    }
  },
};
