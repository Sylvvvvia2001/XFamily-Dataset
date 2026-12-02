// Numeric camera output, independent of the display's tone mapping and pixel ratio.
import * as THREE from 'three/webgpu';
import {Fn, materialColor, materialOpacity, normalViewGeometry, positionView, vec4} from 'three/tsl';

export const format = {
  schema: 'xfamily.camera-geometry.v1', width: 1280, height: 960, fps: 15,
  world: 'Three.js world, meters, Y up', matrices: 'row-major',
  pixelCoordinates: 'top-left pixel edge (the first pixel center is 0.5,0.5)',
  depth: 'PNG uint16, optical-axis depth in millimeters; zero is invalid; values beyond 65535 mm are invalid',
  surface_normals: 'PNG RGB8; normalize(2*RGB/255-1); camera graphics axes +X right, +Y up, +Z toward camera; (0,0,0) invalid',
  surfaces: 'Mesh geometry normals, interpolated over smooth faces, no normal maps. Ignore transmission >= 0.5 and alpha < 0.5 on blended surfaces. Masked materials use their alpha cutoff. Mirrors and screens measure their physical surface.',
  time: 'Seconds from midnight on the indicated local recording date. Fixed-rate exports use source_frame / 15. No lens distortion.'
};
const width = format.width, height = format.height;
const table = Uint32Array.from({length:256}, (_,i) => {
  for(let j=0;j<8;j++) i=(i>>>1)^((i&1)?0xedb88320:0);
  return i>>>0;
});
const utf = new TextEncoder();
function crc(data) {
  let c=0xffffffff;
  for(const b of data)c=table[(c^b)&255]^(c>>>8);
  return (c^0xffffffff)>>>0;
}
function join(parts) {
  const result=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));
  let offset=0;
  for(const p of parts){result.set(p,offset);offset+=p.length;}
  return result;
}
const u32 = n=>Uint8Array.of(n>>>24,n>>>16,n>>>8,n);
function chunk(name,data) {
  const payload=join([utf.encode(name),data]);
  return join([u32(data.length),payload,u32(crc(payload))]);
}
async function png(data,w,h,depth) {
  const bytes=depth?2:3, stride=w*bytes, filtered=new Uint8Array((stride+1)*h);
  for(let y=0;y<h;y++){
    const dst=y*(stride+1),src=y*stride;
    filtered[dst]=1;
    for(let i=0;i<stride;i++)filtered[dst+i+1]=data[src+i]-(i<bytes?0:data[src+i-bytes]);
  }
  const stream=new Blob([filtered]).stream().pipeThrough(new CompressionStream('deflate'));
  const compressed=new Uint8Array(await new Response(stream).arrayBuffer());
  return join([Uint8Array.of(137,80,78,71,13,10,26,10),chunk('IHDR',join([u32(w),u32(h),Uint8Array.of(depth?16:8,depth?0:2,0,0,0)])),chunk('IDAT',compressed),chunk('IEND',new Uint8Array())]);
}
function zip(files) {
  const local=[],central=[]; let offset=0;
  function header(signature,fields) {
    const b=new Uint8Array(4+fields.reduce((n,[size])=>n+size,0)),view=new DataView(b.buffer);
    view.setUint32(0,signature,true);let pos=4;
    for(const [size,v] of fields){view[size===4?'setUint32':'setUint16'](pos,v,true);pos+=size;}
    return b;
  }
  for(const [filename,data] of files){
    const name=utf.encode(filename),common=[[2,20],[2,0],[2,0],[2,0],[2,33],[4,crc(data)],[4,data.length],[4,data.length],[2,name.length],[2,0]];
    const entry=header(0x04034b50,common);local.push(entry,name,data);
    central.push(header(0x02014b50,[[2,20],...common,[2,0],[2,0],[2,0],[4,0],[4,offset]]),name);
    offset+=entry.length+name.length+data.length;
  }
  const length=central.reduce((a,b)=>a+b.length,0);
  return new Blob([...local,...central,header(0x06054b50,[[2,0],[2,0],[2,files.length],[2,files.length],[4,length],[4,offset],[2,0]])],{type:'application/zip'});
}
function rows(matrix) {
  const e=matrix.elements;
  return [0,1,2,3].map(i=>[e[i],e[i+4],e[i+8],e[i+12]]);
}
function calibration(camera) {
  camera.updateMatrixWorld(true);
  const p=camera.projectionMatrix.elements;
  const cv=new THREE.Matrix4().makeScale(1,-1,-1).multiply(camera.matrixWorldInverse);
  return {width,height,K:[[width*p[0]/2,0,width*(1-p[8])/2],[0,height*p[5]/2,height*(1+p[9])/2],[0,0,1]],
    world_to_camera_cv:rows(cv),camera_to_world_graphics:rows(camera.matrixWorld),
    cv_axes:'X right, Y down, Z forward',near_m:camera.near,far_m:camera.far};
}
export function geometryReader(renderer) {
  const cached=new WeakMap();
  function replacement(src){
    if(cached.has(src)){
      const m=cached.get(src);
      m.visible=src.visible && (src.transmission??0)<.5;
      m.opacity=src.opacity;
      return m;
    }
    const m=new THREE.MeshBasicNodeMaterial();
    m.side=src.side;m.flatShading=src.flatShading===true;m.toneMapped=false;
    m.blending=THREE.NoBlending;m.visible=src.visible && (src.transmission??0)<.5;
    m.vertexColors=src.vertexColors;m.positionNode=src.positionNode||null;
    m.displacementMap=src.displacementMap;m.displacementScale=src.displacementScale;m.displacementBias=src.displacementBias;
    const masked=src.alphaTest>0||src.transparent;
    if(masked){m.map=src.map;m.alphaMap=src.alphaMap;m.opacity=src.opacity;}
    m.fragmentNode=Fn(()=>{
      if(masked)materialColor.a.mul(materialOpacity).lessThan(Math.max(src.alphaTest||0,src.transparent ? .5 : 0)).discard();
      return vec4(normalViewGeometry.normalize(),positionView.z.negate());
    })();
    cached.set(src,m);
    return m;
  }
  return async (scene,camera,w=width,h=height)=>{
    const target=new THREE.RenderTarget(w,h,{type:THREE.FloatType,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,colorSpace:THREE.NoColorSpace,samples:0});
    const oldTarget=renderer.getRenderTarget(),oldScissor=renderer.getScissorTest(),alpha=renderer.getClearAlpha(),color=renderer.getClearColor(new THREE.Color());
    const bg=scene.background,bgNode=scene.backgroundNode,shadows=renderer.shadowMap.enabled,changes=[];
    let read;
    try{
      scene.traverseVisible(o=>{
        if(o.isMesh){
          changes.push([o,'material',o.material]);
          o.material=Array.isArray(o.material)?o.material.map(replacement):replacement(o.material);
        }else if(o.isLine||o.isPoints||o.isSprite){changes.push([o,'visible',true]);o.visible=false;}
      });
      scene.background=null;scene.backgroundNode=null;renderer.shadowMap.enabled=false;
      renderer.setClearColor(0,0);renderer.setRenderTarget(target);renderer.setScissorTest(false);
      renderer.clear();renderer.render(scene,camera);
      read=renderer.readRenderTargetPixelsAsync(target,0,0,w,h);
    }finally{
      renderer.setRenderTarget(oldTarget);renderer.setScissorTest(oldScissor);renderer.setClearColor(color,alpha);
      renderer.shadowMap.enabled=shadows;scene.background=bg;scene.backgroundNode=bgNode;
      for(const [obj,key,value] of changes)obj[key]=value;
      if(!read)target.dispose();
    }
    try{
      const raw=await read;
      if(!(raw instanceof Float32Array)||raw.length!==w*h*4)throw Error('Floating-point camera readback unavailable.');
      const depth=new Uint8Array(w*h*2),normals=new Uint8Array(w*h*3);
      const topFirst=renderer.backend.isWebGPUBackend;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=y*w+x,j=((topFirst?y:h-y-1)*w+x)*4;
        const mm=Math.round(raw[j+3]*1000);
        if(mm<=0||mm>65535||!Number.isFinite(mm))continue;
        depth[i*2]=mm>>>8;depth[i*2+1]=mm;
        for(let c=0;c<3;c++)normals[i*3+c]=Math.max(0,Math.min(255,Math.round((raw[j+c]+1)*127.5)));
      }
      return Promise.all([png(depth,w,h,true),png(normals,w,h,false)]);
    }finally{target.dispose();}
  };
}
export function installGeometryExport(ctx){
  const {renderer,scene,cameras,defs,participant,date}=ctx;
  const read=geometryReader(renderer);
  function cameraAt(i){
    const camera=cameras[i].clone();
    camera.aspect=width/height;camera.updateProjectionMatrix();camera.updateMatrixWorld(true);return camera;
  }
  function id(i){return defs[i].room+'-'+defs[i].id.trim().slice(-1);}
  function catalog(){return Object.fromEntries(defs.map((d,i)=>[id(i),calibration(cameraAt(i))]));}
  async function frame(sourceFrame,room='follow'){
    const t=sourceFrame/format.fps;
    if(!Number.isSafeInteger(sourceFrame)||t<ctx.start||t>=ctx.end)throw Error('Frame outside this recording.');
    ctx.seek(t);
    const a=ctx.active(),slate=a.privacy?'Privacy':a.outside?'Away':ctx.masked(a)?'Text only':null;
    const row={source_frame:sourceFrame,source_seconds:t,time_numerator:sourceFrame,time_denominator:format.fps,slate,cameras:[]},files=[];
    if(!slate){
      const selected=room==='follow'?ctx.follow():room;
      const pair=defs.map((d,i)=>d.room===selected?i:-1).filter(i=>i>=0);
      if(pair.length!==2)throw Error('Select a room with two fixed cameras.');
      for(const i of pair){
        const camera=cameraAt(i),camera_id=id(i),stem=participant+'_'+date+'_'+camera_id+'_'+String(sourceFrame).padStart(7,'0');
        const [depth,normals]=await read(scene,camera);
        const paths={depth:stem+'_depth.png',surface_normals:stem+'_surface_normals.png'};
        files.push([paths.depth,depth],[paths.surface_normals,normals]);row.cameras.push({camera_id,...paths});
      }
    }
    return {row,files};
  }
  async function archive(first,count=1,room='follow'){
    if(ctx.busy()||!Number.isInteger(count)||count<1||count>15)throw Error('Export unavailable or invalid frame count.');
    const saved=ctx.begin(),files=[],frames=[];
    try{
      for(let i=0;i<count;i++){const result=await frame(first+i,room);frames.push(result.row);files.push(...result.files);}
      const ids=new Set(frames.flatMap(f=>f.cameras.map(c=>c.camera_id)));
      files.push(['frames.json',utf.encode(JSON.stringify({format,participant,date,frames,cameras:Object.fromEntries(Object.entries(catalog()).filter(([id])=>ids.has(id)))},null,2))]);
      return zip(files);
    }finally{ctx.restore(saved);}
  }
  const button=document.createElement('button');button.id='export-geometry';button.textContent='Export depth + normals';
  button.title='Download the current fixed-camera pair and calibration (PNG + JSON, 1280 × 960). Overview and Free view export the activity room.';
  const duration=document.createElement('select');
  duration.setAttribute('aria-label','Geometry export length');
  for(const [value,text] of [[1,'Current frame'],[15,'Next second']]){
    const opt=document.createElement('option');opt.value=value;opt.textContent=text;duration.append(opt);
  }
  document.querySelector('.viewbar').append(duration,button);
  const status=document.createElement('span');status.setAttribute('role','status');button.after(status);
  button.onclick=async()=>{
    if(ctx.busy())return;
    button.disabled=true;status.textContent='Exporting…';
    try{
      const first=Math.min(Math.ceil(ctx.end*15)-1,Math.max(Math.ceil(ctx.start*15),Math.round(ctx.time()*15)));
      const room=ctx.room(),count=Math.min(+duration.value,Math.ceil(ctx.end*15)-first),blob=await archive(first,count,room);
      const link=document.createElement('a'),url=URL.createObjectURL(blob);
      link.href=url;link.download=participant+'_'+date+'_'+first+'_geometry.zip';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);status.textContent='Downloaded';
    }catch(e){status.textContent=e.message;}finally{button.disabled=false;}
  };
  return {archive,catalog,format};
}
