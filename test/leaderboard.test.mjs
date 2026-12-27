// Leaderboard tests: three axes, never composited. Runs on any platform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDataset } from '../lib/dataset.mjs';
import { wilson } from '../lib/dataset.mjs';
import { buildLeaderboard, writeLeaderboard, maxLevel, cmpVersion } from '../lib/leaderboard.mjs';

function ev(pkg, version, over={}) {
  const base = {
    schema:'dsh-observed/evidence@1', package:pkg, version, spec:`${pkg}@${version}`,
    generated_at:'2026-12-25T00:00:00.000Z', tarball_sha256:'abc', host_profile:'dsh@0.2.x',
    phases:[{name:'load',ran:true,exit:0}], observations:[],
    canary:{injected:7,touched:0,touched_paths:[]}, network:{attempts:[],execs:[]},
    coverage:{judgeable:true,levels_reached:['L0','L1','L2'],unjudgeable_reason:null},
    reproduce:`dsh-observed scan ${pkg}@${version}`,
  };
  return {...base,...over};
}
function tmpdir(){return fs.mkdtempSync(path.join(os.tmpdir(),'dsh-obs-lb-'));}

test('maxLevel + cmpVersion',()=>{
  assert.equal(maxLevel([]),null);
  assert.equal(maxLevel(['L0']),'L0');
  assert.equal(maxLevel(['L1','L2','L0']),'L2');
  assert.ok(cmpVersion('0.5.8','0.5.11')<0);
  assert.ok(cmpVersion('2.0','10.0')<0);
  assert.equal(cmpVersion('1.0.0','1.0.0'),0);
});

test('buildLeaderboard: three axes separate, no composite score/rank field',()=>{
  const batch=tmpdir(), data=tmpdir();
  const many = Array.from({length:5},(_,i)=>({kind:'file_read',phase:'load',path:`/tmp/a${i}`,count:1,verdict:'plugin'}));
  const files=[
    ev('dsh-a','1.0.0'),
    ev('dsh-a','1.0.1',{observations:many}),
    ev('dsh-b','2.0.0',{coverage:{judgeable:false,levels_reached:[],unjudgeable_reason:'ERR_MODULE_NOT_FOUND'}}),
    ev('dsh-c','0.1.0',{coverage:{judgeable:true,levels_reached:['L0'],unjudgeable_reason:null}, canary:{injected:7,touched:1,touched_paths:['/tmp/home/.npmrc']}}),
  ];
  files.forEach((e,i)=>fs.writeFileSync(path.join(batch,`f${i}.json`),JSON.stringify(e)));
  buildDataset({batchDir:batch,outDir:data,date:'2026-12-25',subset:'test'});
  const lb=buildLeaderboard({dataDir:data});
  assert.equal(lb.schema,'dsh-observed/leaderboard@1');
  assert.equal(lb.summary.total,4);
  assert.equal(lb.summary.packages,3);
  assert.equal(lb.axes.coverage.length,4);
  // dsh-b is not judgeable, so it is counted out of the density axis instead of being
  // sorted among the rows that did load (the 2026-12-28 defect).
  assert.equal(lb.axes.evidence_density.length,3);
  assert.equal(lb.summary.evidence_density_excluded_unjudgeable,1);
  assert.ok(!lb.axes.evidence_density.some((r)=>r.judgeable===false));
  assert.equal(lb.axes.version_history.length,3);
  // coverage: L2 first, unjudgeable last among?
  assert.equal(lb.axes.coverage[0].max_level,'L2');
  assert.equal(lb.axes.coverage.at(-1).judgeable,false);
  assert.equal(lb.axes.coverage.at(-1).unjudgeable_reason,'ERR_MODULE_NOT_FOUND');
  // evidence_density sorted desc
  assert.equal(lb.axes.evidence_density[0].spec,'dsh-a@1.0.1');
  assert.equal(lb.axes.evidence_density[0].observations,5);
  // version_history: dsh-a has 2 versions, first
  assert.equal(lb.axes.version_history[0].package,'dsh-a');
  assert.equal(lb.axes.version_history[0].versions_count,2);
  assert.equal(lb.axes.version_history[0].latest_version,'1.0.1');
  assert.equal(lb.axes.version_history[0].diffs.length,1);
  assert.equal(lb.axes.version_history[0].diffs[0].changed,true);
  // no composite score anywhere
  const s=JSON.stringify(lb);
  assert.ok(!/"score"|"total_rank"|"composite"/.test(s), 'must not contain composite score fields');
  assert.match(lb.note,/never combined/);
});

test('by_stratum: absent without selection.json, per-stratum denominators when present',()=>{
  const batch=tmpdir(), data=tmpdir();
  const files=[
    ev('dsh-a','1.0.0'),
    ev('dsh-b','1.0.0'),
    ev('dsh-b','1.0.1',{coverage:{judgeable:false,levels_reached:[],unjudgeable_reason:'ERR_MODULE_NOT_FOUND'}}),
    ev('@scope/dsh-c','2.0.0'),
  ];
  files.forEach((e,i)=>fs.writeFileSync(path.join(batch,`f${i}.json`),JSON.stringify(e)));
  buildDataset({batchDir:batch,outDir:data,date:'2026-12-25',subset:'test'});

  // no selection.json -> nothing claimed
  assert.equal(buildLeaderboard({dataDir:data}).by_stratum,null);

  // selection.json present -> rows inherit their package's stratum; scoped names stay intact
  fs.writeFileSync(path.join(data,'2026-12-25','selection.json'),JSON.stringify({
    schema:'dsh-observed/selection@1',
    strata:{ popular:[{spec:'dsh-a@1.0.0'},{spec:'@scope/dsh-c@2.0.0'}], redline:[{spec:'dsh-b@1.0.0'}] },
  }));
  const lb=buildLeaderboard({dataDir:data});
  const s=lb.by_stratum.by_stratum;
  assert.equal(s.popular.rows,2,'both versions of a selected package stay in its stratum');
  assert.equal(s.popular.packages,2);
  assert.equal(s.popular.judgeable,2);
  assert.equal(s.popular.reached_L2,2);
  assert.equal(s.redline.rows,2);
  assert.equal(s.redline.judgeable,1);
  assert.equal(s.redline.judgeable_rate,0.5);
  assert.ok(s.redline.judgeable_wilson95[0] < 0.5 && s.redline.judgeable_wilson95[1] > 0.5);
  assert.equal(s.outside_selection,undefined,'every package in this dataset was selected');
  assert.match(lb.by_stratum.note,/not risk levels/);
  assert.match(lb.by_stratum.note,/pooled/i);
});

test('writeLeaderboard writes parseable file',()=>{
  const batch=tmpdir(), data=tmpdir();
  fs.writeFileSync(path.join(batch,'a.json'),JSON.stringify(ev('dsh-x','1.0.0')));
  buildDataset({batchDir:batch,outDir:data,date:'2026-12-25'});
  const out=path.join(tmpdir(),'lb.json');
  const lb=writeLeaderboard({dataDir:data},out);
  const parsed=JSON.parse(fs.readFileSync(out,'utf8'));
  assert.equal(parsed.schema,lb.schema);
  assert.equal(parsed.summary.total,1);
});


// Wilson 95% interval, checked against values computed outside this codebase.
// 900/1000 -> 87.98-91.71, 270/300 -> 86.08-92.91, 9/10 -> 59.58-98.21.
// The pre-2026-12-27 formula divided by 1+z^2/(2n) instead of 1+z^2/n and printed
// 88.15-91.89 for 900/1000: too narrow, i.e. more certainty than the sample supports.
test('wilson: reference values, and never narrower than the reference', () => {
  const cases = [[900, 1000, [0.87985, 0.91709]], [270, 300, [0.86081, 0.92907]], [9, 10, [0.59585, 0.98212]]];
  for (const [k, n, want] of cases) {
    const got = wilson(k, n);
    assert.ok(Math.abs(got[0] - want[0]) < 1e-4, k + "/" + n + " low " + got[0]);
    assert.ok(Math.abs(got[1] - want[1]) < 1e-4, k + "/" + n + " high " + got[1]);
    // Sanity: the interval brackets the point estimate and is wide enough to contain it.
    assert.ok(got[0] <= k / n && k / n <= got[1]);
  }
  assert.deepEqual(wilson(0, 0), [0, 0]);
});
