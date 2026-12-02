// A visual portion belongs to a serving, not to a repeated source clip or camera.
export const foodBiteRule = 'edible-serving-bites.1';
const edible = ['bread','fruit','foodapple','onion','cucumber','avocado'];
const eventTime = e => e.contact?.at ?? e.start;
const at = (spec,t) => spec?.events?.findLast(e=>eventTime(e)<=t);
const eating = s => s.skill==='eat_by_hand' || s.skill==='eat_with_utensil';

function foodAt(s,props) {
 const t=(s.start+s.end)/2, state=s.state_before||{};
 if(s.skill==='eat_by_hand'){
  const held=s.handsBefore||state;
  const hand=['left','right'].find(side=>{
   const key=held[side];
   return props[key]&&(key===s.workContact?.food||props[key].spec.edible===true||edible.includes(key));
  });
  return hand?{key:held[hand],hand}:null;
 }
 const vessel=s.workContact?.dish || s.graphNodeId?.split('.')[1] || 'plate';
 const declared=[state.dishFoodByVessel?.[vessel],s.workContact?.food];
 const keys=new Set([...declared,...edible,...Object.keys(props).filter(k=>props[k].spec.edible===true)]);
 const candidates=[...keys].filter(k=>{const e=at(props[k]?.spec,t);return e?.kind==='contained'&&e.parent===vessel;});
 candidates.sort((a,b)=>eventTime(at(props[b].spec,t))-eventTime(at(props[a].spec,t)));
 const key=[...declared,...candidates].find(k=>candidates.includes(k));
 if(key)return {key,hand:'left',vessel};
 // Some early editions explicitly encode a mesh-free dinner on their plate.
 if(vessel==='plate'&&!state.dishFoodByVessel&&state.dish_contents==='dinner_on_plate'&&props.plate)return {key:'plateServing',hand:'left',vessel};
 return null;
}

// Find lifts in the authored core. Reuse source-frame cues across repeated clips, then
// project them into each actual played window (trim, replay or hold) on the day clock.
function makeBiteDetector(T,motion,rt,props) {
 const names=motion.bone_names.map(n=>n.split(':').at(-1)),head=names.indexOf('Head'),cache=new Map();
 return (s,binding)=>{
  const windows=(s.windows||[]).filter(w=>!w.hold&&w.end>w.start&&w.rate>0&&w.frame1>w.frame0);
  if(!windows.length)return [];
  const cues=[],fallback=[];
  for(const w of windows){
   const duration=Math.min(w.end,s.end-s.start)-w.start;
   if(duration<=0)continue;
   const key=[s.file,binding.hand,binding.vessel?'utensil':'held',w.frame0,w.frame1.toFixed(1),w.rate,duration.toFixed(2)].join('|');
   let stroke=cache.get(key);
   if(!stroke){
    const n=Math.max(2,Math.ceil(duration*8)),ds=[];
    const j=names.indexOf(binding.hand==='left'?'LeftHand':'RightHand');
    const p=new T.Vector3(),mouth=new T.Vector3(),tip=new T.Vector3();
    if(binding.vessel&&props.fork?.spec.H_left){
     tip.fromArray(props.fork.spec.workPoints?.[0]||[-.003008829,.008168115,.082411759])
        .applyMatrix4(new T.Matrix4().set(...props.fork.spec.H_left.flat()));
    }
    for(let i=0;i<=n;i++){
     const dt=duration*(.025+.95*i/n),t=s.start+w.start+dt;
     mouth.setFromMatrixPosition(rt.jointAt(s,t,head));
     p.copy(tip).applyMatrix4(rt.jointAt(s,t,j));ds.push({dt,d:p.distanceTo(mouth)});
    }
    const best=ds.reduce((a,b)=>a.d<b.d?a:b),troughs=[];
    for(let i=1;i<n;i++){
     const q=ds[i];
     if(q.d>best.d+.065||q.d>ds[i-1].d||q.d>=ds[i+1].d)continue;
     const radius=Math.ceil(n/duration*1.4);
     const lift=Math.min(...[ds.slice(Math.max(0,i-radius),i),ds.slice(i+1,i+1+radius)].map(side=>Math.max(...side.map(p=>p.d))-q.d));
     if(lift>=.017)troughs.push(q);
    }
    const chosen=[];
    for(const q of troughs.sort((a,b)=>a.d-b.d))if(chosen.every(v=>Math.abs(v.dt-q.dt)>=1.4))chosen.push(q);
    // A sustained close-to-mouth hold allows small nibbles without replaying the lift.
    if(!binding.vessel&&!chosen.length&&duration>3){
     const near=ds.filter(p=>p.d<=best.d+.038);
     for(const fraction of [.22,.72]){
      const q=near[Math.floor((near.length-1)*fraction)];
      if(chosen.every(v=>Math.abs(v.dt-q.dt)>=1.4))chosen.push(q);
     }
    }
    stroke={times:chosen.map(q=>q.dt).sort((a,b)=>a-b),best};cache.set(key,stroke);
   }
   const start=s.start+w.start;
   cues.push(...stroke.times.map(dt=>start+dt));
   fallback.push({time:start+stroke.best.dt,d:stroke.best.d,duration});
  }
  // Truncated loop tails are not independent bites. For a whole core with no
  // separate lift, place its one cue at the closest played frame.
  if(!cues.length&&fallback.length)cues.push(fallback.reduce((a,b)=>a.d<b.d?a:b).time);
  return cues;
 };
}

function planBites(segments,props,detect) {
 const tracks=new Map(),issues=[],activityStart=new Map(),counts={eat_by_hand:0,eat_with_utensil:0};
 for(const s of segments){
  if(!activityStart.has(s.activityId))activityStart.set(s.activityId,s.start);
  if(!eating(s)||!s.file||s.hidden||s.privacy||s.outside)continue;
  const phase=s.phaseLabel||s.branch_id?.split('__').at(-1);
  if(phase==='entry'||phase==='exit')continue;
  const b=foodAt(s,props);
  if(!b){issues.push({step:s.id,reason:'No edible held or served at the eating place'});continue;}
  const times=detect(s,b);
  if(!times.length)continue;
  counts[s.skill]++;
  const list=tracks.get(b.key)||[];tracks.set(b.key,list);
  let serving=list.at(-1);
  if(!serving||serving.activity!==s.activityId){
   const previous=serving, lower=previous?.end??-Infinity;
   // When a prop represents another meal, restore it at its new serving/handling
   // cue. A later cleanup or an intervening drink alone cannot restore it.
   let ready=activityStart.get(s.activityId);
   const placed=at(props[b.key]?.spec,s.start);
   if(placed&&eventTime(placed)>lower){
    ready=Math.min(ready,eventTime(placed));
    const arrival=props[b.key].spec.events.findLast(e=>e.kind==='acquire'&&eventTime(e)>lower&&eventTime(e)<=eventTime(placed));
    if(arrival)ready=Math.min(ready,eventTime(arrival));
   } else if(b.vessel){
    const dish=at(props[b.vessel]?.spec,s.start);
    if(dish?.target&&dish.support==='dining:table'&&eventTime(dish)>lower)ready=Math.min(ready,eventTime(dish));
   }
   serving={key:b.key,activity:s.activityId,ready:previous?Math.max(lower,ready):-Infinity,
    firstStep:s,kind:s.skill,cues:[],end:s.end,vessel:b.vessel};
   list.push(serving);
  }
  serving.end=s.end;
  for(const t of times){
   // Leave time for the last small visual cut to finish inside the native core.
   const time=Math.max(s.start,Math.min(s.end-.001,t));
   const duration=Math.min(.22,Math.max(.001,s.end-time));
   serving.cues.push({time,duration});
  }
 }
 return {tracks,counts,issues};
}
function upperBound(items,t,field){
 let lo=0,hi=items.length;
 while(lo<hi){const m=(lo+hi)>>1;if(items[m][field]<=t)lo=m+1;else hi=m;}
 return lo;
}
export function stateOfServing(list,time){
 const index=upperBound(list,time,'ready')-1;
 if(index<0)return {index,progress:0};
 const cues=list[index].cues,n=upperBound(cues,time,'time');
 if(!n)return {index,progress:0};
 const c=cues[n-1],u=Math.max(0,Math.min(1,(time-c.time)/c.duration));
 return {index,progress:(n-1+u*u*(3-2*u))/cues.length};
}

// The back of the edible mesh stays still. Compress only vertices already inside
// the bitten-off slice into a thin closed face; textures, shadows and material slots
// are preserved in both WebGPU and WebGL. Coordinates here are in the prop group.
const fleshColours={fruit:0xf4e4bc,foodapple:0xf4e4bc,bread:0xdeb87d,onion:0xf4efda,cucumber:0xc9dc9b,avocado:0xc6cf76};
function portionShape(T,group,key){
 const parts=[],flesh=fleshColours[key]&&new T.MeshStandardMaterial({color:fleshColours[key],roughness:.94});
 group.updateWorldMatrix(true,true);
 const inverse=group.matrixWorld.clone().invert(),box=new T.Box3();
 function visit(o){
  if(!o.visible&&o!==group)return;
  if(o.isMesh&&o.geometry.attributes.position){
   const original=o.geometry,m=inverse.clone().multiply(o.matrixWorld);
   if(!original.boundingBox)original.computeBoundingBox();
   box.union(original.boundingBox.clone().applyMatrix4(m));
   parts.push({mesh:o,original,m,material:o.material});
  }
  for(const child of o.children)visit(child);
 }
 visit(group);
 const centre=box.getCenter(new T.Vector3());
 let active=null,last=-1,lo,hi;
 function bind(axis){
  lo=Infinity;hi=-Infinity;
  for(const p of parts){
   const pos=p.original.attributes.position,mat=p.m,linear=new T.Matrix3().setFromMatrix4(mat);
   p.move=axis.clone().applyMatrix3(linear.clone().invert());
   p.gradient=axis.clone().applyMatrix3(linear.transpose());
   const shift=axis.dot(new T.Vector3().setFromMatrixPosition(mat));
   p.depth=new Float32Array(pos.count);p.min=Infinity;p.max=-Infinity;
   for(let i=0;i<pos.count;i++){
    const d=p.gradient.x*pos.getX(i)+p.gradient.y*pos.getY(i)+p.gradient.z*pos.getZ(i)+shift;
    p.depth[i]=d;p.min=Math.min(p.min,d);p.max=Math.max(p.max,d);
   }
   lo=Math.min(lo,p.min);hi=Math.max(hi,p.max);
   if(!p.edit){
    p.edit=p.original.clone();
    if(flesh){
     // Preserve textured skin on untouched triangles. Give only the collapsed cut face
     // a flesh material. Partition indices into a single draw range per material.
     const materials=Array.isArray(p.material)?p.material:[p.material];
     p.cutMaterials=[...materials,flesh];
     const count=p.original.index?.count??pos.count;
     const end=Math.min(count,p.original.drawRange.start+p.original.drawRange.count);
     const groups=Array.isArray(p.material)&&p.original.groups.length?p.original.groups:[{start:0,count,materialIndex:0}];
     p.ranges=groups.map(g=>({start:Math.max(g.start,p.original.drawRange.start),end:Math.min(g.start+g.count,end),slot:g.materialIndex}));
     p.indices=new (pos.count>65535?Uint32Array:Uint16Array)(count);
     p.edit.setIndex(new T.BufferAttribute(p.indices,1).setUsage(T.DynamicDrawUsage));
    }
    for(const name of ['position','normal']){
     const src=p.original.attributes[name];if(!src)continue;
     p.edit.setAttribute(name,new T.Float32BufferAttribute(new Float32Array(src.count*3),3).setUsage(T.DynamicDrawUsage));
    }
   }
  }
 }
 function apply(axis,f){
  if(f<=0||f>=1){if(last>0&&last<1)for(const p of parts){p.mesh.geometry=p.original;p.mesh.material=p.material;}last=f;return;}
  if(axis!==active){active=axis;bind(axis);last=-1;}
  if(f===last)return;last=f;
  const cut=hi-(hi-lo)*f,thin=.008;
  const normal=new T.Vector3();
  for(const p of parts){
   const pos=p.original.attributes.position,norm=p.original.attributes.normal;
   const out=p.edit.attributes.position,outN=p.edit.attributes.normal;
   for(let i=0;i<pos.count;i++){
    const delta=Math.max(0,p.depth[i]-cut)*(1-thin);
    out.setXYZ(i,pos.getX(i)-delta*p.move.x,pos.getY(i)-delta*p.move.y,pos.getZ(i)-delta*p.move.z);
    if(norm){normal.fromBufferAttribute(norm,i);if(delta)normal.addScaledVector(p.gradient,(1/thin-1)*normal.dot(p.move)).normalize();outN.setXYZ(i,normal.x,normal.y,normal.z);}
   }
   out.needsUpdate=true;if(outN)outN.needsUpdate=true;
   if(flesh){
    let outer=0,inner=p.indices.length;
    p.edit.clearGroups();
    if(p.min<cut)for(const range of p.ranges){
     const first=outer;
     for(let j=range.start;j+2<range.end;j+=3){
      const indices=p.original.index?.array,a=indices?indices[j]:j,b=indices?indices[j+1]:j+1,c=indices?indices[j+2]:j+2;
      let dest;
      if(Math.min(p.depth[a],p.depth[b],p.depth[c])>cut){inner-=3;dest=inner;}else{dest=outer;outer+=3;}
      p.indices[dest]=a;p.indices[dest+1]=b;p.indices[dest+2]=c;
     }
     if(outer>first)p.edit.addGroup(first,outer-first,range.slot);
    }
    if(inner<p.indices.length)p.edit.addGroup(inner,p.indices.length-inner,p.cutMaterials.length-1);
    p.edit.index.needsUpdate=true;p.edit.setDrawRange(0,p.min<cut?Infinity:0);
    p.mesh.material=p.cutMaterials;
   }else p.edit.setDrawRange(p.original.drawRange.start,p.min<cut?p.original.drawRange.count:0);
   p.mesh.geometry=p.edit;
  }
 }
 return {centre,apply,meshCount:parts.length};
}

export function planFoodConsumption(T,rt,motion,props){
 return planBites(motion.segments,props,makeBiteDetector(T,motion,rt,props));
}
export function createFoodConsumption(T,rt,motion,props,legacyMeal){
 const plan=planFoodConsumption(T,rt,motion,props);
 const hip=motion.bone_names.findIndex(n=>n.split(':').at(-1)==='Hips'),entries=[];
 const report={rule:foodBiteRule,segments:plan.counts,issues:plan.issues,portions:[]};
 for(const [key,list] of plan.tracks){
  const group=key==='plateServing'?legacyMeal:props[key].g,shape=portionShape(T,group,key);
  if(!shape.meshCount)report.issues.push({key,reason:'Edible mesh missing in scene'});
  for(const serving of list){
   const s=serving.firstStep,t=serving.cues[0].time;
   rt.sample(t);group.updateWorldMatrix(true,true);
   const resident=new T.Vector3().setFromMatrixPosition(rt.jointAt(s,t,hip));
   const centre=group.localToWorld(shape.centre.clone());
   resident.y=centre.y; // Keep the bite on the diner-facing side, including food in a raised hand.
   serving.axis=group.worldToLocal(resident).sub(shape.centre).normalize();
   if(serving.axis.lengthSq()<.5)serving.axis.set(1,0,0);
   report.portions.push({food:key,activity:serving.activity,kind:serving.kind,step:s.id,bites:serving.cues.map(c=>c.time),end:serving.end});
  }
  entries.push({group,shape,list,replenished:props[key]?.spec.events.filter(e=>e.reservedRaw).map(e=>e.start)||[]});
 }
 function update(t){
  for(const {group,shape,list,replenished} of entries){
   const {index,progress:servingProgress}=stateOfServing(list,t);
   const lastBite=list[index]?.cues.findLast(c=>c.time<=t)?.time??-Infinity;
   const progress=replenished.some(at=>at<=t&&at>lastBite)?0:servingProgress;
   shape.apply(list[index]?.axis,progress);
   // Parent visibility has already been restored by prop/legacy sampling for this time.
   if(progress>=1)group.visible=false;
  }
 }
 return {update,report};
}
