import {dishInteriors} from './dish-interiors.js';
// Resolve a physical table setting before its first release. All coordinates are in House metres, Z up.
export const diningRule = 'dining-utensil-strokes.2';
const foods = ['bread','fruit','foodapple','avocado','onion','cucumber'];
// Distal metal vertices of the two registered v102 assets, for days predating workPoints.
const tips = {fork:[-.003008829,.008168115,.082411759],tableknife:[-.000460376,-.008269462,.105887409]};
const median = xs => {const v=[...xs].sort((a,b)=>a-b),i=v.length>>1;return v.length%2?v[i]:(v[i-1]+v[i])/2;};
const eventTime = e => e.contact?.at ?? e.start;
const eventAt = (spec,t) => spec?.events.findLast(e=>eventTime(e)<=t);
const clamp = (v,a,b) => Math.min(b,Math.max(a,v));
const xy = m => [m[0][3],m[1][3]];
const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const bounds = points => [Math.min,Math.max].map(fn=>[0,1,2].map(i=>fn(...points.map(p=>p[i]))));
// A round bowl can clear the corner of another item even when their axis-aligned boxes overlap.
const axes=Array.from({length:12},(_,i)=>[Math.cos(i*Math.PI/12),Math.sin(i*Math.PI/12)]);
function boxAt(b,p){
 const box=b.map(v=>[v[0]+p[0],v[1]+p[1],v[2]+(p[2]||0)]);
 box.shape=b;box.xy=p;return box;
}
function footprint(T,spec,rows) {
 const m=new T.Matrix4().set(...rows.flat());
 m.elements[12]=m.elements[13]=m.elements[14]=0;
 const vertices=spec.contactHull.map(p=>new T.Vector3(...p).applyMatrix4(m).toArray()),box=bounds(vertices);
 box.axes=axes.map(([x,y])=>{const vals=vertices.map(v=>v[0]*x+v[1]*y);return [Math.min(...vals),Math.max(...vals)];});return box;
}
function cross(a,b,p){return (b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);}
function convex(points){
 const sorted=[...points].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 function half(seq){const v=[];for(const p of seq){while(v.length>1&&cross(v.at(-2),v.at(-1),p)<=0)v.pop();v.push(p);}return v.slice(0,-1);}
 return [...half(sorted),...half(sorted.reverse())];
}
function insideDistance(polygon,p){return Math.min(...polygon.map((a,i)=>{const b=polygon[(i+1)%polygon.length];return cross(a,b,p)/dist(a,b);}));}
function outsideGap(polygon,p){
 if(insideDistance(polygon,p)>=0)return 0;
 return Math.min(...polygon.map((a,i)=>{
  const b=polygon[(i+1)%polygon.length],dx=b[0]-a[0],dy=b[1]-a[1];
  const u=clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy),0,1);
  return dist(p,[a[0]+u*dx,a[1]+u*dy]);
 }));
}
function sceneTable(house){
 const root=house.objects.find(o=>o.name==='Tabletop_Center').root;
 const strips=house.objects.filter(o=>o.root===root&&o.name.startsWith('Tabletop_'));
 return {root,box:bounds(strips.flatMap(o=>o.bounds))};
}
// Source root yaw at the registered north dining chair, from the motion library's
// initial_interaction.actor_matrix_world. Each source has a different forward axis.
const sourceYaw=new Map([
 ['video_batch_20261103.eat_seated_knife_fork',1.6179641380222238],
 ['amass_cmu.79_12.eat_with_utensil.seated.both',3.1352049300438423],
 ['amass_cmu.79_42.eat_with_utensil.seated.both',3.0987535492953833],
]);
export function bindDiningSeat(motion,house){
 const box=sceneTable(house).box,segments=motion.segments,report={phases:0,pauses:0,maxAccumulatedDegrees:0,issues:[]};
 function yaw(s){return Math.atan2(s.anchor[1][0],s.anchor[0][0]);}
 function rotate(s,angle){const c=Math.cos(angle),v=Math.sin(angle),[a,b]=s.anchor;
  s.anchor=s.anchor.map((row,i)=>row.map((x,j)=>i>1||j===3?x:i===0?c*a[j]-v*b[j]:v*a[j]+c*b[j]));
 }
 const corrections=new Map();
 for(const [i,s] of segments.entries()){
  if(s.skill!=='eat_with_utensil'||!s.file||s.hidden||s.state_before?.seat!=='dining:table')continue;
  const source=(s.branch_id||s.motion_id).split('__')[0],ref=sourceYaw.get(source);
  if(ref===undefined){report.issues.push({step:s.id,reason:'No registered seat facing for '+source});continue;}
  const hip=xy(s.anchor),axis=nearEdgeAxis(hip,box),hi=hip[axis]>(box[0][axis]+box[1][axis])*.5;
  const facing=axis===1?(hi?-Math.PI/2:Math.PI/2):(hi?Math.PI:0);
  const delta=ref+facing+Math.PI/2-yaw(s),angle=Math.atan2(Math.sin(delta),Math.cos(delta));
  corrections.set(i,angle);rotate(s,angle);report.phases++;report.maxAccumulatedDegrees=Math.max(report.maxAccumulatedDegrees,Math.abs(angle)*180/Math.PI);
 }
 for(const [i,s] of segments.entries()){
  if(s.graphNodeId!=='meal.pause'||s.state_before?.seat!=='dining:table'||s.naturalPause)continue;
  const adjacent=[i-1,i+1].filter(j=>corrections.has(j)&&segments[j].activityId===s.activityId);
  if(adjacent.length){
   const v=adjacent.map(j=>corrections.get(j));rotate(s,Math.atan2(v.reduce((n,a)=>n+Math.sin(a),0),v.reduce((n,a)=>n+Math.cos(a),0)));report.pauses++;
  }
 }
 return report;
}
function tabletopObstacles(T,house,table,specs,key,begin,end) {
 const top=table.box[1][2],roots=new Set(Object.values(specs).map(s=>s.root)),obstacles=[];
 function append(b,owner=null){if(b[0][2]<top+.18&&b[1][2]>top+.003&&[0,1].every(i=>b[0][i]<table.box[1][i]&&b[1][i]>table.box[0][i]))obstacles.push({b,owner});}
 for(const o of house.objects)if(o.root!==table.root&&!roots.has(o.root))append(o.bounds);
 for(const [k,s] of Object.entries(specs)){
  if(k===key||!s.contactHull?.length)continue;
  // Every other resting object that shares any part of the setting's lifetime.
  const intervals=[{start:-Infinity,kind:'place',target:s.initial,hideAfter:s.initialVisible===false},...s.events];
  for(let i=0;i<intervals.length;i++){const e=intervals[i];
   if(!e.target||e.hideAfter||!['place','release'].includes(e.kind)||eventTime(e)>=end||(intervals[i+1]&&eventTime(intervals[i+1])<=begin))continue;
   const m=e.target;if(m[2][3]<top-.15||m[2][3]>top+.35||[0,1].some(j=>m[j][3]<table.box[0][j]-.3||m[j][3]>table.box[1][j]+.3))continue;
   append(boxAt(footprint(T,s,m),m.slice(0,3).map(row=>row[3])),{k,s,e,begin:eventTime(e),end:intervals[i+1]?eventTime(intervals[i+1]):Infinity});
  }
 }
 return obstacles;
}
function representative(T,rt,s,indices,handTips,top,table){
 const period=s.end-s.start;
 const margin=Math.min(.18,period*.12),n=Math.max(8,Math.min(80,Math.ceil(period*8))),samples=[];
 for(let i=0;i<n;i++){
  const t=s.start+margin+(period-2*margin)*i/(n-1);
  const pair=indices.map((j,k)=>{const p=handTips[k].clone().applyMatrix4(rt.jointAt(s,t,j));return [p.x,-p.z,p.y];});
  // A feeding lift or a stroke outside the desk must not vote for the table setting.
  const outside=Math.max(...pair.map(p=>Math.hypot(...[0,1].map(j=>p[j]-clamp(p[j],table[0][j],table[1][j])))));
  const height=Math.max(...pair.map(p=>Math.abs(p[2]-top)));
  const cost=height+3*outside+.30*dist(pair[0],pair[1]);
  samples.push({pair,cost,t});
 }
 samples.sort((a,b)=>a.cost-b.cost);
 const low=samples.slice(0,Math.max(3,Math.ceil(n*.25)));
 const centre=[0,1].map(k=>[0,1,2].map(j=>median(low.map(f=>f.pair[k][j]))));
 const score=f=>f.pair.reduce((v,p,k)=>v+dist(p,centre[k])+Math.abs(p[2]-centre[k][2]),0);
 const observed=low.reduce((a,b)=>score(a)<=score(b)?a:b);
 return {pair:observed.pair,time:observed.t};
}
function overlaps(a,b){
 if([0,1].some(i=>a[1][i]+.003<=b[0][i]||a[0][i]-.003>=b[1][i]))return false;
 if(!a.shape||!b.shape)return true;
 const dx=a.xy[0]-b.xy[0],dy=a.xy[1]-b.xy[1];
 return axes.every(([x,y],i)=>{
  const delta=dx*x+dy*y,u=a.shape.axes[i],v=b.shape.axes[i];
  return u[1]+delta+.003>v[0]&&u[0]+delta-.003<v[1];
 });
}
function moveLanding(s,e,p){
 e.target=e.target.map((row,i)=>row.map((v,j)=>j===3&&i<2?p[i]:v));
 const next=s.events[s.events.indexOf(e)+1];
 if(next?.kind==='acquire')next.from=e.target.map(row=>row.slice());
}
// Each distinct authored branch gets a vote, irrespective of how many times it repeats.
// Centre the worst of the typical knife/fork projections across those branches.
function sharedWorkingPoint(strokes){
 const branches=new Map();
 for(const stroke of strokes){
  if(!branches.has(stroke.branch))branches.set(stroke.branch,[]);
  branches.get(stroke.branch).push(stroke.pair);
 }
 const tips=[];
 for(const pairs of branches.values())for(const k of [0,1])
  tips.push([0,1].map(i=>median(pairs.map(pair=>pair[k][i]))));
 const cost=p=>Math.max(...tips.map(q=>dist(p,q)));
 let best=tips[0],radius=cost(best);
 function consider(p){const r=cost(p);if(r<radius){best=p;radius=r;}}
 for(let i=0;i<tips.length;i++)for(let j=i+1;j<tips.length;j++){
  const a=tips[i],b=tips[j];consider([(a[0]+b[0])/2,(a[1]+b[1])/2]);
  for(const c of tips.slice(j+1)){
   const dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-a[0],ey=c[1]-a[1],den=2*(dx*ey-dy*ex);
   if(Math.abs(den)<1e-10)continue;
   const ab=dx*dx+dy*dy,ac=ex*ex+ey*ey;
   consider([a[0]+(ab*ey-ac*dy)/den,a[1]+(ac*dx-ab*ex)/den]);
  }
 }
 return best;
}
function nearEdgeAxis(hip,table){
 const edgeDistance=[0,1].map(i=>Math.abs(2*hip[i]-table[1][i]-table[0][i])/(table[1][i]-table[0][i]));
 return edgeDistance[0]>edgeDistance[1]?0:1;
}
function fitDish(T,g,table,obstacles,allowParking=false,choices=null){
 const m=g.release.target,old=xy(m),ext=footprint(T,g.spec,m),top=table.box[1];
 const goal=g.goal;
 const lo=goal.map((v,i)=>table.box[0][i]-ext[0][i]+.003);
 const hi=goal.map((v,i)=>top[i]-ext[1][i]-.003);
 // The diner-facing edge is recovered from the seated hip in the same runtime.
 const hip=g.hip,mid=top.map((v,i)=>(v+table.box[0][i])/2),axis=nearEdgeAxis(hip,table.box);
 if(hip[axis]>mid[axis])lo[axis]=Math.max(lo[axis],hi[axis]-.13);else hi[axis]=Math.min(hi[axis],lo[axis]+.13);
 const tangent=1-axis;lo[tangent]=Math.max(lo[tangent],hip[tangent]-.36);hi[tangent]=Math.min(hi[tangent],hip[tangent]+.36);
 let best=null,cost=Infinity;const alternatives=[];
 function test(p){
  if(p.some((v,i)=>v<lo[i]-1e-8||v>hi[i]+1e-8))return;
  const b=boxAt(ext,p);
  const blocked=obstacles.filter(o=>overlaps(b,o.b));
  const score=dist(p,choices?goal:(g.sharedSlot||goal))+.025*dist(p,old);
  if(blocked.length){
   if(allowParking&&blocked.every(o=>o.movable))alternatives.push({p,blocked,score:score+.012*blocked.length});
   return;
  }
  if(choices)choices.push({p,b,score});
  if(score<cost){best=p;cost=score;}
 }
 test(old);test((g.sharedSlot||goal).map((v,i)=>clamp(v,lo[i],hi[i])));
 const grid=choices ? .011 : .006;
 for(let x=lo[0];x<=hi[0]+grid;x+=grid)for(let y=lo[1];y<=hi[1]+grid;y+=grid)test([Math.min(x,hi[0]),Math.min(y,hi[1])]);
 return {best,goal,old,ext,clear:!!best,cost,alternatives:alternatives.sort((a,b)=>a.score-b.score)};
}
function fitServing(T,food,dish,r,centres){
 // Work in the vessel's own frame. Test the whole projected food hull against the actual rim.
 const target=new T.Matrix4().set(...r.target.flat()),inv=target.clone().invert();
 const carrier=new T.Matrix4().set(...dish.original.flat()),f=new T.Matrix4().set(...food.original.flat());
 f.elements[12]=carrier.elements[12];f.elements[13]=carrier.elements[13];
 const local=carrier.invert().multiply(f),points=convex(food.contactHull.map(p=>new T.Vector3(...p).applyMatrix4(local).toArray()));
 const rim=convex(dish.contactHull),centre=[0,1].map(i=>(Math.min(...points.map(p=>p[i]))+Math.max(...points.map(p=>p[i])))/2);
 const desired=[0,1].map(i=>median(centres.map(c=>new T.Vector3(c[0],c[1],target.elements[14]).applyMatrix4(inv).toArray()[i]))-centre[i]);
 // Erode the convex rim by the food silhouette. The nearest legal XY offset may run
 // along the rim even after a straight line from the plate centre first hits its edge.
 function feasible(margin){
  let poly=[[-.25,-.25],[.25,-.25],[.25,.25],[-.25,.25]];
  for(let i=0;i<rim.length&&poly.length;i++){
   const a=rim[i],b=rim[(i+1)%rim.length],len=dist(a,b);
   const nx=(a[1]-b[1])/len,ny=(b[0]-a[0])/len;
   const bound=nx*a[0]+ny*a[1]+margin-Math.min(...points.map(p=>nx*p[0]+ny*p[1]));
   const out=[];
   for(let j=0;j<poly.length;j++){
    const u=poly[j],v=poly[(j+1)%poly.length],du=u[0]*nx+u[1]*ny-bound,dv=v[0]*nx+v[1]*ny-bound;
    if(du>=0)out.push(u);
    if((du>=0)!==(dv>=0))out.push([u[0]+(v[0]-u[0])*du/(du-dv),u[1]+(v[1]-u[1])*du/(du-dv)]);
   }
   poly=out;
  }
  return poly;
 }
 let polygon=feasible(.002);
 if(!polygon.length){
  let lo=0,hi=.10;for(let i=0;i<14;i++){const v=(lo+hi)/2;if(feasible(-v).length)hi=v;else lo=v;}
  polygon=feasible(-hi-.00005);
 }
 let best=desired;
 if(polygon.length&&insideDistance(polygon,desired)<0){
  let score=Infinity;
  for(const [i,a] of polygon.entries()){
   const b=polygon[(i+1)%polygon.length],dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy;
   if(den<1e-18)continue;
   const u=clamp(((desired[0]-a[0])*dx+(desired[1]-a[1])*dy)/den,0,1),q=[a[0]+u*dx,a[1]+u*dy];
   if(dist(desired,q)<score){best=q;score=dist(desired,q);}
  }
 }
 const shape=food.contactHull.map(p=>new T.Vector3(...p).applyMatrix4(local).toArray());
 return {offset:[...best,0],centre,outline:points,shape,rim};

}
function solve(T,rt,motion,props,house,reverse,swap){
 const specs=Object.fromEntries(Object.entries(props).map(([k,n])=>[k,n.spec]));
 const result={rule:diningRule,workingSegments:0,settings:[],issues:[]};
 const cores=motion.segments.filter(s=>s.skill==='eat_with_utensil'&&s.file&&!s.hidden&&!s.privacy&&s.phaseLabel==='core');
 if(!cores.length)return result;
 const names=motion.bone_names.map(n=>n.split(':').at(-1)),indices=['LeftHand','RightHand'].map(n=>names.indexOf(n));
 const handTips=['fork','tableknife'].map((k,i)=>new T.Vector3(...(specs[k].workPoints?.[0]||tips[k])).applyMatrix4(new T.Matrix4().set(...specs[k][i?'H':'H_left'].flat())));
 const table=sceneTable(house),top=table.box[1][2],groups=new Map(),portions=new Map(),neighbours=new Map();
 for(const s of cores){
  result.workingSegments++;const at=(s.start+s.end)/2,vessel=s.graphNodeId?.split('.')[1]||s.workContact?.dish,spec=specs[vessel];
  const release=eventAt(spec,at),candidates=foods.filter(k=>{const e=eventAt(specs[k],at);return e?.kind==='contained'&&e.parent===vessel;});
  candidates.sort((a,b)=>eventTime(eventAt(specs[b],at))-eventTime(eventAt(specs[a],at)));
  const food=[s.state_before?.dishFoodByVessel?.[vessel],s.workContact?.food,...candidates].find(k=>candidates.includes(k));
  if(!food||!release?.target||release.support!=='dining:table'||s.state_before?.seat!=='dining:table'||s.handsBefore?.left!=='fork'||s.handsBefore?.right!=='tableknife'){
   result.issues.push({step:s.id,time:s.start,reason:'Missing occupied dining place, held utensils or plated portion'});continue;
  }
  const stroke=representative(T,rt,s,indices,handTips,top+.045,table.box);
  const hip=new T.Vector3().setFromMatrixPosition(rt.jointAt(s,stroke.time,names.indexOf('Hips')));
  if(!groups.has(release))groups.set(release,{release,spec,vessel,strokes:[],hip:[hip.x,-hip.z]});
  const g=groups.get(release),event=eventAt(specs[food],at);
  for(const key of candidates){
   const e=eventAt(specs[key],at);
   if(!neighbours.has(e))neighbours.set(e,{key,dish:spec,r:release,other:new Set()});
   for(const peer of candidates)if(peer!==key)neighbours.get(e).other.add(eventAt(specs[peer],at));
  }
  g.strokes.push({...stroke,step:s.id,food,event,branch:s.branch_id});
 }
 // Two courses can stay on the table at the same time. Allocate neighbouring slots together;
 // reserving the first course at the exact midpoint can otherwise exclude the second completely.
 const tables=[...groups.values()];
 for(const g of tables){
  const events=g.spec.events,idx=events.indexOf(g.release);
  g.until=events[idx+1]?eventTime(events[idx+1]):Infinity;
  g.goal=sharedWorkingPoint(g.strokes);
  g.originalXY=xy(g.release.target);g.sharedSlot=[...g.goal];g.ext=footprint(T,g.spec,g.release.target);
 }
 for(let pass=0;pass<3;pass++)for(let i=0;i<tables.length;i++)for(const b of tables.slice(i+1)){
  const a=tables[i];if(a.vessel===b.vessel||eventTime(a.release)>=b.until||eventTime(b.release)>=a.until)continue;
  const normal=nearEdgeAxis(a.hip,table.box),axis=1-normal;
  if(Math.abs(a.hip[normal]-b.hip[normal])>.45)continue;
  let leftFirst=a.goal[axis]<b.goal[axis];
  if(swap&&Math.abs(a.goal[axis]-b.goal[axis])<.16)leftFirst=!leftFirst;
  const [left,right]=leftFirst?[a,b]:[b,a];
  const gap=left.sharedSlot[axis]+left.ext[1][axis]+.007-(right.sharedSlot[axis]+right.ext[0][axis]);
  if(gap<=0)continue;
  left.sharedSlot[axis]-=gap/2;right.sharedSlot[axis]+=gap/2;
 }
 const locked=new Set(),parkingSources=new Map();
 function park(blocked,reserved,released,otherObstacles){
   const moves=[];
    for(const o of blocked){
     const a=o.owner,from=xy(a.e.target),orig=parkingSources.get(a.e)||from,ext=footprint(T,a.s,a.e.target);
     if(!otherObstacles.has(a.e))otherObstacles.set(a.e,tabletopObstacles(T,house,table,specs,a.k,a.begin,a.end));
     const taken=otherObstacles.get(a.e).filter(x=>!released.includes(x.owner?.e)&&!blocked.some(y=>y.owner.e===x.owner?.e)).map(x=>x.b);
     let selected=null,score=Infinity;
     const limit=['plate','bowl'].includes(a.k)?.205:.15;
     for(let x=-limit;x<=limit;x+=.012)for(let y=-limit;y<=limit;y+=.012){
      const delta=Math.hypot(x,y);if(delta>limit||delta>=score)continue;
      const q=[orig[0]+x,orig[1]+y],b=boxAt(ext,q);
      if([0,1].some(i=>b[0][i]<table.box[0][i]+.003||b[1][i]>table.box[1][i]-.003))continue;
      if(reserved.some(ob=>overlaps(b,ob))||taken.some(ob=>overlaps(b,ob))||moves.some(ob=>a.begin<ob.a.end&&ob.a.begin<a.end&&overlaps(b,ob.b)))continue;
      selected={a,q,b,delta,from:orig};score=delta;
     }
     if(!selected)break;
     moves.push(selected);
    }
    return moves.length===blocked.length?moves:null;
 }
 for(const g of (reverse?[...tables].reverse():tables)){
  const r=g.release,events=g.spec.events,next=events[events.indexOf(r)+1],end=next?eventTime(next):Infinity;
  const obstacles=tabletopObstacles(T,house,table,specs,g.vessel,eventTime(r),end);
  for(const o of obstacles){
   const a=o.owner;
   o.movable=a?.e.kind==='release'&&a.e.support==='dining:table'&&!locked.has(a.e)&&['tableknife','fork','spoon','plate','bowl','water','coffee'].includes(a.k);
  }
  const fit=fitDish(T,g,table,obstacles,true),parking=[];
  // Reserve the meal before parking spare tableware. Only move an existing release;
  // preserve its timestamp, its next acquisition and the other settings it overlaps in time.
  if(fit.cost>.10||!fit.clear){
   const seen=new Set(),otherObstacles=new Map();
   for(const c of fit.alternatives){
    if(c.score+.012>=fit.cost)break;
    const cell=c.p.map(x=>Math.round(x/.018)).join(',');
    if(seen.has(cell))continue;seen.add(cell);
    const moves=park(c.blocked,[boxAt(fit.ext,c.p)],[r],otherObstacles);
    if(!moves)continue;
    const cost=c.score+.15*moves.reduce((v,ob)=>v+ob.delta,0);
    if(cost>=fit.cost)continue;
    fit.cost=cost;fit.clear=true;fit.best=c.p;parking.splice(0,parking.length,...moves);
   }
  }
  for(const m of parking){parkingSources.set(m.a.e,m.from);moveLanding(m.a.s,m.a.e,m.q);}
  const p=fit.best||fit.old;
  if(!fit.clear)result.issues.push({step:r.step,time:r.start,reason:'No clear supported dining setting in front of the occupied seat'});
  if(fit.clear){moveLanding(g.spec,r,p);locked.add(r);}
  const entry={step:r.step,vessel:g.vessel,old:g.originalXY,placed:p,goal:fit.goal,clear:fit.clear,strokes:g.strokes.length,parked:parking.map(m=>({object:m.a.k,step:m.a.e.step,metres:m.delta})),
   sampleTime:g.strokes[0].time,fromCentreM:dist(g.originalXY,fit.goal),toCentreM:dist(p,fit.goal),portions:[],branches:[...new Set(g.strokes.map(s=>s.branch))]};
  for(const s of g.strokes){
   if(!portions.has(s.event))portions.set(s.event,[]);
   portions.get(s.event).push({entry,r,dish:g.spec,stroke:s});
  }
  g.entry=entry;entry.samples=g.strokes.map(s=>({step:s.step,time:s.time,food:s.food}));result.settings.push(entry);
 }
 // A greedy priority cannot divide a tight place setting between two simultaneously
 // resting courses. Compare valid pairs and improve the more displaced course first.
 for(let i=0;i<tables.length;i++)for(const b of tables.slice(i+1)){
  const a=tables[i];
  if(a.vessel===b.vessel||eventTime(a.release)>=b.until||eventTime(b.release)>=a.until)continue;
  const choices=[a,b].map((g,j)=>{
   const others=tabletopObstacles(T,house,table,specs,g.vessel,eventTime(g.release),g.until).filter(o=>o.owner?.e!==[b,a][j].release);
   const list=[];fitDish(T,g,table,others,false,list);return list.sort((u,v)=>u.score-v.score);
  });
  function cost(x,y){return Math.max(x,y)+.35*(x+y);}
  let best=null,limit=cost(dist(xy(a.release.target),a.goal),dist(xy(b.release.target),b.goal));
  for(const x of choices[0]){
   if(x.score>limit)break;
   for(const y of choices[1]){
    const penalty=cost(x.score,y.score);if(penalty>=limit)break;
    if(!overlaps(x.b,y.b)){limit=penalty;best=[x.p,y.p];break;}
   }
  }
  let jointParking=[];
  if(limit>.18){
   const obs=[a,b].map((g,j)=>tabletopObstacles(T,house,table,specs,g.vessel,eventTime(g.release),g.until).filter(o=>o.owner?.e!==[b,a][j].release));
   const candidates=[a,b].map((g,j)=>{
    const list=[],fixed=obs[j].filter(o=>!o.owner||o.owner.e.kind!=='release'||o.owner.e.support!=='dining:table'||!['fork','tableknife','spoon','water','coffee'].includes(o.owner.k));
    fitDish(T,g,table,fixed,false,list);return list.sort((x,y)=>x.score-y.score);
   });
   const trials=[];
   for(const x of candidates[0]){
    if(x.score>=limit)break;
    for(const y of candidates[1]){
     const effort=cost(x.score,y.score);
     if(effort>=limit)break;
     if(!overlaps(x.b,y.b))trials.push({x,y,effort});
    }
   }
   const cache=new Map(),seen=new Set();
   for(const t of trials.sort((u,v)=>u.effort-v.effort)){
    if(t.effort>=limit)break;
    const key=[...t.x.p,...t.y.p].map(v=>Math.round(v/.025)).join(',');
    if(seen.has(key))continue;seen.add(key);
    const conflicts=[...new Map(obs.flatMap((items,j)=>items.filter(o=>overlaps(o.b,[t.x,t.y][j].b)).map(o=>[o.owner.e,o]))).values()];
    const moves=park(conflicts,[t.x.b,t.y.b],[a.release,b.release],cache);
    if(!moves)continue;
    const score=t.effort+.15*moves.reduce((v,u)=>v+u.delta,0);
    if(score<limit){limit=score;best=[t.x.p,t.y.p];jointParking=moves;}
   }
  }
  for(const m of jointParking){
   parkingSources.set(m.a.e,m.from);moveLanding(m.a.s,m.a.e,m.q);
   a.entry.parked.push({object:m.a.k,step:m.a.e.step,metres:m.delta});
  }
  if(best)for(const [j,g] of [a,b].entries()){
   moveLanding(g.spec,g.release,best[j]);g.entry.placed=best[j];g.entry.toCentreM=dist(g.goal,best[j]);g.entry.clear=true;
  }
 }
 const fits=new Map();
 for(const [event,rows] of portions){
  const first=rows[0],food=specs[first.stroke.food];
  // A portion stays fixed relative to the same dish even when carried to a different table setting.
  const ref=new T.Matrix4().set(...first.r.target.flat());
  const localStrokes=rows.map(({r,stroke:s})=>{
   const inverse=new T.Matrix4().set(...r.target.flat()).invert();
   return {branch:s.branch,pair:s.pair.map(p=>new T.Vector3(p[0],p[1],r.target[2][3]).applyMatrix4(inverse).applyMatrix4(ref).toArray())};
  });
  const fit=fitServing(T,food,first.dish,first.r,[sharedWorkingPoint(localStrokes)]);
  fits.set(event,fit);
 }
 for(const [event,n] of neighbours)if(!fits.has(event)){
  fits.set(event,fitServing(T,specs[n.key],n.dish,n.r,[xy(n.r.target)]));
 }
 // Preserve other recorded foods that are still contained in the same vessel. Lay their silhouettes
 // side by side when the physical rim permits it. Never shrink the food to manufacture a fit.
 for(const [event,n] of neighbours)for(const peer of n.other){
  if(eventTime(event)>eventTime(peer))continue;
  const a=fits.get(event),b=fits.get(peer),rim=convex(n.dish.contactHull);
  const shifted=(f,v)=>f.outline.map(p=>[p[0]+v[0],p[1]+v[1]]);
  function apart(pa,pb){
   return [pa,pb].some((h,k)=>h.some((u,i)=>{
    const v=h[(i+1)%h.length],length=dist(u,v);
    return (k?pa:pb).every(p=>cross(u,v,p)<=-.001*length);
   }));
  }
  if(apart(shifted(a,a.offset),shifted(b,b.offset)))continue;
  function options(f,tolerance){
   const opts=[];
   for(let x=-.09;x<=.09;x+=.006)for(let y=-.09;y<=.09;y+=.006){
    const off=[x,y,0],poly=shifted(f,off);
    if(poly.every(p=>insideDistance(rim,p)>=-tolerance))opts.push({off,poly,d:dist(off,f.offset)});
   }
   return opts.sort((u,v)=>u.d-v.d);
  }
  let best=null;
  for(const tolerance of [.0001,.003,.006,.009,.012]){
   const left=options(a,tolerance),right=options(b,tolerance);let score=Infinity;
   for(const u of left){if(u.d>score)break;for(const v of right){if(u.d+v.d>=score)break;
    if(apart(u.poly,v.poly)){best=[u,v];score=u.d+v.d;break;}
   }}
   if(best)break;
  }
  if(best){a.offset=best[0].off;b.offset=best[1].off;}
  else result.issues.push({step:n.r.step,time:n.r.start,reason:'Two intact portions share one vessel without separate supported footprints',foods:[n.key,neighbours.get(peer).key]});
 }
 const oldOffsets=new Map();
 for(const [event,f] of fits){
  oldOffsets.set(event,event.servingOffsetLocal||[0,0,0]);
  const profile=dishInteriors[event.parent],h=specs[event.parent].size[2],base=Math.min(...f.shape.map(p=>p[2]));
  // Use the upper surface of the real plate or bowl underneath the actual fruit/bread.
  // Each underside vertex contributes a required support height. Keep the highest one.
  const fallback=-h/2+h*(event.parent==='plate'?.88:.3)+.001;
  let required=-Infinity;
  for(const p of f.shape){
   const ix=Math.round((p[0]+f.offset[0]-profile.origin[0])/profile.step),iy=Math.round((p[1]+f.offset[1]-profile.origin[1])/profile.step);
   if(ix<0||ix>=profile.width||iy<0||iy>=profile.height)continue;
   const height=profile.levels[iy*profile.width+ix];if(height==null)continue;
   required=Math.max(required,height*profile.heightUnitM-(p[2]-base));
  }
  if(Number.isFinite(required))f.offset[2]=required+.0007-fallback;
  f.overhang=Math.max(0,...f.outline.map(p=>-insideDistance(f.rim,[p[0]+f.offset[0],p[1]+f.offset[1]])));
  event.servingOffsetLocal=f.offset;
 }
 for(const [event,n] of neighbours){
  const food=specs[n.key],next=food.events[food.events.indexOf(event)+1];
  if(next?.kind==='acquire'){
   rt.sample(eventTime(next)-.00001);
   const f=props[n.key].current;
   if(f)next.from=Array.from({length:4},(_,i)=>Array.from({length:4},(_,j)=>f.elements[j*4+i]));
  }
 }
 for(const [event,rows] of portions){
  const first=rows[0],fit=fits.get(event),old=oldOffsets.get(event);
  for(const entry of new Set(rows.map(row=>row.entry))){
   const group=rows.filter(row=>row.entry===entry),target=new T.Matrix4().set(...group[0].r.target.flat());
   const before=new T.Vector3(old[0]+fit.centre[0],old[1]+fit.centre[1],0).applyMatrix4(target).toArray();
   before[0]+=entry.old[0]-entry.placed[0];before[1]+=entry.old[1]-entry.placed[1];
   const after=new T.Vector3(fit.offset[0]+fit.centre[0],fit.offset[1]+fit.centre[1],0).applyMatrix4(target).toArray();
   const midpoints=group.map(({stroke:s})=>[0,1].map(i=>(s.pair[0][i]+s.pair[1][i])/2));
   const beforeTarget=target.clone();beforeTarget.elements[12]+=entry.old[0]-entry.placed[0];beforeTarget.elements[13]+=entry.old[1]-entry.placed[1];
   const oldOutline=convex(fit.outline.map(p=>new T.Vector3(p[0]+old[0],p[1]+old[1],0).applyMatrix4(beforeTarget).toArray()));
   const outline=convex(fit.outline.map(p=>new T.Vector3(p[0]+fit.offset[0],p[1]+fit.offset[1],0).applyMatrix4(target).toArray()));
   const pairedGaps=group.map(({stroke:s})=>Math.max(...s.pair.map(p=>outsideGap(outline,p))));
   const byBranch=[...new Set(group.map(row=>row.stroke.branch))].map(id=>{
    const part=group.filter(r=>r.stroke.branch===id),gap=poly=>median(part.map(({stroke:s})=>Math.max(...s.pair.map(p=>outsideGap(poly,p)))));
    return {id,count:part.length,beforeM:gap(oldOutline),afterM:gap(outline)};
   });
   const edges=group.flatMap(({stroke:s})=>s.pair.map(p=>p[2]-top));
   entry.portions.push({food:first.stroke.food,strokes:group.length,midpointBeforeM:median(midpoints.map(p=>dist(p,before))),
    midpointAfterM:median(midpoints.map(p=>dist(p,after))),offsetLocal:fit.offset,workingPairFoodGapM:median(pairedGaps),byBranch,overhangM:fit.overhang,medianToolAboveTableM:median(edges)});
  }
 }
 for(const g of tables){
  const ob=tabletopObstacles(T,house,table,specs,g.vessel,eventTime(g.release),g.until);
  const b=boxAt(g.ext,g.entry.placed);
  if(ob.some(o=>overlaps(b,o.b))||[0,1].some(i=>b[0][i]<table.box[0][i]||b[1][i]>table.box[1][i])){
   g.entry.clear=false;
   if(!result.issues.some(x=>x.step===g.release.step))result.issues.push({step:g.release.step,time:g.release.start,reason:'Final tableware footprint conflicts with another resting item or the table edge'});
  }
 }
 return result;
}

// Releases, pickup origins and contained offsets are replaced rather than mutated. Try both
// setting orders only for crowded meals, using exactly the same source timelines on each pass.
const applied=new WeakMap();
export function fitDiningPlaces(T,rt,motion,props,house){
 if(applied.has(motion))return applied.get(motion);
 const events=Object.values(props).flatMap(n=>n.spec.events);
 const fields=['target','from','servingOffsetLocal'];
 const capture=()=>events.map(e=>fields.map(k=>e[k]));
 function restore(values){events.forEach((e,i)=>fields.forEach((k,j)=>{
  if(values[i][j]!==undefined)e[k]=values[i][j];else delete e[k];
 }));}
 function score(r){
  const gaps=r.settings.flatMap(s=>s.portions.map(p=>p.midpointAfterM));
  return r.issues.length*1000+gaps.filter(x=>x>.15).length+Math.max(0,...gaps)+
   gaps.reduce((a,v)=>a+Math.max(0,v-.09),0)/Math.max(1,gaps.length);
 }
 const initial=capture();let best=solve(T,rt,motion,props,house,false,false),bestScore=score(best);
 if(bestScore>=1){
  let saved=capture();
  for(const [reverse,swap] of [[true,false],[false,true],[true,true]]){
   restore(initial);const trial=solve(T,rt,motion,props,house,reverse,swap),value=score(trial);
   if(value<bestScore){best=trial;bestScore=value;saved=capture();}
  }
  restore(saved);
 }
 best.settings.sort((a,b)=>a.sampleTime-b.sampleTime);applied.set(motion,best);return best;
}
