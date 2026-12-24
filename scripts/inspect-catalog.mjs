import fs from 'node:fs';
for (const f of ['/tmp/catalog/package/index.json', '/tmp/catalog/package/plugins.json', '/tmp/catalog/package/package.json']) {
  console.log('===', f);
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (Array.isArray(j)) {
      console.log('array len', j.length);
      console.log('first keys', j[0] && Object.keys(j[0]));
      console.log(JSON.stringify(j[0], null, 1).slice(0, 2500));
    } else {
      console.log('keys', Object.keys(j));
      for (const k of Object.keys(j)) {
        const v = j[k];
        console.log(k, Array.isArray(v) ? `array(${v.length}) firstKeys=${v[0] && Object.keys(v[0])}` : typeof v === 'object' ? `object keys=${v && Object.keys(v).slice(0,15)}` : v);
      }
      const arrKey = Object.keys(j).find((k) => Array.isArray(j[k]));
      if (arrKey) console.log('sample', JSON.stringify(j[arrKey][0], null, 1).slice(0, 2500));
    }
  } catch (e) { console.log('ERR', e.message); }
}
