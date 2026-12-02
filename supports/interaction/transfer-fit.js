// All coordinates and event matrices use Blender metres. Day and source guards precede mutation.
export function applyTransferFit(motion,props,patch,day) {
 if(patch.version!==1||patch.day!==day||patch.plan!==motion.sourcePlanSha256)throw Error('Transfer corrections do not match this scene');
 const segments=new Map(motion.segments.map(s=>[s.id,s]));
 for(const detour of patch.detours||[])applyTransferDetour(segments,detour);
 for(const window of patch.carryWindows||[])applyCarryWindow(segments,window);
 for(const b of patch.carryBlends||[]){const s=segments.get(b.step);if(s?.start!==b.start||s.blend_seconds)throw Error('Stale carried transition '+b.step);s.blend_seconds=b.seconds;}

 for(const row of patch.stances){
  const s=segments.get(row.step),a=segments.get(row.approach),b=segments.get(row.departure);
  const group=(row.group||[row.step]).map(id=>segments.get(id));
  if(!s||!group.includes(s)||group.some((v,i)=>!v||(i&&Math.abs(group[i-1].end-v.start)>.002))||!a?.routePlan||!b?.routePlan||Math.abs(a.end-group[0].start)>.002||Math.abs(b.start-group.at(-1).end)>.002)throw Error('Stale approach to '+row.step);
  for(const v of group)v.transferStance=row.shift;a.transferDepartureEnd={delta:row.shift,span:row.spans[0]};b.transferApproachStart={delta:row.shift,span:row.spans[1]};
 }
 for(const item of patch.initial||[]){const spec=props[item.key]?.spec;if(!spec||spec.semanticInitial?.support!==item.support||spec.events[0]?.step!==item.step)throw Error('Stale initial object placement');spec.initial=item.matrix;}
 for(const h of patch.headings||[]){const s=segments.get(h.step);if(!s?.routePlan||s.start!==h.start)throw Error('Stale carried tool turn');s.toolHandoff=h;}
 for(const q of patch.events){
  const e=props[q.key]?.spec.events[q.index];
  if(!e||e.step!==q.step||e.kind!==q.kind||Math.abs(e.start-q.sourceStart)>.00001)throw Error('Stale transfer '+q.step);
  Object.assign(e,q.set);
 }
 return {stances:patch.stances.length,events:patch.events.length,checks:patch.checks};
}
export function translateTransferRoot(s,p,progress){
 if(s.transferStance){p.x+=s.transferStance[0];p.z-=s.transferStance[1];return;}
 if(!s.transferApproachStart&&!s.transferDepartureEnd)return;
 const length=s._distance.at(-1);
 for(const [piece,d] of [[s.transferApproachStart,progress*length],[s.transferDepartureEnd,(1-progress)*length]]){
  if(!piece||d>=piece.span)continue;
  const u=1-Math.max(0,d)/piece.span,w=u*u*(3-2*u);p.x+=piece.delta[0]*w;p.z-=piece.delta[1]*w;
 }
}

export function applyCarryWindow(segments,window){
 const pieces=window.source.map(([id,start,end])=>{
  const s=segments.get(id);
  if(!s?.pairedGuitar||s.start!==start||s.end!==end||s.logIds?.length||s.plannedDeviceCueMs!=null)throw Error('Stale guitar sequence '+id);
  return s;
 });
 const cuts=window.cuts;
 if(cuts[0]!==pieces[0].start||cuts.at(-1)!==pieces.at(-1).end||pieces.some(z=>z.activityId!==pieces[0].activityId))throw Error('Guitar window crosses activities');
 for(const [i,s] of pieces.entries()){
  s.start=cuts[i];s.end=cuts[i+1];
  if(!s.pairedGuitar.repeat)s.pairedGuitar.epoch=s.start;
  s.clock_start=new Date(Math.round(s.start*1000)).toISOString().slice(11,23);
 }
}

// The fixed support may require a different heading and a new pair of complete native walks.
export function applyTransferDetour(segments,candidate){
 const {pivot,delta,angle}=candidate,cs=Math.cos(angle),sn=Math.sin(angle);
 const tx=pivot[0]+delta[0]-cs*pivot[0]+sn*pivot[1],ty=pivot[1]+delta[1]-sn*pivot[0]-cs*pivot[1];
 for(const id of candidate.group){
  const s=segments.get(id);if(!s?._matrix||s.routePlan||s._seat||s.logIds?.length)throw Error('Stale reach station '+id);
  const rotation=s._matrix.clone().makeRotationY(angle);
  s._rotation.premultiply(s._rotation.clone().setFromRotationMatrix(rotation));
  rotation.elements[12]=tx;rotation.elements[14]=-ty;s._matrix.premultiply(rotation);
 }
 for(const leg of candidate.routes){
  const s=segments.get(leg.step),r=leg.plan;
  if(!s?._route||s.start!==r.start||s.end!==r.end||s.routePlan.screen?.crossings?.length||s.logIds?.length)throw Error('Stale reach route '+leg.step);
  const vec=s._route[0];s.routePlan=r;s.routeStartRoot=leg.from;s.routeEndRoot=leg.to;
  s._route=r.waypoints.map(([x,y])=>vec.clone().set(x,y));s._distance=[0];
  for(let i=1;i<s._route.length;i++)s._distance.push(s._distance.at(-1)+s._route[i-1].distanceTo(s._route[i]));
 }
}
