// A common apartment landing. Its local origin is the outer edge of the existing threshold.
export async function createEntryLanding(T, scene) {
  scene.updateMatrixWorld(true);
  const sill = new T.Box3();
  scene.traverse(o => {
    if (o.userData.source_object === 'EntryDoor__FlushThreshold') sill.union(new T.Box3().setFromObject(o));
  });
  if (sill.isEmpty()) throw Error('Entry landing requires the entrance threshold');
  const group = new T.Group();
  group.name = 'Exterior apartment landing';
  group.position.set((sill.min.x + sill.max.x) / 2, sill.max.y, sill.min.z);
  const width = 8.3, depth = 2.55, height = 2.82;
  const loader = new T.TextureLoader(), base = new URL('../media/landing/', import.meta.url);
  function surface(color, roughness = .78, extra = {}) {
    return new T.MeshStandardMaterial({color, roughness, ...extra});
  }
  async function tile(name, u, v, color = true) {
    const tex = await loader.loadAsync(new URL(name + '.jpg', base).href);
    tex.colorSpace = color ? T.SRGBColorSpace : T.NoColorSpace;
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.repeat.set(u, v);
    tex.anisotropy = 4;
    return tex;
  }
  const [stone, rough, plaster, oak] = await Promise.all([
    tile('stone', width / 2.2, depth / 2.2), tile('stone-rough', width / 2.2, depth / 2.2, false),
    tile('plaster', width / 2.1, height / 2.1), tile('oak', .8, 1.25)
  ]);
  const floor = surface(0xb0a99d, .8, {map:stone, roughnessMap:rough});
  const paint = surface(0xe6d9c2, .94, {map:plaster});
  const lower = surface(0x96a097), trim = surface(0x4e5751), wood = surface(0x907053, .58, {map:oak});
  const jamb = surface(0x635b50), dark = surface(0x343834), metal = surface(0xada89d,.36,{metalness:.64});
  const ceiling = surface(0xebe2d2);
  function mesh(name, geometry, mat, x,y,z) {
    const m = new T.Mesh(geometry,mat); m.name=name; m.position.set(x,y,z);
    m.receiveShadow=true; group.add(m); return m;
  }
  function box(name,x,y,z,w,h,d,mat) {
    return mesh(name,new T.BoxGeometry(w,h,d),mat,x,y,z);
  }
  function panel(name,x,y,z,w,h,mat,angle=0) {
    const m=mesh(name,new T.PlaneGeometry(w,h),mat,x,y,z); m.rotation.y=angle; return m;
  }
  const pavement=panel('Continuous stone landing',0,-.0005,-depth/2,width,depth,floor);
  pavement.rotation.x=-Math.PI/2;
  const roof=panel('Landing ceiling',0,height,-depth/2,width,depth,ceiling);
  roof.rotation.x=Math.PI/2; roof.layers.set(1);
  panel('Painted plaster',0,height/2,-depth,width,height,paint);
  panel('Lower wall finish',0,.42,-depth+.003,width,.84,lower);
  box('Chair rail',0,.846,-depth+.011,width,.018,.016,trim);
  box('Stone skirting',0,.062,-depth+.012,width,.124,.022,trim);
  for (const side of [-1,1]) {
    const rotation=-side*Math.PI/2, x=side*width/2;
    panel('Return wall',x,height/2,-depth/2,depth,height,paint,rotation);
    panel('Return lower finish',x-side*.004,.42,-depth/2,depth,.84,lower,rotation);
    box('Return skirting',x-side*.014,.062,-depth/2,.025,.124,depth,trim);
  }
  function plaque(text,x,y,z,w,h) {
    const c=document.createElement('canvas');c.width=384;c.height=116;
    const g=c.getContext('2d');g.fillStyle='#424942';g.fillRect(0,0,c.width,c.height);
    g.fillStyle='#f2ebdb';g.textAlign='center';g.textBaseline='middle';g.font='500 62px sans-serif';
    g.fillText(text,c.width/2,c.height/2);
    const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;
    panel('Unit '+text,x,y,z,w,h,surface(0xffffff,.6,{map}));
  }
  function apartment(x, number) {
    const z=-depth+.048;
    box('Recess and reveals',x,1.085,z,1.06,2.17,.084,dark);
    box('Veneered entrance leaf',x,1.048,z+.047,.938,2.094,.035,wood);
    for (const s of [-1,1]) box('Rebated jamb',x+s*.498,1.08,z+.071,.05,2.16,.045,jamb);
    box('Head casing',x,2.14,z+.072,1.045,.054,.045,jamb);
    box('Stone sill',x,.012,z+.105,1.03,.024,.18,trim);
    box('Lock plate',x+.344,1.01,z+.071,.043,.205,.018,metal);
    box('Lever stem',x+.343,1.047,z+.10,.022,.021,.057,metal);
    box('Lever handle',x+.296,1.047,z+.125,.116,.021,.023,metal);
    const spy=mesh('Door viewer',new T.CircleGeometry(.012,16),metal,x,1.52,z+.067);
    spy.position.z+=.002;
    plaque(number,x-.69,1.48,-depth+.024,.28,.085);
  }
  apartment(.54,'08–12'); apartment(-2.60,'08–14');
  const emitter=new T.MeshBasicMaterial({color:0xffdfa7,toneMapped:false});
  for (const x of [-1.0,2.42]) {
    box('Sconce mounting plate',x,1.85,-depth+.046,.17,.30,.07,dark);
    box('Frosted wall light',x,1.85,-depth+.092,.124,.235,.05,emitter);
    const light=new T.PointLight(0xffdbac,9,2.26,2);light.position.set(x,1.76,-depth+.45);group.add(light);
  }
  scene.add(group);
  return group;
}
