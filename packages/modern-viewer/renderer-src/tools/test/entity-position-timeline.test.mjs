import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EntityPositionTimeline} from '../../src/modern-viewer/entity-position-timeline.js';
import {patchRendererMovement} from '../minecraft-viewer-movement-patch.mjs';
test('bursts after idle retain a short staircase even with no prior cadence',()=>{
  for(const [delay,options] of [[80,{maxDelayMs:160,reserveMs:25}],[150,{}]]){
    const track=new EntityPositionTimeline(delay,options);
    track.push({x:0,y:64,z:0},0,{instant:true});
    let last=track.sample(900),peak=0;
    const packets=[1000,1000,1195,1195.1,1195.2,1661,1661,1661.1,1661.3];
    let next=0;
    for(let i=0;i<75;i++){
      const time=970+i*1000/60;
      while(next<packets.length && packets[next]<=time){
        track.push({x:(next+1)*.16,y:64+Math.min(1,Math.max(0,next-1)*.34),z:0},packets[next++],{from:last});
      }
      const p=track.sample(time);
      assert.ok(p.x>=last.x && p.x<=next*.16);
      peak=Math.max(peak,p.x-last.x);
      last=p;
    }
    assert.ok(peak<.095,'max burst step '+peak);
    assert.equal(last.x,9*.16);
  }
});
test('20Hz first-person and observer walking absorb delayed three-packet flushes without bursting or predicting',()=>{
  // Motion envelopes include coalesced socket events on the same clock tick.
  // Only use synthetic positions; the received path contains a right angle.
  for(const [delay,options] of [[80,{maxDelayMs:160,reserveMs:25}],[150,{}]]){
    const track=new EntityPositionTimeline(delay,options);
    const packets=Array.from({length:51},(_,i)=>{
      const t=i>=20 && i<=22 ? 1104 : i===27 ? 1400.05 : i===28 ? 1400.1 : i*50;
      return {t, x:Math.min(i,21)*.22,y:64,z:Math.max(0,i-21)*.22};
    });
    let last,peak=0,cornerError=Infinity;
    for(let i=0;i<180;i++){
      const time=i*1000/60;
      while(packets.length && packets[0].t<=time){
        const p=packets.shift();track.push(p,p.t,{from:last});
      }
      const p=track.sample(time);
      if(last)peak=Math.max(peak,Math.hypot(p.x-last.x,p.z-last.z));
      cornerError=Math.min(cornerError,Math.hypot(p.x-21*.22,p.z));
      assert.ok(!packets.length||p.x+p.z<packets[0].x+packets[0].z);
      last=p;
    }
    assert.ok(peak < .10,'no sub-frame multi-block skips, peak step='+peak);
    assert.ok(cornerError<.05,'the intermediate turn was not dropped');
    assert.ok(Math.abs(last.z-29*.22)<1e-6,'settled at the actual stop');
  }
});
for (const [mode, delay, options] of [
  ['first-person', 80, { maxDelayMs:160, reserveMs:25 }],
  ['third-person and dungeon follow', 150, {}],
]) test(`${mode}: steady visual steps despite alternating 20 Hz packet delays`, t => {
  for (const late of [20,35]) {
    const track=new EntityPositionTimeline(delay, options);
    let next=0, last, maxStep=0, squared=0, samples=0;
    for (let frame=0; frame<590; frame++) {
      const now=frame*1000/60;
      while(next*50+(next%2)*late<=now) {
        track.push({x:next*.2,y:64,z:0},next*50+(next%2)*late);
        next++;
      }
      const x=track.sample(now).x;
      assert.ok(x <= (next-1)*.2, 'never run past the latest delivered packet');
      if(frame>60) {
        const step=x-last;
        assert.ok(step>0 && step<.08, `step=${step}`);
        squared+=(step-4/60)**2;
        maxStep=Math.max(maxStep,step);
        samples++;
      }
      last=x;
    }
    const rms=Math.sqrt(squared/samples);
    t.diagnostic(`+${late}ms: step RMS error ${rms.toFixed(5)} blocks, max step ${maxStep.toFixed(4)}`);
    assert.ok(rms<.004, `step RMS error ${rms}`);
    assert.equal(track.sample(11000).x,(next-1)*.2);
  }
});

test('a late RAF sample cannot rewind frame time or replay the preceding packet interval',()=>{
  const track=new EntityPositionTimeline();
  for(let n=0;n<=4;n++)track.push({x:n*.2,y:64,z:0},50*n);
  const p=track.sample(200).x;
  assert.equal(track.sample(193).x,p);
  assert.ok(Math.abs(track.sample(210).x-p-.04)<1e-9);
});
test('20Hz movement renders constant speed at 60Hz despite interleaved repeated snapshots',()=>{
  const c=new EntityPositionTimeline(),values=[];
  for(let t=0;t<=1000;t+=10) {
    if(t%50===0)c.push({x:t/250,y:64,z:0},t);
    for(const offset of [0,5])if(t+offset>=150)values.push(c.sample(t+offset).x);
  }
  for(let i=1;i<values.length;i++)assert.ok(Math.abs(values[i]-values[i-1]-.02)<1e-9);
  c.push({x:4,y:64,z:0},1100);c.push({x:4,y:64,z:0},1200);
  assert.equal(c.sample(1300).x,4,'stop at the last received position; never extrapolate');
});
test('jittered arrivals stay inside received segments; teleport, long pause and vehicle instant never glide',()=>{
  const c=new EntityPositionTimeline();c.push({x:0,y:64,z:0},0);c.push({x:1,y:64,z:0},90);c.push({x:2,y:64,z:0},110);
  for(let t=110;t<210;t++)assert.ok(c.sample(t).x>=0 && c.sample(t).x<=2);
  c.push({x:50,y:70,z:5},250);assert.equal(c.sample(250).x,50);
  c.push({x:51,y:70,z:5},2000);assert.equal(c.sample(2000).x,51);
  c.push({x:52,y:70,z:5},2050,{instant:true});assert.equal(c.sample(2050).x,52);
  for(let t=2100;t<10000;t+=10)c.push({x:52,y:70,z:5},t);assert.ok(c.samples.length<=32);
});
test('short network stalls resume from the visible position, while pose-only repeats do not restart travel',()=>{
  const c=new EntityPositionTimeline();c.push({x:0,y:64,z:0},0);
  c.push({x:1,y:64,z:0},50);c.push({x:1,y:64,z:0},80);
  assert.equal(c.samples.at(-1).at,50);
  const from={...c.sample(600)};
  c.push({x:2,y:64,z:0},600,{from});
  assert.equal(c.sample(600).x,1);assert.equal(c.sample(675).x,1.5);assert.equal(c.sample(750).x,2);
});
test('10Hz jitter does not periodically run out of snapshots or rewind when the reserve grows',()=>{
  const c=new EntityPositionTimeline(),values=[];
  const packets=Array.from({length:61},(_,i)=>({at:i*100+(i%2?35:0),x:i*.4}));
  for(let t=0;t<=6000;t+=5){
    while(packets.length&&packets[0].at<=t){const p=packets.shift();c.push({x:p.x,y:64,z:0},p.at);}
    const p=c.sample(t);if(t>500&&t<5800)values.push(p.x);
  }
  const steps=values.slice(1).map((x,i)=>x-values[i]);
  assert.ok(steps.every(x=>x>0 && x<.04),`no hold, reverse or catch-up jump: ${Math.min(...steps)}..${Math.max(...steps)}`);
  assert.ok(c.delayMs>=165 && c.delayMs<=250);
  assert.equal(c.sample(10000).x,24,'stop at the final authoritative sample');
});
test('resuming ordinary motion after a long idle blends from the displayed root; stale packets are ignored',()=>{
  const c=new EntityPositionTimeline();c.push({x:0,y:64,z:0},0,{instant:true});
  c.push({x:.2,y:64,z:0},5000,{from:{x:0,y:64,z:0}});
  assert.equal(c.sample(5000).x,0);
  assert.ok(c.sample(5075).x>0 && c.sample(5075).x<.2);
  c.push({x:-1,y:64,z:0},4900);
  assert.equal(c.sample(5300).x,.2);
});
test('the pinned renderer uses the buffer and retains passenger/deletion tween cancellation',()=>{
  const original=readFileSync(new URL('../../node_modules/minecraft-renderer/dist/minecraft-renderer.js',import.meta.url),'utf8');
  const patched=patchRendererMovement(original);assert.match(patched,/timeline\.sample/);
  assert.ok(patched.includes('CortiRenderAtTime(this,t,_cortiRafAt)'));
  assert.ok(patched.includes('timeline.sample(CortiRenderSampleTime(),'));
  assert.ok(patched.includes('if(e.delete){if(!i)return;i.userData._posTween?.stop()'));
  assert.throws(()=>patchRendererMovement(patched),/锚点/);
});
