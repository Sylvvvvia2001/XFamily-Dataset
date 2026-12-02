// Apply a reversible, within-activity schedule edit to the already calibrated scene.
import {applyTransferDetour} from './transfer-fit.js';

const clock=t=>new Date(Math.round(t*1000)).toISOString().slice(11,23);
export function retime(s,start,end){
 const d=start-s.start,row={...s,start,end,clock_start:clock(start)};
 if(s.routePlan)row.routePlan={...s.routePlan,start,end};
 if(s.contactTime>=s.start&&s.contactTime<=s.end)row.contactTime+=d;
 if(s.toolHandoff)row.toolHandoff={...s.toolHandoff,start:s.toolHandoff.start+d};
 // Existing source windows run on the relative clip clock; trim just the tail of a donor.
 if(end-start<s.end-s.start-.0001){
  const dur=end-start;row.windows=s.windows.filter(w=>w.start<dur).map(w=>{
   if(w.end<=dur)return w;
   const frame1=w.hold?w.frame0:w.frame0+(dur-w.start)*s.fps*w.rate;
   return {...w,end:dur,frame1:Math.max(Math.min(w.frame0,w.frame1),Math.min(frame1,Math.max(w.frame0,w.frame1)))};
  });
 }
 return row;
}
export function walk(s,template,leg,id,start,after,roomSite,rt,previous){
 const state=after?s.state_after:s.state_before,hands=after?s.handsAfter:s.handsBefore;
 const end=start+leg.duration,r={...leg.r,start,end};
 const row={id,activityId:s.activityId,graphNodeId:'walk.measured_approach',title:(after?'Return from ':'Walk up to ')+roomSite.split('@').at(-1).replaceAll('_',' '),
  skill:'walk_to',alias:'walk_to',branch_id:template.branch_id,motion_id:template.motion_id,phaseLabel:'core',executionStatus:'played_source_candidate',room:s.room,
  handsBefore:hands,handsAfter:hands,state_before:{...state,site:after?roomSite:state.site},state_after:{...state,site:after?state.site:roomSite},
  siteBefore:after?roomSite:s.siteBefore,siteAfter:after?s.siteAfter:roomSite,objects:Object.values(hands).filter(Boolean),start,end,clock_start:clock(start),
  routePlan:r,routeStartRoot:leg.fromRoot,routeEndRoot:leg.toRoot,previousStepId:previous.id,episodeApproach:true,blend_seconds:.32,logIds:[],
  composition:{preserveArmFingerPose:true},_overrides:{},_seat:null};
 for(const k of ['sourceWalkFile','routeSourceYaw','routeSourceHipY','anchor','_rotation','_matrix','pose','file','frames','fps','walkFrames','strideMeters','windows'])row[k]=template[k];
 row._route=r.waypoints.map(([x,y])=>template._route[0].clone().set(x,y));row._distance=[0];
 for(let j=1;j<row._route.length;j++)row._distance[j]=row._distance[j-1]+row._route[j].distanceTo(row._route[j-1]);
 // Preserve the arm of each already occupied hand while the native lower body walks.
 rt.copyCarriedArms(row,previous);
 return row;
}
// Two adjacent, independent hand events may commute when they share a stance and support.
// The release keeps its original support matrix, hand, and clip. Ownership changes at its new contact.
function exchange(m,props,rt,op){
 const l=m.segments,i=l.findIndex(s=>s.id===op.pick),a=l[i],b=l[i+1];
 if(!a||!b||b.id!==op.put||a.activityId!==b.activityId||a.siteBefore!==b.siteBefore||
   Math.abs(a.start-op.start)>.00002||a.logIds?.length||b.logIds?.length||
   a.plannedDeviceCueMs!=null||b.plannedDeviceCueMs!=null||a.activeHand===b.activeHand||
   a.handsBefore[a.activeHand]||b.handsAfter[b.activeHand]||a.handsBefore[b.activeHand]!==op.tool||
   b.handsBefore[a.activeHand]!==op.food)throw Error('Exchange precondition failed '+op.pick);
 const put=retime(b,a.start,a.start+b.end-b.start),pick=retime(a,put.end,b.end);
 const empty={...a.handsBefore,[b.activeHand]:null};
 const mid={...a.state_before,[b.activeHand]:'empty',[op.tool]:b.siteAfter};delete mid[op.food];
 put.handsBefore=a.handsBefore;put.state_before=a.state_before;put.handsAfter=empty;put.state_after=mid;
 pick.handsBefore=empty;pick.state_before=mid;pick.handsAfter=b.handsAfter;pick.state_after=b.state_after;
 for(const s of [put,pick]){
  s._overrides={...s._overrides};
  const side=s.activeHand==='right'?'Left':'Right';
  for(const j of Object.keys(s._overrides))if(m.bone_names[j].split(':').at(-1).startsWith(side))delete s._overrides[j];
 }
 put.previousStepId=l[i-1]?.id;pick.previousStepId=put.id;
 const next=l[i+2],following=next?{...next,previousStepId:pick.id}:null;
 const saved=[];
 for(const n of Object.values(props))for(const [j,e]of n.spec.events.entries()){
  if(e.step!==a.id&&e.step!==b.id)continue;
  const dt=e.step===a.id?pick.start-a.start:put.start-b.start,ne={...e,start:e.start+dt,end:e.end+dt};
  if(e.contact)ne.contact={...e.contact,at:e.contact.at+dt,settled:e.contact.settled+dt};
  saved.push([n.spec.events,j,e]);n.spec.events[j]=ne;
 }
 const old=following?[a,b,next]:[a,b],rows=following?[put,pick,following]:[put,pick];
 l.splice(i,old.length,...rows);const unbind=rt.bindReachRows(rows);
 return ()=>{for(const [v,j,e]of saved)v[j]=e;unbind();l.splice(i,rows.length,...old);};
}
export function applyReachChange(m,props,rt,op){
 if(op.kind==='resting-slot'){
  const events=props[op.key].spec.events,j=events.findIndex(e=>e.step===op.put&&e.kind==='release'),a=events[j],b=events[j+1];
  if(!a?.contact||b?.step!==op.step||b.kind!=='acquire'||a.support!=='kitchen:prep'||!a.placementPreference)throw Error('Stale resting slot '+op.step);
  const ref=Object.values(props).flatMap(n=>n.spec.events).find(e=>e.step===op.surfaceFrom&&e.supportSurface?.triangles?.length);
  if(!ref)throw Error('Missing measured kitchen surface');
  events[j]={...a,target:op.target,supportSurface:ref.supportSurface,start:op.contact.at,end:op.contact.settled,contact:op.contact};
  events[j+1]={...b,from:op.target};
  return ()=>{events[j]=a;events[j+1]=b;};
 }
 if(op.kind==='release-first')return exchange(m,props,rt,op);
 const list=m.segments,at=list.findIndex(z=>z.id===op.range[0][0]);
 if(at<1)throw Error('Missing approach range');
 const original=list.slice(at,at+op.range.length),target=original.find(z=>z.id===op.step);
 if(!target||original.some((s,i)=>s.id!==op.range[i][0]||Math.abs(s.start-op.range[i][1])>.00001||Math.abs(s.end-op.range[i][2])>.00001||s.activityId!==target.activityId||s.logIds?.length||s.plannedDeviceCueMs!=null||s.privacy||s.outside||s.textOnly))throw Error('Conflicting reach schedule '+op.step);
 const delta=new Map(),replacement=[],template=list.find(z=>z.id===op.template),donor=original.find(z=>z.id===op.donor);
 if(!template||(op.donor&&(!donor||!['standing','seated'].includes(donor.state_before?.posture))))throw Error('Missing native walk or time donor');
 const reused=(op.reuse||[null,null]).map(id=>id?original.find(s=>s.id===id):null);
 const spent=op.legs[0].duration+op.legs[1].duration-reused.reduce((n,s)=>n+(s?s.end-s.start:0),0);
 const cuts=new Map((op.donations||[]).map(part=>[part.id,part.seconds]));
 let t=original[0].start;const site=target.siteBefore+'@'+op.key;
 for(const s of original){
  if(reused.includes(s))continue;
  if(s===target){
   const previous=replacement.at(-1)||list[at-1];
   const go=walk(s,template,op.legs[0],(reused[0]?.id||s.id+'.reach.in'),t,false,site,rt,previous);
   if(reused[0]){go.siteBefore=reused[0].siteBefore;go.state_before=reused[0].state_before;}
   replacement.push(go);t=go.end;
  }
  const row=retime(s,t,t+(s.end-s.start)-(cuts.size?(cuts.get(s.id)||0):s===donor?spent:0));delta.set(s.id,t-s.start);
  if(s===target){
   row._rotation=s._rotation.clone();row._matrix=s._matrix.clone();
   if(s.transferStance){
    row._matrix.elements[12]+=s.transferStance[0];row._matrix.elements[14]-=s.transferStance[1];delete row.transferStance;
   }
   applyTransferDetour(new Map([[row.id,row]]),{...op,group:[row.id],routes:[]});row.siteBefore=site;row.siteAfter=site;row.plannedEpisodeReach=true;
   row.state_before={...row.state_before,site};row.state_after={...row.state_after,site};row.blend_seconds=.32;
  }
  replacement.push(row);t=row.end;
  if(s===target){const back=walk(s,template,op.legs[1],(reused[1]?.id||s.id+'.reach.out'),t,true,site,rt,row);
   if(reused[1]){back.siteAfter=reused[1].siteAfter;back.state_after=reused[1].state_after;}
   replacement.push(back);t=back.end;}
 }
 if(Math.abs(t-original.at(-1).end)>.00002||replacement.some(z=>z.end<=z.start))throw Error('Activity budget mismatch');
 replacement.at(-1).end=original.at(-1).end;
 const saved=[];
 for(const [k,n] of Object.entries(props))for(const [i,e] of n.spec.events.entries()){
  if(!delta.has(e.step))continue;
  const d=delta.get(e.step);
  saved.push([n.spec.events,i,e]);
  const z={...e,start:e.start+d,end:e.end+d};
  if(e.contact)z.contact={...e.contact,at:e.contact.at+d,settled:e.contact.settled+d};
  if(k===op.key&&e.step===op.step&&e.kind===op.kind){
   z.start=target.start+d+op.onset;z.end=target.start+d+op.full;
   if(op.releaseContact)z.contact={...op.releaseContact,at:z.start,settled:z.end};
  }
  n.spec.events[i]=z;
 }
 list.splice(at,original.length,...replacement);
 const unbind=rt.bindReachRows(replacement);
 return ()=>{for(const [a,i,e] of saved)a[i]=e;unbind();list.splice(at,replacement.length,...original);};
}
export function applyEpisodeReaches(m,props,rt,patch,day){
 if(patch.day!==day||patch.plan!==m.sourcePlanSha256)throw Error('Dated approach mismatch');
 for(const op of patch.changes)applyReachChange(m,props,rt,op);
 return patch.changes.length;
}

export function doorPassageClear(m,row){
 const r=row.routePlan;
 for(const c of r?.screen?.crossings||[]){
  const times=[-.33,0,.33].map(offset=>{
   const d=Math.max(0,Math.min(r.distance_m,c.distance+offset));
   const p=r.phases.find(z=>z.kind==='walk'&&z.d0-.000001<=d&&z.d1+.000001>=d);
   return p?row.start+p.t0+(d-p.d0)/Math.max(.000001,p.d1-p.d0)*p.duration:NaN;
  });
  if(times.some(t=>!Number.isFinite(t)))return false;
  const evs=m.navigationDoorEvents.filter(e=>e.door===c.door).sort((a,b)=>a.start-b.start);
  const prior=evs.filter(e=>e.start<=times[0]).at(-1);
  if(!prior?.open||prior.end>times[0]||evs.some(e=>e.start>times[0]&&e.start<=times[2]))return false;
 }
 return true;
}
