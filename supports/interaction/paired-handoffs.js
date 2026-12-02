import {interactionBlock,reservedStock} from './interaction-block.js';
// Replay an ordered set of local schedule edits against this day's calibrated actions.
import {stageObject,rescheduleStroke} from './prestage.js?v=1';
import {applyReachChange} from './episode-reach.js';
import {applyTransferDetour} from './transfer-fit.js';

// Move a continuous native walk across a pickup or deposit without exchanging the
// order of any hand operations. The object travels with its recorded owner.
function crossWalk(m,props,rt,op){
 const list=m.segments,i=list.findIndex(s=>s.id===op.window[0][0]);
 const src=list.slice(i,i+op.window.length),before=op.direction==='before';
 if(i<1||src.length!==op.window.length||src.some((s,j)=>s.id!==op.window[j][0]||Math.abs(s.start-op.window[j][1])>.00002||Math.abs(s.end-op.window[j][2])>.00002||s.activityId!==src[0].activityId||s.privacy||s.logIds?.length||s.plannedDeviceCueMs!=null))throw Error('Changed handoff window '+op.step);
 const oldWalk=before?src[0]:src.at(-1),work=before?src.slice(1):src.slice(0,-1);
 if(!oldWalk.routePlan||oldWalk.routePlan.screen?.crossings?.length||!work.some(s=>s.id===op.step)||work.some(s=>s.routePlan))throw Error('Invalid handoff route');
 const order=before?[...work,oldWalk]:[oldWalk,...work],out=[],offsets=new Map(),station=op.station;
 let time=src[0].start,prev=list[i-1];
 for(const old of order){
  const row={...old,start:time,end:time+old.end-old.start,previousStepId:prev.id,blend_seconds:.32};
  if(row.carryFromStep)row.carryFromStep=prev.id;
  row.clock_start=new Date(Math.round(time*1000)).toISOString().slice(11,23);
  const dt=time-old.start;if(Number.isFinite(row.contactTime))row.contactTime+=dt;
  if(row.toolHandoff)row.toolHandoff={...row.toolHandoff,start:row.toolHandoff.start+dt};
  if(old===oldWalk){
   const snapshot=before?work.at(-1).state_after:work[0].state_before;
   row.handsBefore=row.handsAfter=before?work.at(-1).handsAfter:work[0].handsBefore;
   row.siteBefore=before?station:src[0].siteBefore;row.siteAfter=before?src.at(-1).siteAfter:station;
   row.state_before={...snapshot,site:row.siteBefore};row.state_after={...snapshot,site:row.siteAfter};
   row.routePlan={...oldWalk.routePlan,start:row.start,end:row.end};row._overrides={...row._overrides};
   for(const j of Object.keys(row._overrides))if(/(Left|Right)(Shoulder|Arm|ForeArm|Hand)/.test(m.bone_names[j]))delete row._overrides[j];
   rt.copyCarriedArms(row,prev);
   const continuing={left:null,right:null};
   for(const side of ['left','right'])if(row.handsBefore[side]&&row.handsBefore[side]===old.handsBefore[side])continuing[side]=row.handsBefore[side];
   if(continuing.left||continuing.right){
    const saved={handsBefore:continuing,_overrides:{}};
    rt.copyCarriedArms(saved,{...old,end:(old.start+old.end)/2});
    Object.assign(row._overrides,saved._overrides);
   }
  }else{
   row._matrix=old._matrix.clone();row._rotation=old._rotation.clone();
   if(row.transferStance){row._matrix.elements[12]+=row.transferStance[0];row._matrix.elements[14]-=row.transferStance[1];delete row.transferStance;}
   applyTransferDetour(new Map([[row.id,row]]),{...op,group:[row.id],routes:[]});
   row.siteBefore=row.siteAfter=station;row.state_before={...row.state_before,site:station};row.state_after={...row.state_after,site:station};
  }
  offsets.set(row.id,dt);time=row.end;out.push(row);prev=row;
 }
 const restored=[],after=list[i+src.length];
 if(after){src.push(after);const r={...after,previousStepId:prev.id};if(r.carryFromStep===after.previousStepId)r.carryFromStep=prev.id;out.push(r);}
 for(const n of Object.values(props))for(const [j,e] of n.spec.events.entries())if(offsets.has(e.step)){
  const delta=offsets.get(e.step),v={...e,start:e.start+delta,end:e.end+delta};
  if(e.contact)v.contact={...e.contact,at:e.contact.at+delta,settled:e.contact.settled+delta};
  if(e.step===op.step&&op.contact){v.contact=op.contact;v.start=op.contact.at;v.end=op.contact.settled;}
  restored.push([n.spec.events,j,e]);n.spec.events[j]=v;
 }
 list.splice(i,src.length,...out);const unbind=rt.bindReachRows(out);
 return ()=>{for(const [a,j,e] of restored)a[j]=e;unbind();list.splice(i,out.length,...src);};
}

function clearHand(m,row,side,object,support){
 const hands=side==='right'?'Right':'Left';
 row._overrides={...row._overrides};
 for(const key of Object.keys(row._overrides))if(m.bone_names[key].split(':').at(-1).startsWith(hands))delete row._overrides[key];
 for(const [slot,state] of [['handsBefore','state_before'],['handsAfter','state_after']]){
  row[slot]={...row[slot],[side]:null};row[state]={...row[state],[side]:'empty',[object]:support};
 }
}
function releaseToolFirst(m,props,rt,op){
 const list=m.segments,i=list.findIndex(s=>s.id===op.window[0][0]),src=list.slice(i,i+op.window.length),put=src.at(-1),first=src[0],side=op.side;
 if(i<1||put.id!==op.step||src.some((v,j)=>v.id!==op.window[j][0]||Math.abs(v.start-op.window[j][1])>.00003||Math.abs(v.end-op.window[j][2])>.00003||v.activityId!==first.activityId||v.plannedDeviceCueMs!=null||v.logIds?.length||v.hidden||v.privacy)||src.some(v=>v.handsBefore[side]!==op.key)||put.handsAfter[side])throw Error('Tool release order precondition');
 let t=first.start,prev=list[i-1];const out=[],times=new Map(),saved=[];
 for(const original of [put,...src.slice(0,-1)]){
  const dt=t-original.start,row={...original,start:t,end:original.end+dt,clock_start:new Date(Math.round(t*1000)).toISOString().slice(11,23),previousStepId:prev.id,blend_seconds:.32};
  if(row.routePlan)row.routePlan={...row.routePlan,start:t,end:row.end};
  if(row.carryFromStep)row.carryFromStep=prev.id;
  if(Number.isFinite(row.contactTime))row.contactTime+=dt;
  if(row.toolHandoff)row.toolHandoff={...row.toolHandoff,start:row.toolHandoff.start+dt};
  if(original===put){
   row.handsBefore={...first.handsBefore};row.handsAfter={...first.handsBefore,[side]:null};
   row.siteBefore=row.siteAfter=first.siteBefore;row.state_before={...first.state_before};row.state_after={...first.state_before,[side]:'empty',[op.key]:op.support};
   row._matrix=put._matrix.clone();row._rotation=put._rotation.clone();
   if(row.transferStance){row._matrix.elements[12]+=row.transferStance[0];row._matrix.elements[14]-=row.transferStance[1];delete row.transferStance;}
   applyTransferDetour(new Map([[row.id,row]]),{...op,group:[row.id],routes:[]});
  }else clearHand(m,row,side,op.key,op.support);
  out.push(row);times.set(row.id,dt);t=row.end;prev=row;
 }
 const after=list[i+src.length];
 if(after){out.push({...after,previousStepId:prev.id,...(after.carryFromStep===put.id?{carryFromStep:prev.id}:{})});src.push(after);}
 for(const n of Object.values(props))for(const [j,e] of n.spec.events.entries())if(times.has(e.step)){
  const d=times.get(e.step),z={...e,start:e.start+d,end:e.end+d};if(e.contact)z.contact={...e.contact,at:e.contact.at+d,settled:e.contact.settled+d};
  if(e.step===put.id&&op.contact){z.start=op.contact.at;z.end=op.contact.settled;z.contact=op.contact;}
  saved.push([n.spec.events,j,e]);n.spec.events[j]=z;
 }
 list.splice(i,src.length,...out);const undo=rt.bindReachRows(out);
 return ()=>{for(const [a,j,e] of saved)a[j]=e;undo();list.splice(i,out.length,...src);};
}
function joinApproach(m,rt,op){
 const l=m.segments,ia=l.findIndex(s=>s.id===op.join.near),ib=l.findIndex(s=>s.id===op.walk);
 const i=Math.min(ia,ib),a=l[i],b=l[i+1],prev=l[i-1],after=l[i+2],leg=op.join.leg;
 if(i<1||Math.abs(ia-ib)!==1||a.activityId!==b.activityId||[a,b].some(s=>s.plannedDeviceCueMs!=null||s.logIds?.length||!s.routePlan||s.routePlan.screen?.crossings?.length)||['left','right'].some(h=>a.handsAfter[h]!==b.handsBefore[h]))throw Error('The two walks cannot be joined.');
 const available=b.end-a.start,slack=available-leg.duration;
 if(slack<-.0001||slack>1.501)throw Error('The continuous approach does not fit.');
 const model=l.find(s=>s._route&&s.routePlan?.phases&&!s.cleaningSource&&!s._floorSource&&!s.pairedGuitar&&leg.frames===s.frames&&leg.walkFrames===s.walkFrames&&leg.fps===s.fps&&Math.abs(leg.stride-s.strideMeters)<.001);
 if(!model)throw Error('Missing registered walking source');
 const r=structuredClone(leg.r);
 if(slack>.00001){
  r.timeFractions=r.timeFractions.map(x=>x*leg.duration/available);r.timeFractions.push(1);r.distanceFractions.push(1);
  r.phases.push({kind:'settle',t0:leg.duration,t1:available,duration:slack,d0:r.distance_m,d1:r.distance_m,yaw0:r.yaw1,yaw1:r.yaw1});
 }
 r.start=a.start;r.end=b.end;
 const row={...a,id:op.walk,start:a.start,end:b.end,siteAfter:b.siteAfter,state_after:b.state_after,handsAfter:b.handsAfter,routePlan:r,routeStartRoot:leg.fromRoot,routeEndRoot:leg.toRoot,previousStepId:prev.id,_overrides:{},_seat:null};
 for(const k of ['sourceWalkFile','routeSourceYaw','routeSourceHipY','anchor','_rotation','_matrix','pose','file','frames','fps','walkFrames','strideMeters','windows','branch_id','motion_id'])row[k]=model[k];
 delete row.transferStance;delete row.carryFromStep;
 if(op.join.clean){
  delete row.transferApproachStart;delete row.transferDepartureEnd;delete row.routeSettleTarget;
  delete row.transitionFromStepId;delete row.transitionToStepId;
 }
 row._route=r.waypoints.map(([x,y])=>model._route[0].clone().set(x,y));row._distance=[0];
 for(let j=1;j<row._route.length;j++)row._distance[j]=row._distance[j-1]+row._route[j].distanceTo(row._route[j-1]);
 rt.copyCarriedArms(row,prev);
 const following={...after,previousStepId:row.id};if(following.carryFromStep===b.id)following.carryFromStep=row.id;
 l.splice(i,3,row,following);const unbind=rt.bindReachRows([row,following]);
 return ()=>{unbind();l.splice(i,2,a,b,after);};
}
export function applyHandoffChange(m,props,rt,op){
 if(op.kind==='interaction-block')return interactionBlock(m,props,rt,op);
 if(op.kind==='reserved-stock')return reservedStock(props,op);
 if(op.kind==='shift-stroke')return rescheduleStroke(m,props,rt,op);
 if(op.kind==='stage-object')return stageObject(m,props,rt,op);
 if(op.kind==='cross-walk'&&op.join){
  const undo=crossWalk(m,props,rt,op);try{const undoJoin=joinApproach(m,rt,op);return ()=>{undoJoin();undo();};}catch(e){undo();throw e;}
 }
 if(op.kind==='tool-first')return releaseToolFirst(m,props,rt,op);
 if(op.kind==='cross-walk')return crossWalk(m,props,rt,op);
 if(op.kind!=='paired-slot')return applyReachChange(m,props,rt,op);
 const n=props[op.key],events=n.spec.events,j=events.findIndex(e=>e.step===op.step&&e.kind==='release');
 const drop=events[j],take=events[j+1];
 if(j<0||drop.support!==op.support||Math.abs((drop.contact?.at??drop.start)-op.was)>.00002||
    (take?.step??null)!==op.next||take&&take.kind!=='acquire')throw Error('Stale paired landing '+op.step);
 const source=Object.values(props).flatMap(v=>v.spec.events).find(e=>e.step===op.surface&&e.support===op.support&&e.supportSurface);
 if(!source)throw Error('Missing physical support '+op.surface);
 events[j]={...drop,target:op.target,supportSurface:source.supportSurface,contact:op.contact,start:op.contact.at,end:op.contact.settled};
 if(take)events[j+1]={...take,from:op.target};
 return ()=>{events[j]=drop;if(take)events[j+1]=take;};
}
export function applyPairedHandoffs(m,props,rt,patch,day){
 if(patch.day!==day||patch.plan!==m.sourcePlanSha256)throw Error('Paired handoffs belong to another day');
 for(const op of patch.changes)applyHandoffChange(m,props,rt,op);
 return patch.changes.length;
}

export async function loadPairedHandoffs(day,selection){
 const directory=new URL('./handoffs/',import.meta.url);
 const index=await fetch(new URL('index-v4.json',directory),{cache:'no-cache'});
 if(!index.ok)throw Error('The handoff schedule index could not be loaded.');
 const entry=(await index.json()).days[day];
 if(!entry)return null;
 if(entry.transfer!==selection.transferFitDigest||entry.approach!==(selection.episodeReachDigest??null))throw Error('The handoff schedule and the selected day have different versions.');
 const response=await fetch(new URL(entry.file,directory));
 if(!response.ok)throw Error('The handoff schedule for '+day+' could not be loaded.');
 const bytes=await response.arrayBuffer();
 const sum=await crypto.subtle.digest('SHA-256',bytes);
 const hex=Array.from(new Uint8Array(sum),x=>x.toString(16).padStart(2,'0')).join('');
 if(hex!==entry.digest)throw Error('The downloaded handoff schedule is incomplete.');
 return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}
