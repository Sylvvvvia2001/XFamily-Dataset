// Apply the registered House v102 work pose before the renderer caches any transforms.
// Historical routes retain their clocks, pivots, room crossings and far endpoints.
function travelled(points) {
  const lengths=[0];
  for(let i=1;i<points.length;i++)
    lengths.push(lengths[i-1]+Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]));
  return lengths;
}
const smooth=x=>x*x*(3-2*x);
function reshapeRoute(s, side, delta) {
  const r=s.routePlan, old=r.waypoints, prior=travelled(old), length=prior.at(-1);
  if(length<1e-6) return false;
  const near=side==='start'?0:old.length-1;
  // Only deform the part wholly inside the prep aisle. Keep the heading tangent
  // on both ends so native pivots still meet their incoming and outgoing walks.
  let reach=0;
  for(let k=near;k>=0&&k<old.length;k+=side==='start'?1:-1){
    const [x,y]=old[k];if(x< -11.52||x> -10.44||y< -2.35||y> -.83)break;
    reach=Math.abs(prior[k]-prior[near]);if(reach>=.85)break;
  }
  if(reach<.001)return false;
  const points=old.map(([x,y],i)=>{
    const u=Math.max(0,1-Math.abs(prior[i]-prior[near])/reach),w=smooth(u);
    return [x+delta[0]*w,y+delta[1]*w];
  });
  const dist=travelled(points),total=dist.at(-1);
  function along(d) {
    if(d<=0)return 0;if(d>=length)return total;
    let i=1;while(i<prior.length-1 && prior[i]<d)i++;
    return dist[i-1]+(dist[i]-dist[i-1])*(d-prior[i-1])/Math.max(1e-9,prior[i]-prior[i-1]);
  }
  const headings=r.headings?.map((h,i)=>{
    const a=Math.max(0,i-1),b=Math.min(old.length-1,i+1);
    if(i===0||i===old.length-1)return h;
    const tangent=pts=>Math.atan2(pts[b][1]-pts[a][1],pts[b][0]-pts[a][0]);
    const d=tangent(points)-tangent(old);return h+Math.atan2(Math.sin(d),Math.cos(d));
  });
  if(headings)r.headings=headings;
  for(const p of r.phases||[]){p.d0=along(p.d0);p.d1=along(p.d1);}
  if(r.distanceFractions)r.distanceFractions=r.distanceFractions.map(q=>along(q*length)/total);
  r.waypoints=points;r.distance_m=total;r.mean_speed_m_s=total/(s.end-s.start);
  const key=side==='start'?'routeStartRoot':'routeEndRoot';
  s[key]=s[key].map((n,i)=>n+(delta[i]||0));
  r.foodStanceEndpoint=side;return true;
}
export function bindPrepareFood(motion, spec) {
  const segments=motion.segments, report={episodes:0,segments:0,routes:0,alreadyRouted:0,issues:[]};
  const prep=s=>s?.skill==='prepare_food'&&!!s.file&&!s.hidden;
  for(let i=0;i<segments.length;){
    if(!prep(segments[i])){i++;continue;}
    const first=i;while(i<segments.length&&prep(segments[i]))i++;
    const phases=segments.slice(first,i);
    if(phases.some(s=>spec.source[s.phaseLabel]?.branch!==s.branch_id || !s.file.endsWith(spec.source[s.phaseLabel].file))){
      report.issues.push({step:phases[0].id,reason:'Uncalibrated prepare-food source'});continue;
    }
    report.episodes+=phases.filter(s=>s.phaseLabel==='entry').length;report.segments+=phases.length;
    const origin=phases[0].anchor,target=spec.actorMatrix;
    const delta=[target[0][3]-origin[0][3],target[1][3]-origin[1][3]];
    for(const s of phases){
      s.anchor=target.map(r=>r.slice());s.preserveSourceUpper=true;s.foodStanceRevision=spec.id;
    }
    if(Math.hypot(...delta)<1e-6){report.alreadyRouted++;continue;}
    function connect(index,side,direction){
      while(index>=0&&index<segments.length){
        const s=segments[index];
        if(s.routePlan){
          if(reshapeRoute(s,side,delta))report.routes++;
          else report.issues.push({step:s.id,reason:'No continuous near-worktop route section'});
          return;
        }
        // A stationary pause inherits the same planted point until departure.
        if(!(s.naturalPause||s.skill==='idle_stand')||!s.anchor)return;
        s.anchor=s.anchor.map((row,j)=>row.map((v,k)=>v+(k===3?(delta[j]||0):0)));
        index+=direction;
      }
    }
    connect(first-1,'end',-1);connect(i,'start',1);
  }
  return report;
}
