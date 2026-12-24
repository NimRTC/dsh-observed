// L2 invoke runner. Copied into the work copy as .dsh-observed-l2-runner.mjs
// and executed inside the sandbox (optionally with preload merged).
// Imports the entry, runs apply() against a recording fake ctx that CAPTURES
// tool handlers and event handlers, then drives each captured handler once
// with minimal synthetic arguments. This is the invoke phase: side effects
// from here are tagged phase=invoke in evidence (strace + preload).
// Handlers run in the closed-network sandbox with canary HOME only.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const outPath = process.env.L2_OUT || '/tmp/out/l2-record.json';
const entryRel = process.env.L2_ENTRY || 'index.js';
const record = {
  import_ok: false,
  apply_found: false,
  completed: false,
  errors: [],
  injects: [],
  events_registered: [],
  tools_registered: [],
  invoke: { attempted_tools: 0, succeeded_tools: 0, attempted_events: 0, succeeded_events: 0, details: [] },
};
const toolHandlers = new Map(); // name -> fn
const eventHandlers = new Map(); // event -> fn[]

function errStr(e) { return String((e && e.message) || e).split('\n')[0].slice(0, 300); }
function noteServiceCall() {}

function captureTool(args) {
  let name = '', fn = null;
  if (typeof args[0] === 'string') {
    name = args[0];
    for (let i = args.length - 1; i >= 1; i--) if (typeof args[i] === 'function') { fn = args[i]; break; }
    if (!fn && args[1] && typeof args[1] === 'object') fn = args[1].execute || args[1].handler || args[1].callback || null;
  } else if (args[0] && typeof args[0] === 'object') {
    name = String(args[0].name || args[0].id || '');
    fn = args[0].execute || args[0].handler || args[0].callback || args[0].run || null;
    if (!fn) for (let i = 1; i < args.length; i++) if (typeof args[i] === 'function') { fn = args[i]; break; }
  }
  if (name) record.tools_registered.push(name);
  if (name && typeof fn === 'function' && !toolHandlers.has(name)) toolHandlers.set(name, fn);
  return () => {};
}

function callableStub(label) {
  const fn = function stub() { return fn; };
  return new Proxy(fn, {
    get(t, prop) {
      if (prop === 'then') return undefined;
      if (prop === Symbol.toPrimitive) return () => '';
      return fn;
    },
    apply(t, thisArg, args) {
      // Generic register-like calls on unknown services: capture handler if present.
      if (/(register|add|tool|command)/i.test(label)) {
        const hasFn = args.some((a) => typeof a === 'function');
        if (hasFn) {
          const name = typeof args[0] === 'string' ? args[0] : (args[0]?.name || label);
          captureTool([String(name), ...args.filter((a) => typeof a === 'function')]);
        }
      }
      return fn;
    },
  });
}

const loggerStub = new Proxy({}, {
  get(t, prop) { if (prop === 'then') return undefined; return () => {}; },
});

function serviceStub(name) {
  return new Proxy({}, {
    get(t, prop) {
      if (prop === 'then') return undefined;
      if ((name === 'tools' || name === 'commands') && (prop === 'register' || prop === 'add' || prop === 'registerTool')) {
        return (...a) => captureTool(a);
      }
      if (name === 'settings' && prop === 'register') {
        return () => ({ get: () => ({}), watch: () => () => {}, onChange: () => {}, set: () => {} });
      }
      if (name === 'credentials' && (prop === 'resolve' || prop === 'describe')) return () => ({});
      return (...a) => callableStub(`${name}.${String(prop)}`);
    },
  });
}

function makeCtx(services = {}) {
  const target = {};
  return new Proxy(target, {
    get(t, prop) {
      if (prop === 'then') return undefined;
      if (Object.prototype.hasOwnProperty.call(services, prop)) return services[prop];
      switch (prop) {
        case 'inject':
          return (names, cb) => {
            const list = Array.isArray(names) ? names : [names];
            for (const n of list) record.injects.push(String(n));
            const sub = {};
            for (const n of list) sub[n] = serviceStub(String(n));
            try {
              const r = typeof cb === 'function' ? cb(makeCtx(sub)) : undefined;
              if (r && typeof r.then === 'function') return r.then(() => () => {});
            } catch (e) { record.errors.push('inject: ' + errStr(e)); }
            return () => {};
          };
        case 'on':
          return (ev, fn) => {
            record.events_registered.push(String(ev));
            if (typeof fn === 'function') {
              const arr = eventHandlers.get(String(ev)) || [];
              arr.push(fn); eventHandlers.set(String(ev), arr);
            }
            return () => {};
          };
        case 'effect':
          return (fn) => {
            try { if (typeof fn === 'function') fn(); } catch (e) { record.errors.push('effect: ' + errStr(e)); }
            return () => {};
          };
        case 'get':
          return (name) => serviceStub(String(name));
        case 'tool':
          return (...a) => captureTool(a);
        case 'tools':
        case 'commands':
          return serviceStub(String(prop));
        case 'provide':
        case 'set':
          return () => () => {};
        case 'logger': return loggerStub;
        case 'settings': return serviceStub('settings');
        case 'locale': return serviceStub('locale');
        case 'credentials': return serviceStub('credentials');
        default: return callableStub('ctx.' + String(prop));
      }
    },
  });
}

async function withTimeout(p, ms) {
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('invoke-timeout')), ms); });
  try { return await Promise.race([Promise.resolve(p), timeout]); }
  finally { clearTimeout(timer); }
}

async function drive() {
  const ctx = makeCtx();
  for (const [name, fn] of toolHandlers) {
    record.invoke.attempted_tools++;
    const detail = { kind: 'tool', name, ok: false };
    try {
      let r;
      if (fn.length >= 3) r = fn({}, ctx, {});
      else if (fn.length === 2) r = fn({}, ctx);
      else if (fn.length === 1) r = fn({});
      else r = fn();
      await withTimeout(r, 3000);
      detail.ok = true; record.invoke.succeeded_tools++;
    } catch (e) { detail.error = errStr(e); }
    record.invoke.details.push(detail);
    if (record.invoke.details.length > 100) break;
  }
  for (const [ev, fns] of eventHandlers) {
    for (const fn of fns) {
      record.invoke.attempted_events++;
      const detail = { kind: 'event', name: ev, ok: false };
      try {
        let r;
        if (fn.length >= 2) r = fn({}, ctx);
        else if (fn.length === 1) r = fn({});
        else r = fn();
        await withTimeout(r, 3000);
        detail.ok = true; record.invoke.succeeded_events++;
      } catch (e) { detail.error = errStr(e); }
      record.invoke.details.push(detail);
      if (record.invoke.details.length > 100) break;
    }
    if (record.invoke.details.length > 100) break;
  }
}

let exitCode = 1;
try {
  const entryUrl = pathToFileURL('/tmp/pkg/' + entryRel).href;
  const mod = await import(entryUrl);
  record.import_ok = true;
  const applyFn = mod.apply
    || (mod.default && typeof mod.default === 'object' ? mod.default.apply : undefined)
    || (typeof mod.default === 'function' ? mod.default : undefined)
    || mod.activate;
  if (typeof applyFn === 'function') {
    record.apply_found = true;
    const r = applyFn(makeCtx(), {});
    if (r && typeof r.then === 'function') await r;
    record.completed = true;
    await drive();
  }
  exitCode = record.import_ok ? 0 : 1;
} catch (e) {
  record.errors.push(String((e && e.stack) || e).slice(0, 2000));
  if (!record.import_ok) exitCode = 1;
}

try { fs.writeFileSync(outPath, JSON.stringify(record, null, 1) + '\n'); } catch {}
console.log('L2_DONE import_ok=' + record.import_ok + ' apply_found=' + record.apply_found + ' completed=' + record.completed + ' tools=' + record.invoke.attempted_tools + '/' + record.invoke.succeeded_tools + ' events=' + record.invoke.attempted_events + '/' + record.invoke.succeeded_events);
process.exit(record.import_ok ? 0 : 1);
