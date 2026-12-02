export function rebindWakeRest(plan,motion){
  const byId=new Map(motion.segments.map(s=>[s.id,s]));
  for(const [id,b] of Object.entries(plan.bindings)){
    if(b.start>=motion.wakeRevision.start && b.start<motion.wakeRevision.end){delete plan.bindings[id];continue;}
    const s=byId.get(id);if(!s?.naturalPause)throw Error('Missing retained rest '+id);
    b.start=s.start;b.end=s.end;
    const donor=byId.get(b.donor);
    if(!donor?.file||donor.branch_id!==b.source||donor.phaseLabel!=='core'){
      const same=motion.segments.find(x=>x.file&&x.phaseLabel==='core'&&x.branch_id===b.source);
      if(!same)throw Error('Missing retained rest branch '+b.source);
      b.donor=same.id;
    }
  }
}
