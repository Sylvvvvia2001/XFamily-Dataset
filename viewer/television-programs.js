// The device log supplies power and media commands. The simulation clock supplies frame time.
const programmes = ['football','news','drama','cartoon','film'];
const tvId = 'dev_living_room_smart_tv_01';
const mediaRoot = new URL('../media/screen/', import.meta.url);

function programmeFor(url, index) {
  const names = [['football',/football|soccer|sport/i],['news',/news|broadcast/i],['cartoon',/cartoon|animation/i],
    ['drama',/drama|series/i],['film',/film|movie/i]];
  return names.find(([,pattern]) => pattern.test(url))?.[0] || programmes[index % programmes.length];
}

export function gameIntervals(timeline, segments, rooms) {
  const matches=room=>rooms.includes(room);
  const clips=(segments||[]).filter(s=>s.skill==='play_game'&&matches(s.room)).map(s=>[s.start,s.end]);
  const activities=(timeline.activities||[]).filter(a=>a.l2==='gaming'&&matches(a.room)).map(a=>[a.t0,a.t1]);
  const merged=[];
  for(const [start,end] of [...activities,...clips].sort((a,b)=>a[0]-b[0])){
    const previous=merged.at(-1);
    if(previous && start<=previous.end+.1)previous.end=Math.max(previous.end,end);
    else merged.push({start,end});
  }
  return time=>merged.find(i=>i.start<=time&&time<i.end);
}

export function televisionClock(timeline, segments=[]) {
  const gamingAt=gameIntervals(timeline,segments,['living','living_room']);
  const state = {...timeline.devices?.find(d=>d.id===tvId)?.initial};
  let at = timeline.startSeconds ?? 0, elapsed = 0;
  const day = Date.parse(timeline.date || '') || 0;
  let index = Math.floor(day / 86400000) + Number((timeline.participant || 'S01').slice(1));
  const spans = [];
  const on = () => state.is_on?.value === true;
  const running = () => on() && state.playback_state?.value === 'playing';
  const channel = () => state.media_url?.value || '';
  function save() {
    spans.push({at, elapsed, running:running(), on:on(), channel:channel(), programme:programmeFor(channel(),index)});
  }
  save();
  for (const event of timeline.events || []) {
    const changes = event.changes.filter(c=>c.deviceId===tvId);
    if (!changes.length) continue;
    const previous=channel(), wasOn=on();
    if (running()) elapsed+=Math.max(0,event.t-at);
    at=event.t;
    for(const c of changes) Object.assign(state,c.values);
    if (on() && (!wasOn || channel()!==previous)) {index++; elapsed=0;}
    save();
  }
  return (time,states,active) => {
    let lo=0,hi=spans.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(spans[mid].at<=time)lo=mid+1;else hi=mid;}
    const span=spans[Math.max(0,lo-1)], st=states[tvId];
    const clock=span.elapsed+(span.running?Math.max(0,time-span.at):0);
    const activity=gamingAt(time);
    const game=activity || (active?.skill==='play_game'&&['living','living_room'].includes(active.room));
    if (st?.is_on?.value!==true) return {programme:'off',clock:0,running:false};
    if (game || /\/game\//.test(span.channel)) {
      return {programme:'game',clock:activity?time-activity.start:(game?time-active.start:clock),running:Boolean(game)||span.running};
    }
    if (st.playback_state?.value==='idle') return {programme:'standby',clock:0,running:false};
    return {programme:span.programme,clock,running:span.running};
  };
}

// Keep one decoder per active display. Pause, day-clock seeks and accelerated playback
// all resolve to the same frame in the minute-long excerpt.
export function createRecordedFeed(ctx, texture, invalidate) {
  let video=null, name=null, target=0, running=false, rate=1, frameHandle=0;
  const diagnostics={programme:null,decoded:0,error:null};
  function paint(source) {
    ctx.drawImage(source,0,0,ctx.canvas.width,ctx.canvas.height);
    texture.needsUpdate=true; invalidate();
  }
  function stop() {
    if(video){
      const old=video;video=null;
      if(frameHandle)old.cancelVideoFrameCallback?.(frameHandle);
      old.pause();old.removeAttribute('src');old.load();
    }
    frameHandle=0;name=null;diagnostics.programme=null;
  }
  function align() {
    if(!video || video.readyState<1 || !Number.isFinite(video.duration) || !video.duration) return;
    const seconds=((target%video.duration)+video.duration)%video.duration;
    const live=running && rate<=5;
    if(!live) video.pause();
    if(!video.seeking && Math.abs(video.currentTime-seconds)>(live?.28:.045)) video.currentTime=seconds;
    if(live){
      if(video.playbackRate!==rate)video.playbackRate=rate;
      if(video.paused)video.play().catch(()=>{});
    }
  }
  function sync(id, seconds, play, speed) {
    target=seconds;running=play;rate=speed;
    if(name!==id) {
      stop();
      name=id;diagnostics.programme=id;diagnostics.decoded=0;diagnostics.error=null;
      const el=document.createElement('video'); video=el;
      el.muted=true;el.defaultMuted=true;el.playsInline=true;el.loop=true;el.preload='auto';
      const poster=new Image();
      poster.onload=()=>{if(video===el && !diagnostics.decoded)paint(poster);};
      poster.src=new URL(id+'.jpg',mediaRoot).href;
      const display=()=>{
        if(video!==el||el.readyState<2)return;
        paint(el);diagnostics.decoded++;diagnostics.mediaTime=el.currentTime;
      };
      el.onloadedmetadata=()=>{if(video===el)align();};
      el.onloadeddata=()=>{if(video===el){align();if(!el.seeking)display();}};
      el.onseeked=()=>{if(video===el){display();if(!running)align();}};
      if(el.requestVideoFrameCallback) {
        const frame=()=>{if(video!==el)return;display();frameHandle=el.requestVideoFrameCallback(frame);};
        frameHandle=el.requestVideoFrameCallback(frame);
      }else el.ontimeupdate=display;
      el.onerror=()=>{if(video===el)diagnostics.error=el.error?.message||'Media could not be decoded';};
      el.src=new URL(id+'.mp4',mediaRoot).href;
    }
    align();
  }
  return {sync,stop,diagnostics};
}

export function createTelevision(T,scene,timeline,invalidate,segments) {
  scene.updateMatrixWorld(true);
  const box=new T.Box3();
  scene.traverse(o=>{if(o.userData.source_object==='TV_98in_OffScreen')box.union(new T.Box3().setFromObject(o));});
  if(box.isEmpty())throw Error('The House television LCD could not be located');
  const size=box.getSize(new T.Vector3()),centre=box.getCenter(new T.Vector3());
  const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
  const ctx=canvas.getContext('2d'),map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  const screen=new T.Mesh(new T.PlaneGeometry(size.x,size.y),new T.MeshBasicMaterial({map,toneMapped:false}));
  screen.name='LivingRoomTelevisionPicture';screen.rotation.y=Math.PI;screen.position.set(centre.x,centre.y,box.min.z-.0008);
  scene.add(screen);
  const clock=televisionClock(timeline,segments),feed=createRecordedFeed(ctx,map,invalidate);
  return {screen,feed,update(time,states,active,play,speed){
    const p=clock(time,states,active);
    const previous=screen.userData.programme;screen.userData.programme=p.programme;
    screen.visible=p.programme!=='off';
    if(p.programme==='off'||p.programme==='standby'){
      if(previous!==p.programme){feed.stop();ctx.fillStyle='#0b1015';ctx.fillRect(0,0,640,360);map.needsUpdate=true;}
    }else feed.sync(p.programme,p.clock,play&&p.running,speed);
  }};
}
