import {translateTransferRoot} from '../../supports/interaction/transfer-fit.js';
import {offsetAt} from '../../supports/interaction/cleaner-routes.js';
import {metalPenNib,paperStrokeTarget} from '../../supports/interaction/writing-contact.js';
import {holdConstraint} from '../../supports/interaction/held-orientation.js';
import {detachedMatrix} from '../../supports/interaction/support-contact.js';
// Deterministic, seekable playback of the current graph-selected source intervals.
// No scheduler, fallback animation selection, or source event time modification.
export function createSequenceRuntime(THREE,{segments,bones,actor,props,motion}){
 const conv=new THREE.Matrix4().set(1,0,0,0,0,0,1,0,0,-1,0,0,0,0,0,1),inv=conv.clone().invert();
 const mat=a=>new THREE.Matrix4().set(...a.flat()),vec=a=>new THREE.Vector3(a[0],a[2],-a[1]);
 const root=motion.parents.indexOf(-1),names=motion.bone_names.map(x=>x.split(':').at(-1)),byId=new Map(segments.map(s=>[s.id,s]));
 const ease=x=>{x=THREE.MathUtils.clamp(x,0,1);return x*x*(3-2*x)};
 const quat=new THREE.Quaternion(),temp=new THREE.Vector3(),tempQ=new THREE.Quaternion();
 let active=segments[0],time=0;
 const diagnostic={schema:'graph-runtime.1',samples:0,missingMeshes:[],privacyActorHidden:true};
 function at(items,t,field='start'){let lo=0,hi=items.length;while(lo<hi){const m=(lo+hi)>>1;if(items[m][field]<=t)lo=m+1;else hi=m;}return items[Math.max(0,lo-1)];}
 function profileAt(xs,ys,x){let k=1;while(k<xs.length-1&&xs[k]<x)k++;return THREE.MathUtils.lerp(ys[k-1],ys[k],THREE.MathUtils.clamp((x-xs[k-1])/Math.max(1e-9,xs[k]-xs[k-1]),0,1));}
 function routeProgress(s,t){const r=s.routePlan,u=THREE.MathUtils.clamp((t-r.start)/(r.end-r.start),0,1);return r.timeFractions?profileAt(r.timeFractions,r.distanceFractions,u):u;}
 function routePhase(s,t){
  const r=s.routePlan,dt=THREE.MathUtils.clamp(t-r.start,0,r.end-r.start),phase=at(r.phases,dt,'t0');
  return {phase,dt,elapsed:THREE.MathUtils.clamp(dt-phase.t0,0,phase.duration)};
 }
 function gaitFrame(s,p,elapsed){
  if(p.kind==='turn')return Math.min(p.frame1,p.frame0+elapsed*s.fps*p.rate);
  if(p.kind==='walk')return (elapsed*s.fps*p.rate)%(s.walkFrames-1);
  const phases=s.routePlan.phases,prior=phases[phases.indexOf(p)-1];
  return prior?gaitFrame(s,prior,prior.duration):0;
 }
 function guitarFrame(s,t){
  const {lo,hi,epoch,fps,repeat}=s.pairedGuitar;
  const elapsed=Math.max(0,(t-epoch)*fps);
  return lo+Math.min(hi-lo-1,repeat?elapsed%(hi-lo):elapsed);
 }
 function guitarCycleBlend(s,t){
  const g=s.pairedGuitar, period=g.hi-g.lo,elapsed=(t-g.epoch)*g.fps;
  if(!g.repeat || elapsed<period)return 1;
  const u=Math.min(1,Math.max(0,(elapsed%period)/(g.fps*.24)));
  return u*u*(3-2*u);
 }
 function frame(s,t){
  if(s.pairedGuitar)return guitarFrame(s,t);
  if(s._floorSource){
   const c=s._floorSource,cycle=c.frames-1-4;
   const clock=Math.max(0,t-s._floorEpoch)*c.fps;
   return clock<c.frames-1?clock:4+(clock-(c.frames-1))%cycle;
  }
  if(!s.windows)return 0;
  if(s.routePlan?.phases){const {phase,elapsed}=routePhase(s,t);return gaitFrame(s,phase,elapsed);}
  const dt=Math.max(0,t-s.start),w=at(s.windows,dt),f=w.hold?w.frame0:w.frame0+(dt-w.start)*s.fps*w.rate;
  return THREE.MathUtils.clamp(f,Math.min(w.frame0,w.frame1),Math.max(w.frame0,w.frame1));
 }
 function raw(s,f,i,p,q){s=s._floorSource||s;const a=Math.min(s.frames-1,Math.max(0,f)),j=Math.floor(a),k=Math.min(j+1,s.frames-1),u=a-j,off=(j*bones.length+i)*10,off2=(k*bones.length+i)*10;p.fromArray(s.pose,off);temp.fromArray(s.pose,off2);p.lerp(temp,u);q.fromArray(s.pose,off+3);tempQ.fromArray(s.pose,off2+3);q.slerp(tempQ,u);}
 const floorStep=s=>Boolean(s.cleaningSource||/^(pick|put)\.(vacuum|floor_washer)\./.test(s.graphNodeId||''));
 function captureHeading(source){
  function firstPosition(i){
   const chain=[];for(;i>=0;i=motion.parents[i])chain.unshift(i);
   const m=new THREE.Matrix4(),p=new THREE.Vector3(),q=new THREE.Quaternion(),unit=new THREE.Vector3(1,1,1);
   for(const j of chain){raw(source,0,j,p,q);m.multiply(new THREE.Matrix4().compose(p,q,unit));}
   return new THREE.Vector3().setFromMatrixPosition(m);
  }
  const width=firstPosition(names.indexOf('LeftShoulder')).sub(firstPosition(names.indexOf('RightShoulder')));
  return Math.atan2(-width.x,-width.z);
 }
 let previousCleaner=null;
 for(const s of segments){
  if(s.cleaningSource && s.routePlan){
   const c=s.cleaningSource;
   if(c.pose?.length!==c.frames*bones.length*10)throw Error('Missing registered floor-care motion: '+c.file);
   s._floorSource=c;
   s._cleanerOffsets=motion.inspectUnadjustedCleanerRoute?null:(s.cleanerOffsets||null);
   s._floorYaw=captureHeading(c);
   s._floorEpoch=previousCleaner?.cleaningSource?.file===c.file && Math.abs(previousCleaner.end-s.start)<.002?previousCleaner._floorEpoch:s.start;
  }
  previousCleaner=s;
  const ws=s.windows,tail=ws?.at(-1),prev=ws?.at(-2);
  if(s.phaseLabel==='core'&&prev&&tail&&!prev.hold&&!tail.hold&&prev.rate===tail.rate&&tail.end-tail.start<1/s.fps&&Math.abs(tail.frame0-prev.frame1)>1){
   // A fraction of a frame at the end of a loop belongs to the last displayed pose.
   prev.end=tail.end;ws.pop();
  }
  if(!s.anchor)continue;
  s._matrix=conv.clone().multiply(mat(s.anchor)).multiply(inv);s._rotation=new THREE.Quaternion().setFromRotationMatrix(s._matrix);
  if(s.routePlan){
   let pts=s.routePlan.waypoints.map(p=>new THREE.Vector2(...p));
   // Corner cutting stays inside the small triangle around each route turn.
   for(let pass=0;pass<2&&pts.length>2&&!s.routePlan.curvePrechecked;pass++){const next=[pts[0]];for(let i=0;i<pts.length-1;i++){next.push(pts[i].clone().lerp(pts[i+1],.25),pts[i].clone().lerp(pts[i+1],.75));}next.push(pts.at(-1));pts=next;}
   s._route=pts;s._distance=[0];for(let i=1;i<pts.length;i++)s._distance.push(s._distance.at(-1)+pts[i].distanceTo(pts[i-1]));
  }
 }
 function route(s,t,p,q,courseOnly=false){
  const u=routeProgress(s,t),pts=s._route,l=s._distance.at(-1),d=u*l;
  let k=1;while(k<s._distance.length-1&&s._distance[k]<d)k++;
  const a=pts[k-1]||pts[0],b=pts[k]||a,v=b.clone().sub(a),f=(d-s._distance[k-1])/Math.max(1e-6,s._distance[k]-s._distance[k-1]);
  const x=a.x+v.x*f,y=a.y+v.y*f;
  let angle=Math.atan2(v.y,v.x),a0=s.routePlan.yaw0*Math.PI/180,a1=s.routePlan.yaw1*Math.PI/180;
  const shortest=(a,b)=>a+Math.atan2(Math.sin(b-a),Math.cos(b-a));
  if(s.routePlan.headings){const h=s.routePlan.headings;angle=THREE.MathUtils.lerp(h[k-1],h[k],f);}else{angle=a0+(shortest(a0,angle)-a0)*ease(u/.13);angle+=(shortest(angle,a1)-angle)*ease((u-.87)/.13);}
  // q already includes the source's anchor heading. Supply path heading only.
  let old=s.routeSourceYaw*Math.PI/180;
  if(s.routePlan.phases){
   const {phase,elapsed}=routePhase(s,t);
   if(phase.kind==='turn'){
    const src=motion.nativeTurns[phase.source],f=gaitFrame(s,phase,elapsed)-src.offset,j=Math.floor(f);
    const yaw=THREE.MathUtils.lerp(src.yaw[j],src.yaw[Math.min(j+1,src.count-1)],f-j);
    if(!phase.cleaningArc)angle=(phase.yaw0+yaw-src.yaw[0])*Math.PI/180;
    old=yaw*Math.PI/180+Math.atan2(s.anchor[1][0],s.anchor[0][0]);
   }else if(phase.kind==='walk'){
    // At a hard corner each travel leg uses its own forward tangent.
    const h=s.routePlan.headings,left=k-1===phase.firstVertex?phase.yaw0*Math.PI/180:h[k-1],right=k===phase.lastVertex?phase.yaw1*Math.PI/180:h[k];
    angle=left+Math.atan2(Math.sin(right-left),Math.cos(right-left))*f;
   }else if(phase.kind==='settle'){
    angle=phase.yaw1*Math.PI/180;
    const prior=s.routePlan.phases[s.routePlan.phases.indexOf(phase)-1];
    if(prior?.kind==='turn'){
     const src=motion.nativeTurns[prior.source];old=(src.yaw[0]+prior.yaw1-prior.yaw0)*Math.PI/180+Math.atan2(s.anchor[1][0],s.anchor[0][0]);
    }
   }
  }
  if(courseOnly)return {x,y,angle};
  if(s._floorSource){
   // The route supplies horizontal travel and heading. Local joints stay on the capture clock.
   const anchorYaw=Math.atan2(s.anchor[1][0],s.anchor[0][0]),align=angle-s._floorYaw;
   q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),align-anchorYaw));
   const rp=s.routePlan.waypoints,source=s._floorSource;
   const height=f=>{const j=Math.floor(f),k=Math.min(source.frames-1,j+1);
    return THREE.MathUtils.lerp(source.pose[(j*bones.length+root)*10+1],source.pose[(k*bones.length+root)*10+1],f-j);};
   let bob=0;
   for(const {f,w} of sourceSamples(s,t))bob+=w*(height(f)-THREE.MathUtils.lerp(height(0),height(source.frames-1),f/(source.frames-1)));
   p.set(x+THREE.MathUtils.lerp(s.routeStartRoot[0]-rp[0][0],s.routeEndRoot[0]-rp.at(-1)[0],u),
    THREE.MathUtils.lerp(s.routeStartRoot[2],s.routeEndRoot[2],u)+bob,
    -y-THREE.MathUtils.lerp(s.routeStartRoot[1]-rp[0][1],s.routeEndRoot[1]-rp.at(-1)[1],u));return;
  }
  const rot=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),angle-old);
  q.premultiply(rot);const rp=s.routePlan.waypoints;p.x=x+THREE.MathUtils.lerp(s.routeStartRoot[0]-rp[0][0],s.routeEndRoot[0]-rp.at(-1)[0],u);p.z=-y-THREE.MathUtils.lerp(s.routeStartRoot[1]-rp[0][1],s.routeEndRoot[1]-rp.at(-1)[1],u);
  // Preserve the source pelvis excursion around its forward stride or turning
  // support. Only remove net displacement already supplied by the routed root.
  if(s.routePlan.phases){
   const {phase,elapsed}=routePhase(s,t);
   if(phase.kind!=='settle'){
    const isTurn=phase.kind==='turn',first=isTurn?phase.frame0:0,last=isTurn?phase.frame1:s.walkFrames-1;
    const f=gaitFrame(s,phase,elapsed),fraction=(f-first)/Math.max(1e-8,last-first);
    const datum=(fi,k)=>{const j=Math.floor(fi),lo=(j*bones.length+root)*10+k,hi=(Math.min(j+1,s.frames-1)*bones.length+root)*10+k;return THREE.MathUtils.lerp(s.pose[lo],s.pose[hi],fi-j);};
    const residual=[0,1,2].map(k=>datum(f,k)-THREE.MathUtils.lerp(datum(first,k),datum(last,k),fraction));
    const anchorYaw=Math.atan2(s.anchor[1][0],s.anchor[0][0]),align=isTurn?phase.yaw0*Math.PI/180-motion.nativeTurns[phase.source].yaw[0]*Math.PI/180:angle-old+anchorYaw;
    p.x+=Math.cos(align)*residual[0]+Math.sin(align)*residual[2];
    p.z+=-Math.sin(align)*residual[0]+Math.cos(align)*residual[2];
    p.y=THREE.MathUtils.lerp(s.routeStartRoot[2],s.routeEndRoot[2],u)+residual[1];
   }else p.y=s.routeEndRoot[2];
  }else p.y=THREE.MathUtils.lerp(s.routeStartRoot[2],s.routeEndRoot[2],u)+(p.y-(s.routeSourceHipY??p.y));

 }

 // One clock owns pose, support correction and source-root compensation.
 // A loop overlap must never blend the skeleton while jumping its support datum.
 function sourceSamples(s,t){
  if(s._floorSource){
   const f=frame(s,t),wrap=s._floorSource.frames-1-4;
   if(f>wrap){const w=ease((f-wrap)/4);return [{f,w:1-w},{f:f-wrap,w}];}
   return [{f,w:1}];
  }
  if(s.routePlan)return [{f:frame(s,t),w:1}];
  const dt=Math.max(0,t-s.start),w=at(s.windows,dt),i=s.windows.indexOf(w),next=s.windows[i+1],f=frame(s,t);
  const overlap=next?Math.min(.22,(w.end-w.start)*.18,(next.end-next.start)*.18):0;
  if(overlap&&dt>w.end-overlap){
   const before=dt-w.end,u=ease(1+before/overlap);
   // Sample real source pre-roll where available; never warp either clock.
   const incoming=THREE.MathUtils.clamp(next.frame0+before*s.fps*next.rate,0,s.frames-1);
   return [{f,w:1-u},{f:incoming,w:u}];
  }
  return [{f,w:1}];
 }
 function stabilize(s,t,p){
  if(!s.rootLock)return;const track=motion.stabilizers?.[s.branch_id]?.[s.rootLock];if(!track)return;
  const point=f=>{f=Math.max(0,Math.min(track.length-1,f||0));const a=Math.floor(f),b=Math.min(track.length-1,a+1);return new THREE.Vector3(...track[a]).lerp(new THREE.Vector3(...track[b]),f-a)};
  const now=new THREE.Vector3();for(const v of sourceSamples(s,t))now.addScaledVector(point(v.f),v.w);
  const delta=point(frame(s,s.start)).sub(now);if(s.rootLock==='feet')delta.z=0;
  p.add(vec(delta.toArray()).applyQuaternion(s._rotation));
 }
 // Cache each declared endpoint. Arm masks are carried through chains without
 // recursive evaluation or accumulating pose drift while scrubbing backwards.
 const terminal=new Map(),seatSupports=new Map();
 for(const s of segments){
  if(!s.pose)continue;
  const end=frame(s,s.end),qs=[],ps=[];s._overrides={};
  if(s.pairedGuitar||s.nativePortable){
   for(let i=0;i<bones.length;i++){const p=new THREE.Vector3(),q=new THREE.Quaternion();raw(s,end,i,p,q);ps.push(p.toArray());qs.push(q.toArray());}
   terminal.set(s.id,{p:ps,q:qs});continue;
  }
  const seated=s.state_before?.posture==='seated'&&!['stand_up','get_up','lie_down'].includes(s.skill);s._seat=seated?seatSupports.get(s.siteBefore):null;
  const prev=terminal.get(s.previousStepId),carry=terminal.get(s.carryFromStep||s.previousStepId),hands=s.handsBefore||{};
  for(let i=0;i<bones.length;i++){
   const p=new THREE.Vector3(),q=new THREE.Quaternion();if(s._floorSource)loopPose(s,s.end,i,p,q);else raw(s,end,i,p,q);
   if(i===root){p.applyMatrix4(s._matrix);q.premultiply(s._rotation);if(s._route)route(s,s.end,p,q);else stabilize(s,s.end,p);if(s.postureVerticalCorrection)p.y+=s.postureVerticalCorrection;if(s.postureApproachDelta&&s.skill==='stand_up'){p.x+=s.postureApproachDelta[0];p.z-=s.postureApproachDelta[1];}}
   const name=names[i],side=name.startsWith('Left')?'left':name.startsWith('Right')?'right':null;
   const isArm=/Shoulder|Arm|Hand/.test(name),mask=s.bodyMask;
   if(mask&&prev&&i!==root&&!name.startsWith('Left'))s._overrides[i]=prev.q[i];
   if(side&&isArm&&hands[side]&&carry&&(s.carryFromStep||s.composition?.preserveArmFingerPose||(['left','right'].includes(s.activeHand)&&s.activeHand!==side)))s._overrides[i]=carry.q[i];
   if(floorStep(s)||((s.preserveSourceUpper||s.preserveCoffeeSource)&&isArm))delete s._overrides[i];seatedUpper(s,s.end,i,q);if(s._overrides[i])q.fromArray(s._overrides[i]);if(s.naturalPause&&prev){p.fromArray(prev.p[i]);q.fromArray(prev.q[i]);}
   if(s._seat&&(i===root||/UpLeg|Leg|Foot|Toe/.test(name))){q.fromArray(s._seat.q[i]);if(i===root)p.fromArray(s._seat.p[i]);}ps.push(p.toArray());qs.push(q.toArray());
  }
  terminal.set(s.id,{p:ps,q:qs});if(s.skill==='sit_down')seatSupports.set(s.siteAfter,{p:ps,q:qs});
 }
 function sourceRootRotation(s,t){const p=new THREE.Vector3(),q=new THREE.Quaternion();loopPose(s,t,root,p,q);return q.premultiply(s._rotation);}
 function seatedUpper(s,t,i,q){if(s._seat&&names[i]==='Spine' && !(s.siteBefore==='entry:bench' && /(?:browse_phone_seated|seated_phone|play_phone|use_phone)/.test((s.branch_id||'')+' '+s.skill))){const original=sourceRootRotation(s,t),supported=new THREE.Quaternion().fromArray(s._seat.q[root]);q.premultiply(supported.invert().multiply(original));}}
 function loopPose(s,t,i,p,q){
  const samples=sourceSamples(s,t);raw(s,samples[0].f,i,p,q);
  if(samples.length>1){const pp=new THREE.Vector3(),qq=new THREE.Quaternion();raw(s,samples[1].f,i,pp,qq);p.lerp(pp,samples[1].w);q.slerp(qq,samples[1].w);}
 }
 function immutableTransfer(s){return s?.nativePortable || ['pickup','putdown'].includes(s?.pairedGuitar?.stage);}
 function pose(s,t,i,p,q,transition=true,phaseBlend=true){
  if(s.nativePortable){raw(s,frame(s,t),i,p,q);return;}
  if(s.pairedGuitar){
   raw(s,guitarFrame(s,t),i,p,q);
   const u=guitarCycleBlend(s,t);
   if(u<1){
    const endP=new THREE.Vector3(),endQ=new THREE.Quaternion();
    raw(s,s.pairedGuitar.hi-1,i,endP,endQ);
    p.lerp(endP,1-u);q.slerp(endQ,1-u);
   }
   return;
  }
  basePose(s,t,i,p,q,transition,phaseBlend);
  if(i===root && (s.transferStance||s.transferApproachStart||s.transferDepartureEnd))translateTransferRoot(s,p,s._route?routeProgress(s,t):0);
  if(i===root && s._cleanerOffsets){
   const [x,y]=offsetAt(s._cleanerOffsets,t-s.start);p.x+=x;p.z-=y;
  }
 }
 function basePose(s,t,i,p,q,transition=true,phaseBlend=true){
  if(s.nativePortable){raw(s,frame(s,t),i,p,q);return;} // native endpoint
  if(s._floorSource&&phaseBlend){
   const {phase,elapsed}=routePhase(s,t);
   const next=phase.kind==='settle'&&byId.get(s.routeSettleTarget);
   if(next?.pose && elapsed>1e-7){
    const pp=new THREE.Vector3(),qq=new THREE.Quaternion();
    basePose(s,s.start+phase.t0,i,p,q,false,false);
    basePose(next,next.start,i,pp,qq,false,false);
    const u=ease(elapsed/Math.min(.42,phase.duration));p.lerp(pp,u);q.slerp(qq,u);return;
   }
  }
  if(!s._floorSource&&s.routePlan?.phases){
   const {phase,elapsed}=routePhase(s,t);
   if(phaseBlend){
    // Integrate a fixed-width blend across all nearby phase boundaries. A
    // 5 mm connector must not switch the full gait pose on and off in 4 ms.
    const parts=s.routePlan.phases,dt=t-s.start,h=.10;
    if(parts.some((v,k)=>k&&Math.abs(dt-v.t0)<h)){
     const pp=new THREE.Vector3(),qq=new THREE.Quaternion();let total=0;
     for(let k=0;k<parts.length;k++){
      const part=parts[k],left=k?ease(.5+(dt-part.t0)/(2*h)):1,right=k+1<parts.length?ease(.5+(dt-part.t1)/(2*h)):0,w=left-right;
      if(w<=1e-8)continue;
      const tLocal=THREE.MathUtils.clamp(dt,part.t0+1e-6,part.t1-1e-6);basePose(s,s.start+tLocal,i,pp,qq,false,false);
      if(!total){p.copy(pp);q.copy(qq);}else{p.lerp(pp,w/(total+w));q.slerp(qq,w/(total+w));}total+=w;
     }
     if(total)return;
    }
   }
   if(phase.kind==='settle'&&s.routeSettleTarget){const target=byId.get(s.routeSettleTarget);
    if(target?.pose&&!target.routePlan&&elapsed>1e-7){const pp=new THREE.Vector3(),qq=new THREE.Quaternion();basePose(s,s.start+phase.t0,i,p,q,false,false);basePose(target,target.start,i,pp,qq,false);const u=ease(elapsed/Math.min(.24,phase.duration));p.lerp(pp,u);q.slerp(qq,u);return;}}
  }

  if(s.naturalPause){const x=terminal.get(s.id);if(x){p.fromArray(x.p[i]);q.fromArray(x.q[i]);return;}}
  loopPose(s,t,i,p,q);if(i===root){p.applyMatrix4(s._matrix);q.premultiply(s._rotation);if(s._route)route(s,t,p,q);else stabilize(s,t,p);if(s.postureVerticalCorrection)p.y+=s.postureVerticalCorrection*ease((t-s.start)/(s.end-s.start));if(s.postureApproachDelta){const u=ease((t-s.start)/(s.end-s.start)),w=s.skill==='stand_up'?u:1-u;p.x+=s.postureApproachDelta[0]*w;p.z-=s.postureApproachDelta[1]*w;}}
  seatedUpper(s,t,i,q);
  if(s._overrides[i])q.fromArray(s._overrides[i]);if(s._seat&&(i===root||/UpLeg|Leg|Foot|Toe/.test(names[i]))){q.fromArray(s._seat.q[i]);if(i===root)p.fromArray(s._seat.p[i]);}
  if(transition&&s.transitionToStepId){const prev=byId.get(s.transitionFromStepId);if(prev?.pose)basePose(prev,prev.end,i,p,q,false);const n=byId.get(s.transitionToStepId);if(n?.pose){const p1=new THREE.Vector3(),q1=new THREE.Quaternion();basePose(n,n.start,i,p1,q1,false);const u=ease((t-s.start)/(s.end-s.start));p.lerp(p1,u);q.slerp(q1,u);}}
 }
 // Evaluate a single chain without mutating the live actor; usable for seekable
 // contact targets and deterministic foot plants on curved routes.
 function jointAt(s,t,j){const chain=[];for(let i=j;i>=0;i=motion.parents[i])chain.unshift(i);const M=new THREE.Matrix4();for(const i of chain){const p=new THREE.Vector3(),q=new THREE.Quaternion();pose(s,t,i,p,q,false);M.multiply(new THREE.Matrix4().compose(p,q,new THREE.Vector3(1,1,1)));}return M;}
 function setWorldRotation(b,q){b.quaternion.copy(b.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q));b.updateWorldMatrix(false,true);}
 function solveLimb(upperName,lowerName,endName,target,orientation){
  const a=bones[names.indexOf(upperName)],b=bones[names.indexOf(lowerName)],c=bones[names.indexOf(endName)],A=a.getWorldPosition(new THREE.Vector3()),B=b.getWorldPosition(new THREE.Vector3()),C=c.getWorldPosition(new THREE.Vector3()),l1=A.distanceTo(B),l2=B.distanceTo(C),v=target.clone().sub(A),requested=v.length();
  if(requested<1e-6)return;const dist=Math.min(l1+l2-.001,Math.max(Math.abs(l1-l2)+.001,requested)),dir=v.normalize(),bend=B.clone().sub(A).addScaledVector(dir,-B.clone().sub(A).dot(dir));if(bend.lengthSq()<1e-7)bend.set(0,0,1).addScaledVector(dir,-dir.z);bend.normalize();const along=(l1*l1-l2*l2+dist*dist)/(2*dist),height=Math.sqrt(Math.max(0,l1*l1-along*along)),elbow=A.clone().addScaledVector(dir,along).addScaledVector(bend,height);
  const aq=a.getWorldQuaternion(new THREE.Quaternion()).premultiply(new THREE.Quaternion().setFromUnitVectors(B.clone().sub(A).normalize(),elbow.clone().sub(A).normalize()));setWorldRotation(a,aq);
  const nowB=b.getWorldPosition(new THREE.Vector3()),nowC=c.getWorldPosition(new THREE.Vector3()),bq=b.getWorldQuaternion(new THREE.Quaternion()).premultiply(new THREE.Quaternion().setFromUnitVectors(nowC.sub(nowB).normalize(),target.clone().sub(nowB).normalize()));setWorldRotation(b,bq);if(orientation)setWorldRotation(c,orientation);
 }
 // Drift compensation is a common world-space translation. It must never
 // overwrite the registered hip, knee, ankle or toe rotations.
 const writingByActivity=new Map(),writingApproach=new Map();
 function indexWriting(){
 writingByActivity.clear();writingApproach.clear();
 for(let i=0;i<segments.length;i++){
  const work=segments[i];
  if(!work.graphNodeId?.startsWith('handwrite.'))continue;
  const group=work.activityId+'|'+work.siteBefore;
  if(!writingByActivity.has(group))writingByActivity.set(group,work);
  for(const [adj,edge] of [[segments[i-1],work.start],[segments[i+1],work.end]]){
   if(!adj||adj.activityId!==work.activityId||adj.siteBefore!==work.siteBefore||Math.min(Math.abs(adj.end-edge),Math.abs(adj.start-edge))>.003)continue;
   const list=writingApproach.get(adj.id)||[];list.push({work,edge});writingApproach.set(adj.id,list);
  }
 }
 }
 indexWriting();
 function writingContact(){
  let work=active,weight=1;
  if(!work.graphNodeId?.startsWith('handwrite.')){
   const options=writingApproach.get(active.id);if(!options)return;
   const near=options.reduce((a,b)=>Math.abs(a.edge-time)<=Math.abs(b.edge-time)?a:b);
   weight=ease(1-Math.min(1,Math.abs(near.edge-time)/Math.max(.001,Math.min(.55,active.end-active.start))));if(!weight)return;
   work=near.work;
  }
  const pen=props.pen,paper=props.paper,placement=paper&&eventFor(paper,time);
  if(!pen||!paper||(placement&&!['release','place'].includes(placement.kind)))return;
  const sheet=mat(placement?.target??paper.spec.initial),hand=bones[names.indexOf('RightHand')];
  const H=gripMatrix(pen,'Right'),live=inv.clone().multiply(hand.matrixWorld).multiply(H);
  const first=writingByActivity.get(work.activityId+'|'+work.siteBefore);
  const rest=inv.clone().multiply(jointAt(first,first.start,names.indexOf('RightHand'))).multiply(H);
  const desired=paperStrokeTarget(THREE,live,rest,sheet,paper.spec.size).applyMatrix4(conv);
  const nib=new THREE.Vector3(...metalPenNib).applyMatrix4(live).applyMatrix4(conv);
  const wrist=hand.getWorldPosition(new THREE.Vector3()).addScaledVector(desired.sub(nib),weight);
  solveLimb('RightArm','RightForeArm','RightHand',wrist,hand.getWorldQuaternion(new THREE.Quaternion()));
 }
 function contacts(){
  const desk=active.room==='study'&&active.state_before?.posture==='seated';
  if(desk&&active.skill==='type'){
   for(const side of ['Left','Right']){const hand=bones[names.indexOf(side+'Hand')],j=names.indexOf(side+'Hand'),reference=jointAt(active,active.start,j),orientation=new THREE.Quaternion().setFromRotationMatrix(reference);
    // Retain the registered typing hand and reduce only extreme finger excursions.
    for(let i=0;i<bones.length;i++)if(names[i].startsWith(side+'Hand')&&i!==j){const p=new THREE.Vector3(),q=new THREE.Quaternion();raw(active,motion.typingFingerReference?.[active.branch_id]?.[side]??active.windows[0].frame0,i,p,q);bones[i].quaternion.copy(q.slerp(bones[i].quaternion,.10));}
    setWorldRotation(hand,orientation);actor.updateMatrixWorld(true);const tips=['Index','Middle','Ring','Pinky'].map(n=>bones[names.indexOf(side+'Hand'+n+'4')].getWorldPosition(new THREE.Vector3())),mean=tips.reduce((a,b)=>a.add(b),new THREE.Vector3()).multiplyScalar(.25),goal=mean.clone();goal.x=THREE.MathUtils.clamp(goal.x,side==='Left'?-.48:-.30,side==='Left'?-.34:-.16);const lo=Math.min(...tips.map(p=>p.y)),hi=Math.max(...tips.map(p=>p.y));goal.y=mean.y+(.980-lo);goal.z=THREE.MathUtils.clamp(goal.z,8.34,8.40);const target=hand.getWorldPosition(new THREE.Vector3()).add(goal.sub(mean));solveLimb(side+'Arm',side+'ForeArm',side+'Hand',target,hand.getWorldQuaternion(new THREE.Quaternion()));}
  }
  if(desk&&/use_computer_mouse/.test(active.branch_id||'')){
   const spec=motion.deskContact?.mouse;if(spec){
    for(const[ix,q]of Object.entries(spec.fingerLocal||{}))bones[+ix].quaternion.fromArray(q);
    actor.updateMatrixWorld(true);const M=mat(spec.original);M.setPosition(new THREE.Vector3(...spec.center));const targetM=conv.clone().multiply(M).multiply(mat(spec.H).invert()),p=new THREE.Vector3().setFromMatrixPosition(targetM),q=new THREE.Quaternion().setFromRotationMatrix(targetM),hand=bones[names.indexOf('RightHand')];
    const current=hand.getWorldPosition(new THREE.Vector3());p.x+=THREE.MathUtils.clamp(current.x-p.x,-.012,.012);p.z+=THREE.MathUtils.clamp(current.z-p.z,-.012,.012);
    solveLimb('RightArm','RightForeArm','RightHand',p,q);
   }
  }
  actor.updateMatrixWorld(true);
 }
 function gripMatrix(n,hand){const i=names.indexOf(hand+'Hand');let H=n.spec[hand==='Left'?'H_left':'H'];
  if(n.spec===props.phone?.spec){let s=active;for(let k=0;s&&k<50;k++,s=byId.get(s.carryFromStep||s.previousStepId)){if(s.phonePoseH){H=s.phonePoseH;break;}if(!s.handsBefore?.right&&!s.handsAfter?.right)break;}}
  return mat(H);
 }
 function isCleaner(n){return n===props.vacuum||n===props.floor_washer;}
 function toolInPalm(tool,hand){
  const top=tool.spec.contactHull;
  if(!tool.handlePivot){
   // House v102, model-local points sampled on the actual hand grip meshes.
   tool.handlePivot=tool===props.vacuum?new THREE.Vector3(-.067802,.003083,.560764):new THREE.Vector3(-.033708,-.003105,.569550);
   tool.restSupport=mat(tool.spec.initial).elements[14]+Math.min(...top.map(v=>v[2]));
  }
  const wrist=bones[names.indexOf(hand+'Hand')].getWorldPosition(new THREE.Vector3());
  const knuckles=new THREE.Vector3();
  for(const digit of ['Index','Middle','Ring','Pinky'])knuckles.add(bones[names.indexOf(hand+'Hand'+digit+'1')].getWorldPosition(new THREE.Vector3()));
  const palm=wrist.lerp(knuckles.multiplyScalar(.25),.65).applyMatrix4(inv);
  const dockYaw=Math.atan2(tool.spec.initial[1][0],tool.spec.initial[0][0]);
  let yaw=dockYaw;
  if(active._route){
   yaw=route(active,time,null,null,true).angle;
   if(!active.cleaningGripActive){
    const settle=active.routePlan?.phases?.at(-1);
    const parkAt=settle?.kind==='settle'?active.start+settle.t0:active.end;
    const leaving=active.graphNodeId?.endsWith('.outbound');
    const dockBlend=leaving?1-ease((time-active.start)/.85):ease(1-(parkAt-time)/.85);
    yaw+=dockBlend*Math.atan2(Math.sin(dockYaw-yaw),Math.cos(dockYaw-yaw));
   }
  }
  if(active.toolHandoff && time<active.start+active.toolHandoff.duration){
   const handoff=active.toolHandoff; yaw+=handoff.angle*(1-ease((time-active.start)/handoff.duration));
  }
  const pivot=tool.handlePivot.clone(),floor=tool.restSupport;
  function height(angle){
   const sin=Math.sin(angle),cos=Math.cos(angle);let low=Infinity;
   for(const v of top)low=Math.min(low,sin*(v[0]-pivot.x)+cos*(v[2]-pivot.z));
   return palm.z+low;
  }
  let tilt=0;
  if(height(0)<floor){
   let lo=0,hi=Math.PI*.45;
   for(let j=0;j<15;j++){const mid=(lo+hi)/2;if(height(mid)<floor)lo=mid;else hi=mid;}
   tilt=hi;
  }
  // Above the machine's upright reach, the captured palm lifts it clear of the floor.
  // The captured hand always retains its world-space path and its finger rotations.
  const rot=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),yaw)
   .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),-tilt));
  const position=palm.clone().sub(pivot.applyQuaternion(rot));
  return new THREE.Matrix4().compose(position,rot,new THREE.Vector3(1,1,1));
 }
 function heldTransform(n,hand){
  const H=gripMatrix(n,hand),bone=bones[names.indexOf(hand+'Hand')];
  const raw=inv.clone().multiply(bone.matrixWorld).multiply(H);
  return {raw,constraint:holdConstraint(THREE,n,hand,raw,H,active,time)};
 }
 function handMatrix(n,hand){
  if(isCleaner(n))return toolInPalm(n,hand);
  const {raw,constraint}=heldTransform(n,hand);
  if(n.orientationPolicy==='authored_heading')return constraint?.matrix||raw;
  // After contact the corrected hand itself carries the complete registered transform.
  const e=eventFor(n,time);
  if((e?.kind==='acquire'&&time<e.end)||(e?.kind==='release'&&!e.contact))return constraint?.matrix||raw;
  return raw;
 }
 function pocketMatrix(){
  const a=bones[names.indexOf('RightUpLeg')],b=bones[names.indexOf('RightLeg')],p=a.getWorldPosition(new THREE.Vector3()).lerp(b.getWorldPosition(new THREE.Vector3()),.20);
  const q=a.getWorldQuaternion(new THREE.Quaternion());return inv.clone().multiply(new THREE.Matrix4().compose(p,q,new THREE.Vector3(1,1,1)));
 }
 function interpolate(a,b,u){const p=new THREE.Vector3(),q=new THREE.Quaternion(),sc=new THREE.Vector3(),p2=new THREE.Vector3(),q2=new THREE.Quaternion(),sc2=new THREE.Vector3();a.decompose(p,q,sc);b.decompose(p2,q2,sc2);return new THREE.Matrix4().compose(p.lerp(p2,u),q.slerp(q2,u),sc.lerp(sc2,u));}
 function eventFor(n,t){let e=null;for(const v of n.spec.events){if((v.contact?.at??v.start)<=t)e=v;}return e;}
 function fingers(phoneOnly){
  if(floorStep(active))return;
  for(const [key,n]of Object.entries(props)){
   if(isCleaner(n)||(key==='phone')!==phoneOnly)continue;
   const e=eventFor(n,time);if(!e)continue;let w=0,h=e.hand;
   if(e.kind==='acquire')w=ease((time-e.start)/Math.max(.001,e.end-e.start));
   if(e.kind==='release')w=1-ease((time-(e.contact?.at??e.start))/Math.max(.001,(e.contact?.settled??e.end)-(e.contact?.at??e.start)));
   if(w<=0||!h)continue;if(key==='phone'&&(active.preserveSourceUpper||active.phonePoseH))continue;
   const support=e.keepOwner;
   if(support&&support!==h)for(const [ix,q] of Object.entries(n.spec.fingerLocal?.[support.toLowerCase()]||{}))bones[+ix].quaternion.fromArray(q);
   for(const [ix,q]of Object.entries(n.spec.fingerLocal?.[h.toLowerCase()]||{})){
    if(active.skill==='operate_device'&&key==='remote'&&names[+ix].includes('Thumb'))continue;
    bones[+ix].quaternion.slerp(quat.fromArray(q),w);
   }
  }
 }
 function wrists(){
  if(floorStep(active))return;
  actor.updateMatrixWorld(true);
  for(const n of Object.values(props)){
   if(isCleaner(n))continue;
   const e=eventFor(n,time);if(!e?.hand||!['acquire','release'].includes(e.kind))continue;
   const releaseAt=e.contact?.at??e.start,releaseEnd=e.contact?.settled??e.end;
   const weight=e.kind==='acquire'?ease((time-e.start)/Math.max(.001,e.end-e.start)):1-ease((time-releaseAt)/Math.max(.001,releaseEnd-releaseAt));
   if(!weight)continue;
   const {constraint}=heldTransform(n,e.hand);if(!constraint)continue;
   const bone=bones[names.indexOf(e.hand+'Hand')],fore=bones[names.indexOf(e.hand+'ForeArm')],cq=new THREE.Quaternion().setFromRotationMatrix(conv);
   const correction=cq.clone().multiply(constraint.correction).multiply(cq.invert());
   const full=n.orientationPolicy!=='authored_heading';
   const strength=full?weight:Math.min(1,.4/Math.max(1e-8,correction.angleTo(new THREE.Quaternion())))*weight;
   const delta=new THREE.Quaternion().slerp(correction,strength);
   const desired=bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(delta);
   if(full){
    // Put pronation/supination on the forearm. Rotation about the elbow-wrist
    // line preserves the wrist endpoint; the wrist supplies only the remaining swing.
    const axis=bone.getWorldPosition(new THREE.Vector3()).sub(fore.getWorldPosition(new THREE.Vector3())).normalize();
    const projection=delta.x*axis.x+delta.y*axis.y+delta.z*axis.z;
    const twist=THREE.MathUtils.clamp(2*Math.atan2(projection,delta.w),-1.20,1.20);
    setWorldRotation(fore,fore.getWorldQuaternion(new THREE.Quaternion()).premultiply(new THREE.Quaternion().setFromAxisAngle(axis,twist)));
   }
   setWorldRotation(bone,desired);

  }
 }
 const groundStream=motion.wateringTracks && new THREE.Mesh(new THREE.CylinderGeometry(.003,.005,1,6), new THREE.MeshBasicMaterial({color:0xb9deeb,transparent:true,opacity:.67,depthWrite:false}));
 if(groundStream){actor.parent?.add(groundStream);groundStream.visible=false;}
 function objects(){
  for(const [key,n]of Object.entries(props)){
   const e=eventFor(n,time);let M=mat(n.spec.initial),visible=n.spec.initialVisible!==false;if(key==='phone'&&n.spec.initialPocket){M=pocketMatrix();visible=true;}
   if(e){
    const u=ease((time-e.start)/Math.max(.001,e.end-e.start));
    if(e.kind==='hide')visible=false;
    else if(e.kind==='place'){M=key==='phone'&&e.hideAfter?pocketMatrix():mat(e.target);visible=key==='phone'||!e.hideAfter;}
    else if(e.kind==='contained'){const parent=props[e.parent];M=parent?.current?.clone()||M;visible=!!parent?.g.visible;M.elements[14]+=(parent?.spec.size?.[2]||.03)*.35;}
    else if(e.kind==='acquire'){
     visible=true;const from=e.fromHand?handMatrix(n,e.fromHand):key==='phone'&&e.fromPocket?pocketMatrix():mat(e.from);
     if(e.keepOwner)M=handMatrix(n,e.keepOwner);
     else {M=interpolate(from,handMatrix(n,e.hand),u);if(u<1&&!e.fromHand)M.elements[14]+=.018*Math.sin(Math.PI*u);}
     
    }else if(e.kind==='release'){const target=key==='phone'&&e.hideAfter?pocketMatrix():mat(e.target);M=e.contact?detachedMatrix(e,n,time,mat,interpolate):u>=1?target:interpolate(e.detachedPose?mat(e.detachedPose):handMatrix(n,e.hand),target,u);visible=key==='phone'||!(e.hideAfter&&u>=1);}
   }
   if(key==='watering_can' && groundStream){
    groundStream.visible=false;
    if(active.wateringSite && !active.hidden){
     const track=motion.wateringTracks[active.wateringSite],f=frame(active,time)+active.wateringFrameOffset;
     M=handMatrix(n,'Right');visible=true;
     // Older partial exports already contain the physical world-space tips and object matrices.
     const local=track.spoutLocal||new THREE.Vector3(...track.tips[0]).applyMatrix4(mat(track.matrices[0]).invert()).toArray();
     const tip=new THREE.Vector3(...local).applyMatrix4(M),h=tip.z-track.soilHeight;
     const center=track.potCenterXY||track.tips[track.pouring[Math.floor(track.pouring.length/2)]];
     const inside=Math.hypot(tip.x-center[0],tip.y-center[1])<=(track.potOpeningRadiusM??.045);
     if(h>0 && inside && track.pouring.includes(Math.round(f))){
      groundStream.visible=true;groundStream.position.set(tip.x,tip.z-h/2,-tip.y);groundStream.scale.set(1,h,1);
     }
    }
   }
   if(key==='watering_can' && active.nativePortable){
    const track=motion.nativeWateringCanTrack,f=frame(active,time),i=Math.floor(f),j=Math.min(i+1,track.length-1);
    M=interpolate(mat(track[i]),mat(track[j]),f-i);visible=true;
   }
   if(key==='guitar' && active.pairedGuitar){
    const track=motion.pairedGuitarTracks[active.pairedGuitar.seat],f=guitarFrame(active,time),a=Math.floor(f),b=Math.min(active.pairedGuitar.hi-1,a+1);
    M=interpolate(mat(track[a]),mat(track[b]),f-a);
    const u=guitarCycleBlend(active,time);
    if(u<1)M=interpolate(mat(track[active.pairedGuitar.hi-1]),M,u);
    visible=true;
   }
   n.current=M;n.g.visible=visible&&!active.privacy&&(!active.textOnly||active.outside)&&!(active.hidden&&(e?.kind==='acquire'||(key==='phone' && (e?.hideAfter||(!e&&n.spec.initialPocket)))));
   const delta=conv.clone().multiply(M).multiply(n.inverse).multiply(inv);delta.decompose(n.g.position,n.g.quaternion,n.g.scale);n.g.updateMatrixWorld(true);
  }
  // Resolve containment after all carriers, independent of object dictionary order.
  for(const n of Object.values(props)){const e=eventFor(n,time);if(e?.kind!=='contained')continue;const parent=props[e.parent];if(!parent?.current)continue;let M=parent.current.clone();
   if(['plate','bowl'].includes(e.parent)&&n.spec.contactHull?.length){
    // Keep the food's own orientation and put its base on the dish interior.
    n.dishFrames??=new Map();
    if(!n.dishFrames.has(e.parent)){
    const carrier=mat(parent.spec.original),food=mat(n.spec.original);
    const low=n.spec.contactHull.reduce((v,p)=>Math.min(v,new THREE.Vector3(...p).applyMatrix4(food).z),Infinity);
    const h=parent.spec.size[2],bottom=carrier.elements[14]+(parent.spec.centerOffset?.[2]||0)-h/2;
    food.elements[12]=carrier.elements[12];food.elements[13]=carrier.elements[13];
    food.elements[14]+=bottom+h*(e.parent==='plate'?.88:.3)+.001-low;
    n.dishFrames.set(e.parent,carrier.invert().multiply(food));
    }
    if(e.servingOffsetLocal)M.multiply(new THREE.Matrix4().makeTranslation(...e.servingOffsetLocal));
    M.multiply(n.dishFrames.get(e.parent));
   }else M.elements[14]+=(parent.spec.size?.[2]||.03)*.35;
   n.current=M;n.g.visible=parent.g.visible;const delta=conv.clone().multiply(M).multiply(n.inverse).multiply(inv);delta.decompose(n.g.position,n.g.quaternion,n.g.scale);n.g.updateMatrixWorld(true);}
 }
 function sample(t){
  time=t;active=at(segments,t);actor.visible=!active.hidden&&!active.privacy&&!active.textOnly;
  if(active.pose){
   const idx=segments.indexOf(active),next=segments[idx+1],prev=segments[idx-1];
   // Start the incoming source on its own clock. A centred crossfade uses
   // the adjacent endpoint outside each clip, without advancing then rewinding it.
   let target=null,u=0,baseTime=t,targetTime=t;
   const width=(a,b)=>Math.min(b?.blend_seconds||0,(a?.end-a?.start||0)*.2,(b?.end-b?.start||0)*.2);
   const after=width(active,next)*.5,before=width(prev,active)*.5;
   if(after&&next?.pose&&!active.hidden&&!next.hidden&&Math.abs(next.start-active.end)<.002&&t>=next.start-after){
    target=next;targetTime=next.start;u=ease(.5+(t-next.start)/(2*after));
   }else if(before&&prev?.pose&&!active.hidden&&!prev.hidden&&Math.abs(prev.end-active.start)<.002&&t<active.start+before){
    target=prev;targetTime=prev.end;u=1-ease(.5+(t-active.start)/(2*before));
   }
   if(immutableTransfer(active)){target=null;}
   else if(next?.pose && immutableTransfer(next) && after && !active.hidden && !next.hidden && Math.abs(active.end-next.start)<.002 && t>=next.start-2*after){
    target=next;targetTime=next.start;u=ease(1+(t-next.start)/(2*after));
   }else if(prev?.pose && immutableTransfer(prev) && before && !active.hidden && !prev.hidden && Math.abs(prev.end-active.start)<.002 && t<active.start+2*before){
    target=prev;targetTime=prev.end;u=1-ease((t-active.start)/(2*before));
   }
   const original=active,realTime=time;
   function posed(segment,at){active=segment;time=at;for(let i=0;i<bones.length;i++){const p=new THREE.Vector3(),q=new THREE.Quaternion();pose(segment,at,i,p,q);bones[i].position.copy(p);bones[i].quaternion.copy(q);bones[i].scale.set(1,1,1);}actor.updateMatrixWorld(true);if(!segment.pairedGuitar&&!segment.nativePortable){contacts();fingers(true);}}
   posed(original,baseTime);
   if(target&&!immutableTransfer(target)){const ps=bones.map(b=>b.position.clone()),qs=bones.map(b=>b.quaternion.clone());posed(target,targetTime);for(let i=0;i<bones.length;i++){bones[i].position.lerpVectors(ps[i],bones[i].position.clone(),u);bones[i].quaternion.copy(qs[i].slerp(bones[i].quaternion,u));}}
   active=original;time=realTime;actor.updateMatrixWorld(true);if(!active.pairedGuitar&&!active.nativePortable){fingers(false);wrists();writingContact();}
   // Apply the adjacent transition after hand corrections, only on the neighboring clip.
   if(target&&immutableTransfer(target)){
    for(let i=0;i<bones.length;i++){
     const p=new THREE.Vector3(),q=new THREE.Quaternion();
     pose(target,targetTime,i,p,q,false);bones[i].position.lerp(p,u);bones[i].quaternion.slerp(q,u);
    }
    actor.updateMatrixWorld(true);
   }
  }
  objects();diagnostic.samples++;diagnostic.privacyActorHidden=!(active.privacy||active.textOnly)||!actor.visible;
  return active;
 }
 function copyCarriedArms(walk,previous){
  for(let i=0;i<names.length;i++){
   const name=names[i],side=name.startsWith('Left')?'left':name.startsWith('Right')?'right':null;
   if(!side||!walk.handsBefore?.[side]||!/Shoulder|Arm|Hand/.test(name))continue;
   const p=new THREE.Vector3(),q=new THREE.Quaternion();pose(previous,previous.end,i,p,q,false);walk._overrides[i]=q.toArray();
  }
 }
 function bindReachRows(rows){
  const saved=rows.map(s=>[s.id,byId.get(s.id)]);
  const writing=rows.some(s=>s.refitWriting&&s.graphNodeId?.startsWith('handwrite.'));
  const before=writing?[new Map(writingByActivity),new Map(writingApproach)]:null;
  for(const s of rows)byId.set(s.id,s);
  if(writing)indexWriting();
  return ()=>{if(before){writingByActivity.clear();writingApproach.clear();for(const [k,v] of before[0])writingByActivity.set(k,v);for(const [k,v] of before[1])writingApproach.set(k,v);}for(const [id,s] of saved)if(s)byId.set(id,s);else byId.delete(id);};
 }
 return {sample,frame,diagnostic,props,terminal,jointAt,updateObjects:objects,heldMatrix:handMatrix,copyCarriedArms,bindReachRows};
}
