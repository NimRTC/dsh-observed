// L1 fake-host runner. Copied into the (writable) work package copy as
// .dsh-observed-l1-runner.mjs and executed inside the sandbox.
// Imports the plugin entry (L0), then if the module exports a Cordis-style
// `apply(ctx, config)` it invokes it once with a recording fake ctx (L1):
// inject/on/effect/get/tool are stubbed, service calls are recorded, and no
// real host service is ever contacted. The record lands in /tmp/out.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const outPath = process.env.L1_OUT || '/tmp/out/l1-record.json';
const entryRel = process.env.L1_ENTRY || 'index.js';
const record = {
  import_ok: false,
  apply_found: false,
  completed: false,
  errors: [],
  injects: [],
  events: [],
  tools: [],
  registrations: [],
  service_calls: [],
  accesses: [],
  effects: 0,
};
const seenAccess = new Set();
function noteAccess(p) {
  const key = String(p);
  if (record.accesses.length < 500 && !seenAccess.has(key)) { seenAccess.add(key); record.accesses.push(key); }
}
function noteServiceCall(s) {
  if (record.service_calls.length < 500) record.service_calls.push(String(s));
}

function callableStub(label) {
  const fn = function stub() { noteServiceCall(label + '()'); return fn; };
  return new Proxy(fn, {
    get(t, prop) {
      if (prop === 'then') return undefined;
      if (prop === Symbol.toPrimitive) return () => '';
      noteAccess(label + '.' + String(prop));
      return fn;
    },
    apply() { noteServiceCall(label + '()'); return fn; },
  });
}

const loggerStub = new Proxy({}, {
  get(t, prop) {
    if (prop === 'then') return undefined;
    return () => {};
  },
});

function serviceStub(name) {
  const base = new Proxy({}, {
    get(t, prop) {
      if (prop === 'then') return undefined;
      if ((name === 'tools' || name === 'commands') && (prop === 'register' || prop === 'add' || prop === 'registerTool')) {
        return (...a) => {
          const t = a[0] && typeof a[0] === 'object' ? (a[0].name || '') : String(a[0] || '');
          if (t && !record.tools.includes(t)) record.tools.push(t);
          record.registrations.push(`${name}.register:${t}`);
          return () => {};
        };
      }
      if (name === 'settings' && prop === 'register') {
        return (ns, schema, opts) => {
          record.registrations.push('settings.register:' + String(ns));
          return {
            get: () => ({}),
            watch: () => () => {},
            onChange: () => {},
            set: () => {},
          };
        };
      }
      if (name === 'credentials' && (prop === 'resolve' || prop === 'describe')) {
        return (...a) => { noteServiceCall(`credentials.${String(prop)}`); return {}; };
      }
      noteAccess(`service:${name}.${String(prop)}`);
      return (...a) => {
        noteServiceCall(`${name}.${String(prop)}`);
        return callableStub(`${name}.${String(prop)}`);
      };
    },
  });
  return base;
}

function makeCtx(services = {}) {
  const target = {};
  const ctx = new Proxy(target, {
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
            } catch (e) { record.errors.push('inject: ' + (e && e.message)); }
            return () => {};
          };
        case 'on':
          return (ev, ...rest) => { record.events.push(String(ev)); return () => {}; };
        case 'effect':
          return (fn) => {
            record.effects++;
            try { if (typeof fn === 'function') fn(); } catch (e) { record.errors.push('effect: ' + (e && e.message)); }
            return () => {};
          };
        case 'get':
          return (name) => serviceStub(String(name));
        case 'tool':
          return (...a) => {
            const t = a[0] && typeof a[0] === 'object' ? (a[0].name || '') : String(a[0] || '');
            if (t && !record.tools.includes(t)) record.tools.push(t);
            return () => {};
          };
        case 'tools':
        case 'commands':
          return serviceStub(String(prop));
        case 'provide':
        case 'set':
          return (name) => { record.registrations.push(`ctx.${String(prop)}:${String(name)}`); return () => {}; };
        case 'logger':
          return loggerStub;
        case 'settings':
          return serviceStub('settings');
        case 'locale':
          return serviceStub('locale');
        case 'credentials':
          return serviceStub('credentials');
        default:
          noteAccess('ctx.' + String(prop));
          return callableStub('ctx.' + String(prop));
      }
    },
  });
  return ctx;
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
  }
  exitCode = record.import_ok ? 0 : 1;
} catch (e) {
  record.errors.push(String((e && e.stack) || e).slice(0, 2000));
  if (!record.import_ok) exitCode = 1;
}

try { fs.writeFileSync(outPath, JSON.stringify(record, null, 1) + '\n'); } catch {}
console.log('L1_DONE import_ok=' + record.import_ok + ' apply_found=' + record.apply_found + ' completed=' + record.completed);
process.exit(record.import_ok ? 0 : 1);
