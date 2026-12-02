import * as T from 'three';
const base=new URL('../appearances/',import.meta.url);
async function fetchFile(name,gzip=false){
  const r=await fetch(new URL(name, base));if(!r.ok)throw Error(name+' could not be loaded.');
  const buffer=await r.arrayBuffer();
  const signature=new Uint8Array(buffer,0,Math.min(2,buffer.byteLength));
  if(gzip&&signature[0]===31&&signature[1]===139)return new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return buffer;
}
const decode=bytes=>JSON.parse(new TextDecoder().decode(bytes));
const loadTexture=new T.TextureLoader();
async function texture(name,color){
  const t=await loadTexture.loadAsync(new URL(name,base).href);t.flipY=false;
  t.colorSpace=color?T.SRGBColorSpace:T.NoColorSpace;t.anisotropy=8;return t;
}
function layer(data,material,body){
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(data.p.flat(),3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(data.uv.flat(),2));
  geometry.setIndex(data.index);
  if(data.n)geometry.setAttribute('normal',new T.Float32BufferAttribute(data.n.flat(),3));
  else geometry.computeVertexNormals();
  if(data.rigid){
    // One attachment moves the whole authored head, including both eyes and the hair.
    // The inverse bind transform expresses rest-surface coordinates in head-local space.
    const i=body.skeleton.bones.findIndex(b=>b.name.endsWith('Head'));
    const mesh=new T.Mesh(geometry,material);
    mesh.applyMatrix4(body.skeleton.boneInverses[i]);body.skeleton.bones[i].add(mesh);
    return mesh;
  }
  geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(data.j.flat(),4));
  geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(data.w.flat(),4));
  const mesh=new T.SkinnedMesh(geometry,material);
  mesh.bind(body.skeleton,body.bindMatrix);mesh.frustumCulled=false;body.parent.add(mesh);
  return mesh;
}
async function donorMaterial(spec){
  const [map,normalMap]=await Promise.all([texture(spec.map,true),spec.normal?texture(spec.normal):null]);
  if(spec.cutout&&spec.map.includes('opacity')){
    // Scanned hair cards have baked strand lighting; specular highlights make the cards look like ribbons.
    return new T.MeshBasicMaterial({map,side:T.FrontSide,transparent:true,depthWrite:false,alphaTest:.008,opacity:.27});
  }
  const material=new T.MeshStandardMaterial({map,normalMap,roughness:.8,side:spec.cutout?T.DoubleSide:T.FrontSide,alphaTest:spec.cutout?.22:0});
  // Donor UVs are top-origin; keep the tangent-space map in the same convention as glTFLoader.
  material.normalScale.set(.55,-.55);return material;
}

let roster;
export async function loadParticipantLook(id,body){
  if(id==='S01')return {id,original:true,g:body.geometry,mat:body.material,meshes:[]};
  roster??=fetchFile('participants.json').then(decode);
  const row=(await roster)[id];
  if(!row)throw Error('No registered appearance for '+id);
  const native=row.shell==='donorBody';
  const [rawParts,pairs,index,albedo]=await Promise.all([
    fetchFile(id+'.json.gz',true).then(decode),
    Promise.all(Object.entries(row.materials).map(async ([k,v])=>[k,await donorMaterial(v)])),
    fetchFile(native?'hands.idx.gz':'display-shirt.gz',true),
    texture(row.handMap||id+'-albedo.webp',true)
  ]);
  const materials=new Map(pairs),meshes=rawParts.map(part=>layer(part,materials.get(part.material),body));
  const original=body.geometry,g=new T.BufferGeometry();
  for(const [key,val] of Object.entries(original.attributes))g.setAttribute(key,val);
  g.setIndex(new T.Uint32BufferAttribute(new Uint32Array(index),1));
  if(!native){
    const [bytes,shirt,map,normalMap]=await Promise.all([
      fetchFile(id+'-shape.gz',true),fetchFile(id+'-shirt.json.gz',true).then(decode),
      texture(id+'-shirt-diffuse.webp',true),texture(id+'-shirt-normal.webp')
    ]);
    const delta=new Int16Array(bytes),pos=new Float32Array(original.attributes.position.array);
    if(pos.length!==delta.length)throw Error('The outfit and base actor have different geometry');
    for(let i=0;i<pos.length;i++)pos[i]+=delta[i]*.00001;
    g.setAttribute('position',new T.BufferAttribute(pos,3));
    const material=new T.MeshStandardMaterial({map,normalMap,roughness:.88,side:T.DoubleSide});
    material.normalScale.set(.65,.65);meshes.push(layer(shirt,material,body));
  }
  g.boundingSphere=original.boundingSphere;
  const mat=body.material.clone();mat.map=albedo;mat.roughness=.97;mat.envMapIntensity=.55;
  for(const mesh of meshes){mesh.visible=false;mesh.frustumCulled=false;mesh.castShadow=true;}
  return {id,g,mat,meshes,complexion:row.complexion};
}
export async function dressParticipant(id,actor){
  let body;const feet=new Set();
  actor.traverse(m=>{if(m.isSkinnedMesh&&m.name.includes('OriginalVisual'))body=m;
    if(m.isSkinnedMesh&&m.name.startsWith('BareFoot'))feet.add(m.material);});
  if(!body)throw Error('Production body mesh is missing');
  const original=body.geometry, skeleton=body.skeleton;
  const look=await loadParticipantLook(id,body);
  if(!look.original){
    body.geometry=look.g;body.material=look.mat;
    for(const mesh of look.meshes)mesh.visible=true;
    const [r,g,b]=look.complexion;
    for(const mat of feet)mat.color.multiply(new T.Color().setRGB(r*r,g*g,b*b));
  }
  return {id,original:!!look.original,joints:skeleton.bones.length,
          originalHandWeights:body.geometry.attributes.skinWeight===original.attributes.skinWeight,
          sameSkeleton:body.skeleton===skeleton&&look.meshes.every(m=>!m.isSkinnedMesh||m.skeleton===skeleton),
          rigidHeadParts:look.meshes.filter(m=>!m.isSkinnedMesh).length};
}
