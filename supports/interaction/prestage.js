// Carry an ingredient between two verified work surfaces during flexible work in the same activity.
import {retime,walk} from './episode-reach.js?v=stage1';
import {applyTransferDetour} from './transfer-fit.js';
const clock=t=>new Date(Math.round(t*1000)).toISOString().slice(11,23);
export function stageObject(m,props,rt,op){
 const list=m.segments,lookup=new Map(list.map(s=>[s.id,s])),i=list.indexOf(lookup.get(op.range[0][0]));
 const orig=list.slice(i,i+op.range.length),seam=lookup.get(op.before),model=lookup.get(op.walkTemplate),side=op.hand.toLowerCase(),other=side==='left'?'right':'left';
 if(i<1||!seam||seam.handsBefore[side]||!model||orig.some((s,j)=>s.id!==op.range[j][0]||Math.abs(s.start-op.range[j][1])>.00003||Math.abs(s.end-op.range[j][2])>.00003||s.activityId!==op.activity||s.privacy||s.logIds?.length||s.plannedDeviceCueMs!=null))throw Error('Changed preparation schedule '+op.step);
 const newRows=[],delta=new Map(),changed=[],events=props[op.key].spec.events;
 const all=Object.values(props).flatMap(n=>n.spec.events),support=id=>all.find(e=>e.step===id&&e.support===op.slot.support&&e.supportSurface)?.supportSurface;
 const srcSurface=support(op.source),dstSurface=support(op.dest),temporarySurface=support(op.slot.surface);
 if(!srcSurface||!dstSurface||!temporarySurface||!events.some(e=>e.step===op.put&&e.kind==='release'))throw Error('Missing supporting geometry');
 const site=seam.siteBefore,states=seam.state_before,hands=seam.handsBefore;
 const position=which=>op.slot.support+'@'+(which==='A'?'preparation_source':'preparation_destination');
 const state=(held,at)=>({...states,site:at,[side]:held?op.key:'empty',[op.key]:held?side:op.slot.support});
 let t=orig[0].start,prev=list[i-1];
 const add=r=>{r.previousStepId=prev.id;newRows.push(r);t=r.end;prev=r;};
 const heldHands=held=>({...hands,[side]:held?op.key:null});
 function walking(idx,held,from,to){
  const st=state(held,from),h=heldHands(held);
  add(walk({...seam,activityId:op.activity,handsBefore:h,state_before:st,siteBefore:from},model,op.legs[idx],op.step+'.stage.'+['approach','carry','return'][idx],t,false,to,rt,prev));
 }
 function stroke(which,st){
  const pick=which==='take',old=lookup.get(st.template),place=position(pick?'A':'B'),r=retime(old,t,t+st.duration);
  r.id=op.step+'.stage.'+which;r.title=(pick?'Pick up ':'Put down ')+op.key+' for the next preparation step';r.activityId=op.activity;r.room=seam.room;r.objects=[op.key];r.handsBefore=heldHands(!pick);r.handsAfter=heldHands(pick);
  r.state_before=state(!pick,place);r.state_after=state(pick,place);r.siteBefore=r.siteAfter=place;r.activeHand=side;r._seat=null;r._overrides={};
  r.plannedDeviceCueMs=null;r.logIds=[];r.blend_seconds=.32;r._matrix=old._matrix.clone();r._rotation=old._rotation.clone();
  for(const k of ['carryFromStep','transitionFromStepId','transitionToStepId','transitionPlan','interactionEffects','taskPlan','physicalPlacement','routeSettleTarget'])delete r[k];
  if(r.transferStance){r._matrix.elements[12]+=r.transferStance[0];r._matrix.elements[14]-=r.transferStance[1];delete r.transferStance;}
  applyTransferDetour(new Map([[r.id,r]]),{...st,group:[r.id],routes:[]});
  rt.copyCarriedArms({_overrides:r._overrides,handsBefore:{[other]:hands[other]}},prev);
  r.contactTime=t+(pick?st.offset:op.drop.offset);add(r);return r;
 }
 let a,b;
 function insert(){walking(0,false,site,position('A'));a=stroke('take',op.pickStation);walking(1,true,position('A'),position('B'));b=stroke('set',op.setStation);walking(2,false,position('B'),site);}
 for(const s of orig){
  if(s.id===seam.id)insert();
  const dt=t-s.start,r=retime(s,t,t+(s.end-s.start)-(s.id===op.donor?op.seconds:0));delta.set(s.id,dt);
  if(r.carryFromStep===r.previousStepId)r.carryFromStep=prev.id;add(r);
 }
 if(!a)insert();
 if(Math.abs(t-orig.at(-1).end)>.00005||newRows.some(s=>s.end<=s.start))throw Error('Preparation budget mismatch');
 newRows.at(-1).end=orig.at(-1).end;
 const following=list[i+orig.length];
 if(following){const row={...following,previousStepId:prev.id};if(row.carryFromStep===following.previousStepId)row.carryFromStep=prev.id;orig.push(following);newRows.push(row);}
 const pickTime=a.start+op.pickStation.offset,putTime=b.start+op.drop.offset;
 for(const [key,n] of Object.entries(props)){
  if(key!==op.key&&!n.spec.events.some(e=>delta.has(e.step)))continue;
  const next=n.spec.events.map(e=>{
   const dt=delta.get(e.step)||0;let v=dt?{...e,start:e.start+dt,end:e.end+dt,...(e.contact?{contact:{...e.contact,at:e.contact.at+dt,settled:e.contact.settled+dt}}:{})}:e;
   if(key===op.key&&op.originalKind==='acquire'&&v.step===op.take&&v.kind==='acquire')v={...v,from:op.slot.target};
   if(key===op.key&&op.originalKind==='release'&&v.step===op.put&&v.kind==='release'){
    const at=op.slot.t+dt,settled=at+.24;
    v={...v,target:op.slot.target,start:at,end:settled,supportSurface:temporarySurface,contact:{pose:op.slot.hand,at,settled,height:temporarySurface.height,restGap:.0007,method:'detach_on_worktop'}};
   }
   return v;
  });
  if(key===op.key)next.push({kind:'acquire',hand:op.hand,step:a.id,start:pickTime,end:Math.min(a.end-.001,pickTime+.18),from:op.targetA},
  {kind:'release',hand:op.hand,step:b.id,start:putTime,end:putTime+.24,target:op.targetB,support:op.slot.support,supportSurface:dstSurface,placementPreference:op.targetB,contact:{at:putTime,settled:putTime+.24,height:dstSurface.height,pose:op.drop.pose,restGap:.0007,method:'detach_on_worktop'}});
  changed.push([n,n.spec.events]);n.spec.events=next.sort((a,b)=>(a.contact?.at??a.start)-(b.contact?.at??b.start));
 }
 list.splice(i,orig.length,...newRows);const undo=rt.bindReachRows(newRows);
 return ()=>{undo();list.splice(i,newRows.length,...orig);for(const [n,old]of changed)n.spec.events=old;};
}

// Move one original transfer across independent actions in a single unlogged activity window.
export function rescheduleStroke(m,props,rt,op){
 const l=m.segments,start=l.findIndex(r=>r.id===op.window[0][0]),orig=l.slice(start,start+op.window.length),src=orig.find(s=>s.id===op.step),side=src?.activeHand;
 if(start<1||!['left','right'].includes(side)||orig.some((r,j)=>r.id!==op.window[j][0]||Math.abs(r.start-op.window[j][1])>.00005||Math.abs(r.end-op.window[j][2])>.00005||r.activityId!==src.activityId||r.logIds?.length||r.plannedDeviceCueMs!=null||r.privacy))throw Error('Changed action order '+op.step);
 const before=op.earlier,middle=orig.filter(r=>r!==src),order=before?[src,...middle]:[...middle,src];
 const movedState=before?src.handsAfter:src.handsBefore,pre=before?middle[0].state_before:middle.at(-1).state_after;
 const loc=before?middle[0].siteBefore:middle.at(-1).siteAfter,keep=(before?src.state_after:src.state_before)[op.key],touch=new Map(),saved=[];
 let t=orig[0].start,prev=l[start-1];const result=[];
 for(const old of order){
  const s=retime(old,t,t+old.end-old.start);s.previousStepId=prev.id;s.blend_seconds=.32;s._overrides={...old._overrides};delete s.carryFromStep;
  if(s===src)throw Error('Uncloned transfer');
  if(old===src){
   s.siteBefore=s.siteAfter=loc;s.state_before={...pre,site:loc,[side]:src.state_before[side],[op.key]:src.state_before[op.key]};s.state_after={...pre,site:loc,[side]:src.state_after[side],[op.key]:src.state_after[op.key]};
   const h=before?middle[0].handsBefore:middle.at(-1).handsAfter;s.handsBefore={...h,[side]:src.handsBefore[side]};s.handsAfter={...h,[side]:src.handsAfter[side]};
   s._matrix=old._matrix.clone();s._rotation=old._rotation.clone();if(s.transferStance){s._matrix.elements[12]+=s.transferStance[0];s._matrix.elements[14]-=s.transferStance[1];delete s.transferStance;}
   s._overrides={};rt.copyCarriedArms({_overrides:s._overrides,handsBefore:{...s.handsBefore,[side]:null}},prev);
   applyTransferDetour(new Map([[s.id,s]]),{...op,group:[s.id],routes:[]});
  }else{
   s.handsBefore={...s.handsBefore,[side]:movedState[side]};s.handsAfter={...s.handsAfter,[side]:movedState[side]};
   for(const key of ['state_before','state_after'])s[key]={...s[key],[side]:movedState[side]||'empty',[op.key]:keep};
   for(const ix of Object.keys(s._overrides))if(m.bone_names[ix].split(':').at(-1).toLowerCase().startsWith(side))delete s._overrides[ix];
   rt.copyCarriedArms({_overrides:s._overrides,handsBefore:{[side]:movedState[side]}},prev);
  }
  touch.set(s.id,t-old.start);t=s.end;prev=s;result.push(s);
 }
 result.at(-1).end=orig.at(-1).end;
 const next=l[start+orig.length];if(next){const s={...next,previousStepId:prev.id};if(s.carryFromStep===next.previousStepId)s.carryFromStep=prev.id;result.push(s);orig.push(next);}
 for(const n of Object.values(props)){
  if(!n.spec.events.some(e=>touch.has(e.step)))continue;
  const list=n.spec.events.map(e=>{
   if(!touch.has(e.step))return e;
   const dt=touch.get(e.step),v={...e,start:e.start+dt,end:e.end+dt};if(e.contact)v.contact={...e.contact,at:e.contact.at+dt,settled:e.contact.settled+dt};
   if(e.step===op.step&&op.contact&&e.kind==='release'){v.contact={...op.contact};v.start=v.contact.at;v.end=v.contact.settled;}
   if(e.step===op.step&&op.from&&e.kind==='acquire')v.from=op.from;
   return v;
  }).sort((a,b)=>(a.contact?.at??a.start)-(b.contact?.at??b.start));
  saved.push([n,n.spec.events]);n.spec.events=list;
 }
 l.splice(start,orig.length,...result);const unbind=rt.bindReachRows(result);
 return ()=>{unbind();l.splice(start,result.length,...orig);for(const [n,x]of saved)n.spec.events=x;};
}
