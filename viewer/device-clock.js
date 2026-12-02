// Both the telemetry panel and the room use the inclusive replay clock, including seeks.
function upperBound(rows, time) {
  let lo=0, hi=rows.length;
  while (lo<hi) {
    const mid=(lo+hi)>>>1;
    if (rows[mid].t<=time) lo=mid+1;
    else hi=mid;
  }
  return lo;
}

export function createDeviceClock(data) {
  const order=(a,b)=>a.t-b.t || (a.eventOrder||0)-(b.eventOrder||0);
  const events=[...data.events].sort(order), commands=[...data.logs].sort(order);
  let states={...data.initial}, changedAt={}, eventCount=0, commandCount=0;
  return {
    seek(time) {
      const count=upperBound(events,time);
      if (count<eventCount) {
        states={...data.initial}; changedAt={}; eventCount=0;
      }
      for (;eventCount<count;eventCount++) {
        const event=events[eventCount];
        for (const {deviceId,values} of event.changes) {
          const old=states[deviceId]||{};
          if (Object.keys(values).some(k=>JSON.stringify(old[k])!==JSON.stringify(values[k]))) {
            states[deviceId]={...old,...values};
            changedAt[deviceId]=event.t;
          }
        }
      }
      commandCount=upperBound(commands,time);
      return states;
    },
    get eventCount(){return eventCount;},
    get commandCount(){return commandCount;},
    get changedAt(){return changedAt;}
  };
}

// Motor start reports carry direction; the final report carries the measured position.
// Interpolate scene geometry only between the two. Cards retain the measured fields.
export function motorPositions(data) {
  const tracks=new Map();
  for (const d of data.devices) {
    const initial=data.initial[d.id]?.position_percent_open;
    if(initial?.status!=='known')continue;
    tracks.set(d.id,{initial:initial.value,points:[],pending:null});
  }
  for (const event of data.events) for (const {deviceId,values} of event.changes) {
    const track=tracks.get(deviceId);
    if(!track)continue;
    const motion=values.motion_state?.value;
    const pos=values.position_percent_open;
    if (pos?.status==='known') {
      const start=track.pending??event.t;
      track.points.push({t:event.t,start,to:pos.value,from:track.points.at(-1)?.to??track.initial});
      track.pending=null;
    }
    if (motion==='opening'||motion==='closing') track.pending=event.t;
    else if(motion==='idle')track.pending=null;
  }
  return (time,id)=>{
    const track=tracks.get(id);
    if(!track)return 0;
    const n=upperBound(track.points,time), next=track.points[n];
    if(next&&time>=next.start&&next.t>next.start) {
      const u=(time-next.start)/(next.t-next.start);
      return next.from+(next.to-next.from)*u*u*(3-2*u);
    }
    return n?track.points[n-1].to:track.initial;
  };
}

// Keep authored reach/hinge timing when available; add door sensor transitions missing
// from the animation track. Other devices' telemetry fields never actuate a door.
export function applianceDoorTrack(timeline, target, deviceId) {
  const authored=timeline.propStateTimeline?.find(v=>v.target===target);
  const events=(authored?.events||[]).map(e=>({...e}));
  const initial=timeline.initial[deviceId]?.door_state?.value;
  const initialState=initial==='locked'?'closed':initial??authored?.initialState??'closed';
  let reported=false;
  for (const e of timeline.events) {
    for (const c of e.changes) {
      const field=c.values.door_state;
      if (c.deviceId!==deviceId||field?.status!=='known'||!['open','closed','locked'].includes(field.value))continue;
      reported=true;
      const pose=field.value==='locked'?'closed':field.value;
      const last=events.findLast(p=>p.time<=e.t);
      if((last?.value??initialState)!==pose){
        events.push({time:e.t,start:e.t-.45,value:pose});
        events.sort((a,b)=>a.time-b.time);
      }
    }
  }
  if (!reported&&!authored)return null;
  events.sort((a,b)=>a.time-b.time);
  for(let i=1;i<events.length;i++)events[i].start=Math.max(events[i].start??events[i].time-.45,events[i-1].time);
  return {initialState,events};
}
