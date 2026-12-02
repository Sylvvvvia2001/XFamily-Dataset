// A reviewed interval joins native clips by measured walks. Fixed cues keep their exact clocks.
import {walk,retime} from './episode-reach.js?v=stage1';
import {applyTransferDetour} from './transfer-fit.js';
const close=(a,b)=>Math.abs(a-b)<.0002;
export function interactionBlock(m,props,rt,op){
 const l=m.segments,by=new Map(l.map(s=>[s.id,s])),i=l.indexOf(by.get(op.range[0][0])),old=l.slice(i,i+op.range.length);
 if(i<1||old.some((s,k)=>s.id!==op.range[k][0]||!close(s.start,op.range[k][1])||!close(s.end,op.range[k][2])||s.privacy||!s.pose||s.activityId!==op.activity))throw Error('Changed interaction window '+op.step);
 const replaced=new Set(old.map(s=>s.id)),events=Object.entries(props).flatMap(([k,n])=>n.spec.events.filter(e=>replaced.has(e.step)).map(e=>[k,e]));
 const next=[],mapped=[],saved=[]; const template=by.get(op.walkTemplate);let previous=l[i-1],t=old[0].start,held={...old[0].handsBefore},state={...old[0].state_before},site=old[0].siteBefore;
 for(const a of op.actions){
  const h={...held},pre={...state},before=site;let s;
  if(a.leg){s=walk({...old[0],siteBefore:site,handsBefore:h,state_before:pre},template,a.leg,a.id,t,false,a.site||site,rt,previous);site=a.site||site;}
  else{
   const src=by.get(a.src);if(!src)throw Error('Missing registered clip '+a.src);
   const d=a.dur??src.end-src.start;
   if(a.hold){s={...src,start:t,end:t+d,windows:[{start:0,end:d,frame0:a.frame,frame1:a.frame,rate:1,hold:true}],id:a.id,phaseLabel:'core'};}
   else s=retime(src,t,t+d);
   if(a.trimIn){const off=a.trimIn;const frame=(w,u)=>w.hold?w.frame0:w.frame0+(w.frame1-w.frame0)*(u-w.start)/(w.end-w.start);
    s.windows=src.windows.filter(w=>w.end>off&&w.start<off+d).map(w=>{
     const lo=Math.max(off,w.start),hi=Math.min(off+d,w.end);return {...w,start:lo-off,end:hi-off,frame0:frame(w,lo),frame1:frame(w,hi)};
    });
   }
   s.id=a.id;if(s.graphNodeId?.startsWith("handwrite."))s.refitWriting=true;s._overrides={...src._overrides};
   if(a.reverseOf){const d=src.end-src.start;s.windows=src.windows.slice().reverse().map(w=>({...w,start:d-w.end,end:d-w.start,frame0:w.frame1,frame1:w.frame0,rate:-w.rate}));s.skill="pick_up";s.alias="pick_up";s.phaseLabel="one shot";s.graphNodeId=by.get(a.id).graphNodeId;delete s.contactTime;}
   if(a.geom){s._rotation=src._rotation.clone();s._matrix=src._matrix.clone();if(s.transferStance){s._matrix.elements[12]+=s.transferStance[0];s._matrix.elements[14]-=s.transferStance[1];delete s.transferStance;}
    applyTransferDetour(new Map([[s.id,s]]),{...a.geom,group:[s.id],routes:[]});}
   if(a.site)site=a.site;
   for(const side of ['left','right'])if((src.handsBefore[side]||null)!==(h[side]||null)||a.freshArms){
    for(const j of Object.keys(s._overrides))if(m.bone_names[j].split(':').at(-1).toLowerCase().startsWith(side))delete s._overrides[j];
    if(h[side]&&a.hand!==side)rt.copyCarriedArms({_overrides:s._overrides,handsBefore:{[side]:h[side]}},previous);
   }
   if(a.carryPose)for(const [side,id] of Object.entries(a.carryPose)){
    const ref=by.get(typeof id==='string'?id:id.step);
    if(!ref?.pose||!h[side]||ref.handsAfter[side]!==h[side]&&ref.handsBefore[side]!==h[side]||a.hand===side)throw Error('Invalid carried arm reference '+id);
    rt.copyCarriedArms({_overrides:s._overrides,handsBefore:{[side]:h[side]}},typeof id==='string'?ref:{...ref,end:ref.start+(ref.end-ref.start)*id.f});
   }
   if(src.id===a.id)for(const [key,value] of Object.entries(src.state_after||{})){
    if(!['left','right','site'].includes(key)&&src.state_before?.[key]!==value)state[key]=value;
   }
   if(a.hand){
    if(a.kind==='acquire'?h[a.hand]!=null:h[a.hand]!==a.key)throw Error('Wrong hand before '+s.id);
    held[a.hand]=a.kind==='acquire'?a.key:null;state[a.hand]=held[a.hand]||'empty';state[a.key]=held[a.hand]?a.hand:site;
   }
   if(a.events)for(const item of a.events){const src=events.find(([key,e])=>key===item.key&&e.step===item.old&&e.kind===item.originalKind)?.[1];if(!src)throw Error('Missing object transition '+item.old);
    const event={...src,...item.fields,step:a.id,start:t+item.at,end:t+item.end};
    if(item.contact)event.contact={...src.contact,...item.contact,at:event.start,settled:event.end};mapped.push([item.key,event]);
    if(event.kind==='release'&&event.support)state[item.key]=event.support;
    if(event.kind==='contained'&&event.parent)state[item.key]='inside:'+event.parent;}
   if(a.title)s.title=a.title;
   if(a.node)s.graphNodeId=a.node;
   if(a.key)s.objects=[a.key];
   if(a.hand)s.activeHand=a.hand;
   if(a.clearCue){s.logIds=[];s.plannedDeviceCueMs=null;}
   if(a.hold||a.geom||src.id!==a.id){for(const k of ['carryFromStep','transitionFromStepId','transitionToStepId','transitionPlan','routeSettleTarget'])delete s[k];}
   s.blend_seconds=a.blend??.28;
  }
  s.siteBefore=before;s.siteAfter=site;s.handsBefore=h;s.handsAfter={...held};s.state_before={...pre,site:before};s.state_after={...state,site};s.activityId=op.activity;s.previousStepId=previous.id;state=s.state_after;t=s.end;next.push(s);previous=s;
 }
 if(!close(t,old.at(-1).end)||['left','right'].some(k=>(held[k]||null)!==(old.at(-1).handsAfter[k]||null)))throw Error('Interval exit '+op.step+' '+[t,old.at(-1).end,JSON.stringify(held)]);
 for(const s of old.filter(z=>z.logIds?.length||z.plannedDeviceCueMs!=null||m.navigationDoorEvents?.some(e=>e.step===z.id))){const v=next.find(z=>z.id===s.id);if(!v||!close(v.start,s.start)||!close(v.end,s.end))throw Error('Moved device cue '+s.id);}
 for(const [k,n]of Object.entries(props)){if(!events.some(([key])=>key===k)&&!mapped.some(([key])=>key===k))continue;saved.push([n,n.spec.events]);n.spec.events=[...n.spec.events.filter(e=>!replaced.has(e.step)),...mapped.filter(([key])=>key===k).map(([,e])=>e)].sort((a,b)=>(a.contact?.at??a.start)-(b.contact?.at??b.start));}
 next.at(-1).end=old.at(-1).end;const following=l[i+old.length];if(following){const s={...following,previousStepId:previous.id};if(s.carryFromStep===following.previousStepId)s.carryFromStep=previous.id;old.push(following);next.push(s);}
 l.splice(i,old.length,...next);const undo=rt.bindReachRows(next);
 return ()=>{undo();l.splice(i,next.length,...old);for(const[n,events]of saved)n.spec.events=events;};
}
// The graph's next raw portion is a distinct item at the start of the day.
// Keep its mesh visible there until the eaten serving and the reserved item switch display tracks.
export function reservedStock(props,op){
 const n=props[op.key],old=n.spec.events,pick=old.find(e=>e.step===op.step&&e.kind==='acquire');if(!pick||!(op.switchAt<pick.start))throw Error('Reserved portion binding');
 const id=op.key+'_reserved_'+op.step,mesh=n.g.clone(true);if(props[id])throw Error('Duplicate reserved portion');n.g.parent?.add(mesh);
 props[id]={g:mesh,spec:{...n.spec,initial:op.target,initialVisible:true,events:[{kind:'hide',start:op.switchAt,end:op.switchAt,step:op.step+'.stock.used'}]},inverse:n.inverse};
 n.spec.events=[...old.map(e=>e===pick?{...e,from:op.target}:e),{kind:'place',step:op.step+'.stock.ready',reservedRaw:true,start:op.switchAt,end:op.switchAt,target:op.target}].sort((a,b)=>(a.contact?.at??a.start)-(b.contact?.at??b.start));
 return ()=>{n.spec.events=old;mesh.removeFromParent();delete props[id];};
}
