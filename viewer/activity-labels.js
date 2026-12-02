// Display labels are separate from source activity categories used by privacy/routing.
export async function loadActivityLabels(participant,date){
 const url=new URL('../activity-labels/'+participant+'/'+date+'.json.gz?v=rendered-1',import.meta.url);
 const r=await fetch(url,{cache:'no-cache'});
 if(!r.ok)throw Error('Aligned activity labels unavailable for '+participant+' '+date);
 const doc=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
 if(doc.schema!=='rendered-activity-labels.1'||doc.participant!==participant||doc.date!==date)throw Error('Activity label revision mismatch');
 return doc;
}
