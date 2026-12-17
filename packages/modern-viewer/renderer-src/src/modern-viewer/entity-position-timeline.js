/** A bounded visual-only snapshot buffer. Never predicts beyond a received
 * position. Repeated pose/equipment packets cannot restart the movement arc. */
export class EntityPositionTimeline {
  constructor(delayMs=150,{maxDelayMs=250,reserveMs=30}={}){
    this.minDelayMs=delayMs;this.delayMs=delayMs;this.samples=[];
    this.maxDelayMs=maxDelayMs;this.reserveMs=reserveMs;
    this.arrivalGaps=[];this.playbackAt=null;this.frameAt=null;
  }
  push(position,now,{instant=false,from=position}={}) {
    const last=this.samples.at(-1);
    if(!['x','y','z'].every(k=>Number.isFinite(position[k])) || !Number.isFinite(now))return;
    const gap=last?now-last.receivedAt:Infinity;
    if(gap<0)return;
    if(!instant && last && ['x','y','z'].every(k=>position[k]===last[k]))return;
    const reset=instant || !last || Math.hypot(position.x-last.x,position.y-last.y,position.z-last.z)>4;
    let at=now,retimed=false;
    if(reset || gap>Math.max(500,this.delayMs*3)){
      this.arrivalGaps.length=0;
      this.delayMs=this.minDelayMs;
    }else if(gap<=500) {
      this.arrivalGaps.push(gap);
      if(this.arrivalGaps.length>24)this.arrivalGaps.shift();
      const sorted=[...this.arrivalGaps].sort((a,b)=>a-b);
      this.delayMs=Math.max(this.minDelayMs,Math.min(this.maxDelayMs,sorted[Math.floor((sorted.length-1)*.9)]+this.reserveMs));
      // A jitter buffer alone still plays 80/20 ms arrivals as a sequence of
      // slow/fast steps. Recover the observed tick cadence over several gaps.
      // Only retime buffered snapshots; never predict a new position.
      const gaps=this.arrivalGaps, span=Math.min(gaps.length,8);
      if(span>=2){
        let sum=0,regularTicks=0;
        for(let i=gaps.length-span;i<gaps.length;i++){
          sum+=gaps[i];
          if(Math.abs(gaps[i]-50)<=10)regularTicks++;
        }
        const mean=sum/span;
        const cadence=Math.abs(mean-50)<=10?50:Math.abs(mean-100)<=12?100:0;
        const predicted=last.at+cadence;
        if(regularTicks>=4 && gap<=180) {
          // The socket can flush three distinct 20Hz steps in the same ms.
          // Keep the corner/step between endpoints. Correct phase gradually
          // and bound added delay below the tween's 100ms completion margin.
          const next=last.at+50;
          at=Math.max(now-Math.max(0,this.minDelayMs-40),
            Math.min(now+60,next+Math.max(-6,Math.min(6,(now-next)*.12))));
          retimed=at>last.at;
        }else if(cadence && Math.abs(now-predicted)<=48)at=predicted+(now-predicted)*.12;
      }
    }
    if(reset) {
      this.samples.length=0;
      this.samples.push({...(instant||last?position:from),at:now-this.delayMs});
      this.playbackAt=now-this.delayMs;this.frameAt=now;
    } else if(gap>Math.max(500,this.delayMs*3)) {
      // A delayed packet starts at the displayed position. Do not instantly
      // consume most of an old segment just because its timestamp is stale.
      const displayed={...from};
      this.samples.length=0;
      this.samples.push({...displayed,at:now-this.delayMs});
      this.playbackAt=now-this.delayMs;this.frameAt=now;
    }
    if(!reset && !retimed && gap<4 && this.samples.at(-1)===last) {
      // Bursts can also arrive directly after idle with no stable cadence.
      // Spread the unplayed group over the remaining presentation window.
      // Do not move any point past which the camera has already advanced.
      const rows=this.samples;
      let start=rows.length;
      while(start>1 && now-rows[start-1].receivedAt<4 && rows[start-1].at>this.playbackAt)start--;
      if(start<rows.length && this.frameAt<=rows[start].receivedAt){
        const anchor=Math.max(rows[start-1].at,this.playbackAt,now-this.delayMs);
        const count=rows.length-start+1;
        const step=Math.min(50,(now+60-anchor)/count);
        if(step>0) {
          for(let i=start;i<rows.length;i++)rows[i].at=anchor+(i+1-start)*step;
          at=anchor+count*step;
          retimed=true;
        }
      }
    }
    if(last && !reset && !retimed && gap===0 && this.samples.at(-1)===last) {
      at=last.at;
      this.samples.pop();
    }
    this.samples.push({x:position.x,y:position.y,z:position.z,at:Math.max(at,this.samples.at(-1)?.at??at),receivedAt:now});
    if(this.samples.length>32)this.samples.splice(0,this.samples.length-32);
  }
  sample(now,out={}) {
    const rows=this.samples;
    if(!rows.length || !Number.isFinite(now))return null;
    // A packet just before paint can have a later arrival time than that
    // frame's RAF timestamp. Count this delta at most once.
    now=Math.max(this.frameAt??now,now);
    const desired=now-this.delayMs;
    if(this.frameAt===null)this.playbackAt=desired;
    else {
      const dt=Math.max(0,now-this.frameAt);
      // Grow/shrink the jitter reserve without rewinding the actor or jumping
      // to a new clock. Only received segments are played; never extrapolate.
      const error=desired-(this.playbackAt+dt);
      this.playbackAt+=dt*(1+Math.max(-.2,Math.min(.1,error/250)));
    }
    this.frameAt=now;
    const time=this.playbackAt=Math.min(this.playbackAt,rows.at(-1).at);
    while(rows.length>2 && rows[1].at<=time)rows.shift();
    const a=rows[0],b=rows[1]??a;
    const t=b.at>a.at?Math.max(0,Math.min(1,(time-a.at)/(b.at-a.at))):1;
    for(const k of ['x','y','z'])out[k]=a[k]+(b[k]-a[k])*t;
    return out;
  }
}
