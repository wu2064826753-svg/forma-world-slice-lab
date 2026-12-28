'use strict';

const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));
const inputs = $$('#generator input'), presets = $$('#presets button'), edits = $$('#edits button');
const scrubber = $('#explode-range'), callouts = $('#callouts');
const modes = $$('#modes button'), steps = $$('li');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ink = '#141413', orange = '#FF4D1C', chalk = '#F4F3EF', cyan = '#00C2A8';
const presetWords = presets.map(b => b.textContent.split(' · '));
const names = ['Desert Observatory','Aurora Lattice','Orbital Beacon','Deep Sea Capsule'];
const stations = [
  {
    asset:'desert_observatory_slice', local:'formaLocalDesert',
    labels:[['观测塔','OBSERVATORY TOWER'],['通信设备','SATELLITE COMMS'],['能源模块','POWER MODULE'],['地形底座','TERRAIN BASE']],
    clay:['#C17D5B','#DEA67F','#E6D4BB','#F1E4D0'],
    glow:['#FFEACB','#FFCC82',.74]
  },
  {
    asset:'aurora_lattice_slice', local:'formaLocalAurora',
    labels:[['晶格塔','LATTICE TOWER'],['极地遥测','POLAR TELEMETRY'],['地热能源','THERMAL MODULE'],['冰川底座','GLACIER BASE']],
    clay:['#7FA8A0','#A7C7BF','#D6E7E1','#E7F1ED'],
    glass:'#DCECE7', edge:'#9CB5AE',
    glow:['#FFF2D8','#FFE0A6',.72]
  },
  {
    asset:'orbital_beacon_slice', local:'formaLocalOrbital',
    labels:[['信号塔','BEACON TOWER'],['测控通信','TRACKING COMMS'],['能源整流','POWER MODULE'],['岩层底座','BASALT BASE']],
    clay:['#8B857C','#B4AEA4','#DFDBD0','#ECE8DF'],
    glow:['#FFF0D6','#FFD294',.78]
  },
  {
    asset:'deepsea_capsule_slice', local:'formaLocalDeepSea',
    labels:[['压力潜舱','PRESSURE HABITAT'],['声呐通信','SONAR COMMS'],['维生能源','LIFE SUPPORT'],['海床底座','SEABED BASE']],
    clay:['#3D555B','#5A747A','#B8C9C6','#D2DDDA'],
    aluminum:['#CFD3D6',.55,.34,.87],
    glow:['#FFF0D6','#FFD08A',.82]
  }
];
const presetIndex = key => presetWords.findIndex(words => words.join('·')===key);
const colors = [
  ['#C98B64','#F0E7D4','#AEB3B2',orange],
  ['#8BB7AF','#DAF3E9','#ABBEC1',orange],
  ['#AAA399','#F3F1E7','#969CA1',orange],
  ['#415A60','#D7E2DF','#9EACB4',orange]
];

let ready = false, busy = false, spec, mode = 0, idle = !reduced, toastTimer, artwork;
let T, OrbitControls, RoundedBoxGeometry;
let renderer, scene, camera, controls, environment, shadow, lastTime, rotationTime = 0;
let distanceScale = 1, explosion = 0, explosionTarget = 0, reveal = 1, reset, dirty = true;
const view = $('#view'), statusPanel = $('#status');
const TAU = Math.PI * 2;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const smooth = t => t*t*(3-2*t);
const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
const pressed = (button, state) => button.setAttribute('aria-pressed', String(state));
const pad = n => String(n).padStart(2,'0');

function hash(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
}
function randomStream(seed) {
  return () => ((seed = (Math.imul(1664525,seed)+1013904223) >>> 0) / 4294967296);
}
function describe(words) {
  const key = words.join('·'), value = hash(key);
  const preset = presetIndex(key);
  const classify = (word, list) => {
    const i = list.findIndex(re => re.test(word));
    return i < 0 ? hash(word)%4 : i;
  };
  const climate = classify(words[0],[/沙|山|荒|desert/i,/雪|极|冰|aurora/i,/轨|空|星|orbit/i,/海|水|洋|sea/i]);
  const shape = classify(words[1],[/站|观测|天文|observ/i,/晶|格|阵|lattice/i,/塔|信号|tower|beacon/i,/舱|艇|潜|pod|capsule|habitat/i]);
  const finish = classify(words[2],[/陶|土|石|clay/i,/璃|晶|亚克力|glass/i,/漆|橙|orange/i,/铝|银|金属|metal/i]);
  return { words, value, preset, climate, shape, finish, palette:[...colors[climate]],
    seed:'SEED_' + (1000 + value%9000), id:'WS—' + pad(preset < 0 ? 5+value%95 : preset+1),
    title:words[0]+words[1], english:preset<0 ? 'CUSTOM WORLD SLICE' : names[preset].toUpperCase(),
    edits:new Set(), match:96 };
}

function showToast(text) {
  clearTimeout(toastTimer);
  $('#toast').textContent = text;
  $('#toast').classList.add('visible');
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'),2300);
}
function updateAvailability() {
  for (const b of [...modes,...edits,$('#generate'),$('#export'),$('#reset'),$('#idle')])
    b.disabled = !ready || busy;
  for (const b of [...inputs,...presets,scrubber]) b.disabled = busy || !ready;
}
function fail(message, error) {
  if (error) console.error(error);
  ready = busy = false;
  updateAvailability();
  $('#progress').textContent = 'OFFLINE';
  statusPanel.hidden = false;
  statusPanel.textContent = message;
  const retry = document.createElement('button');
  retry.textContent = '重新加载';
  retry.onclick = () => location.reload();
  statusPanel.append(retry);
}

function syncInfo() {
  $('#title').textContent = spec.title;
  $('#english').textContent = spec.english;
  $('#figure').textContent = spec.id;
  $('#seed').textContent = spec.seed;
  $('#tris').textContent = (artwork.tris/1000).toFixed(1)+'K TRIS';
  $('#locked').textContent = 'LOCKED';
  $('#match').textContent = spec.match+'%';
  const palette = [...spec.palette];
  if (spec.edits.has(3)) palette[0] = '#C57B55';
  if (spec.edits.has(0)) palette[1] = '#C7E6DF';
  if (spec.edits.has(2)) palette[2] = '#BFC4C7';
  spec.activePalette = palette;
  $('#palette').replaceChildren(...palette.map(hex => {
    const span = document.createElement('span');
    span.style.setProperty('--swatch',hex);
    span.textContent = hex;
    return span;
  }));
  const tags = [spec.edits.has(3) ? '暖陶土' : ['哑光陶土','磨砂玻璃','高光漆面','磨砂树脂'][spec.finish],
    spec.edits.has(0) ? '磨砂亚克力' : spec.finish===1 ? '透光树脂' : '陶瓷釉面',
    spec.edits.has(2) ? '阳极氧化铝' : '拉丝铝',spec.edits.has(1) ? '高光橙漆' : '信号橙漆'];
  $('#materials').replaceChildren(...[...new Set(tags)].map(tag => {
    const span = document.createElement('span');
    span.textContent = tag;
    return span;
  }));
  edits.forEach((button,i) => pressed(button,spec.edits.has(i)));
}
function pipeline(n) {
  steps.forEach((s,i) => {
    s.classList.toggle('done',i<n);
    s.classList.toggle('active',i===n);
  });
  $('#critic').textContent = n===4 ? spec.match+'% Match' : '';
  $('#progress').textContent = n===4 ? 'COMPLETE' : pad(n+1)+' / 04';
}
function highlightPreset() {
  const key = inputs.map(i => i.value.trim()).join('·');
  const selected=presetIndex(key);
  presets.forEach((b,i) => pressed(b,selected===i));
}
inputs.forEach(input => input.oninput = () => {
  input.setCustomValidity('');
  highlightPreset();
});
presets.forEach((b,i) => b.onclick = () => {
  inputs.forEach((field,j) => {field.value=presetWords[i][j];field.setCustomValidity('')});
  highlightPreset();
  if (ready) $('#generator').requestSubmit();
});
$('#generator').onsubmit = async event => {
  event.preventDefault();
  if (!ready || busy) return;
  const words = inputs.map(i => i.value.trim());
  const missing = words.indexOf('');
  if (missing>=0) {
    inputs[missing].setCustomValidity('请输入关键词');
    inputs[missing].reportValidity();
    return;
  }
  busy = true;
  setExplosion(0);
  updateAvailability();
  $('#generate span').textContent = '正在构建 World Slice…';
  $('#locked').textContent = 'PENDING';
  const next = describe(words);
  try {
    for (let i=0;i<4;i++) {
      pipeline(i);
      await delay(reduced ? 90 : [340,390,510,360][i]);
      if (!ready) return;
      if (i===2) {
        await install(next);
        selectMode(0);
        resetView();
        reveal = reduced ? 1 : 0;
      }
    }
    pipeline(4);
    showToast('生成完成 · '+spec.seed);
  } catch (error) {
    fail('无法完成 3D 合成，请重新加载实验室。',error);
  } finally {
    busy = false;
    $('#generate span').textContent = '锁定 Style DNA 并生成';
    updateAvailability();
  }
};

function texture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'),size);
  const t = new T.CanvasTexture(c);
  t.anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy());
  return t;
}
function surfaceTexture(brushed) {
  const map = texture(512,(c,n) => {
    const data = c.createImageData(n,n), rand = randomStream(37);
    for (let y=0;y<n;y++) {
      const line = brushed ? rand()*110 : 0;
      for (let x=0;x<n;x++) {
        const i = (y*n+x)*4, v = brushed ? 188+line*.43+rand()*20 : 115+rand()*115;
        data.data.set([v,v,v,255],i);
      }
    }
    c.putImageData(data,0,0);
  });
  map.wrapS = map.wrapT = T.RepeatWrapping;
  return map;
}

let grain, brush, softSpot, white, wire;
function makeMaterials(s) {
  const [sand,bone,silver] = s.palette;
  const solid = (color,roughness=.6,metalness=0,extra={}) =>
    new T.MeshStandardMaterial({color,roughness,metalness,...extra});
  const ceramic = color => solid(color,.81,0,{bumpMap:grain,bumpScale:.007});
  const metal = color => solid(color,.36,.82,{roughnessMap:brush,bumpMap:brush,bumpScale:.003});
  const acrylic = color => new T.MeshPhysicalMaterial({color,roughness:.26,metalness:.04,
    transmission:.58,thickness:.45,ior:1.46,clearcoat:.24,transparent:true,opacity:.94});
  const m = {
    sand:ceramic(sand), bone:ceramic(bone), metal:metal(silver), warm:ceramic('#C57B55'),
    light:ceramic('#F5F2E9'), frost:acrylic('#C7E6DF'), alloy:metal('#BFC4C7'),
    dark:solid('#272A29',.47,.38), gasket:solid('#393632',.72), black:solid(ink,.48),
    window:new T.MeshPhysicalMaterial({color:'#253B3F',roughness:.19,metalness:.46,clearcoat:.85}),
    orange:new T.MeshPhysicalMaterial({color:orange,roughness:.21,clearcoat:1,clearcoatRoughness:.15}),
    cyan:solid(cyan,.25,.3,{emissive:cyan,emissiveIntensity:.25}),
    ledge:ceramic(new T.Color(sand).lerp(new T.Color(bone),.22)),
    soil:ceramic(new T.Color(sand).multiplyScalar(.66)),
    rim:solid('#DDE5DF',.32,.32,{transparent:true,opacity:.44,depthWrite:false}),
    edge:new T.LineBasicMaterial({color:'#88918B',transparent:true,opacity:.51}),
    scales:new T.LineBasicMaterial({color:'#6A716E',transparent:true,opacity:.68}),
    highlight:new T.LineBasicMaterial({color:'#FFFFFF',transparent:true,opacity:.9}),
    ao:new T.MeshBasicMaterial({map:softSpot,transparent:true,depthWrite:false,opacity:.56}),
    cap:new T.MeshPhysicalMaterial({color:'#C7E6DF',transmission:.37,thickness:.62,roughness:.44,ior:1.46,clearcoat:.42})
  };
  m.shell = [m.bone,m.frost,m.orange,m.metal][s.finish];
  m.top = [m.light,m.frost,m.bone,m.alloy][s.finish];
  return m;
}

const modules = [
  ['MOD_Tower',[0,1.55,0],[0,1.45,0],['PART_Tower_Body','PART_Dome_Crown']],
  ['MOD_Comms',[1.42,.34,0],[1.32,.32,.18],['PART_Radar_Station']],
  ['MOD_Power',[-1.38,.28,0],[-1.22,.28,.32],['PART_Terrace_Modules']],
  ['MOD_Base',[0,-.56,0],[0,-.52,0],['PART_Strata','PART_Chassis_Base']]
];
function createModules(root,station) {
  const labels=station?.labels ?? [
    ['核心塔','CORE TOWER'],['通信设备','COMMS ARRAY'],['能源模块','POWER UNIT'],['地形底座','TERRAIN BASE']
  ];
  return modules.map(([name,offset,procedural],i)=>{
    const part=new T.Group();
    part.name=name;
    const [title,english]=labels[i];
    part.userData={title,english,offset:new T.Vector3(...(station ? offset : procedural))};
    root.add(part);
    return part;
  });
}

const stationCache=new Map();
// Local file URLs cannot reliably fetch sibling binary files. The Blender build
// emits the identical gzip-compressed bytes as a script for double-click demos.
async function localStationBytes({asset,local}) {
  const script=document.createElement('script');
  script.src='./assets/'+asset+'.local.js';
  try {
    await new Promise((resolve,reject)=>{
      script.onload=resolve;
      script.onerror=reject;
      document.head.append(script);
    });
    const bytes=Uint8Array.from(atob(window[local]),c=>c.charCodeAt(0));
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).arrayBuffer();
  } finally {
    script.remove();
    delete window[local];
  }
}

// Batch rigid pieces once in assembly space. Preserve the control pivot and
// individual transmission sorting, and never merge across an edit boundary.
function batchStation(group,mergeGeometries) {
  const buckets=new Map();
  for(const mesh of group.children) {
    if(!mesh.isMesh || mesh.name.startsWith('ROLE_Switch__') || mesh.material.transmission) continue;
    const key=mesh.name.split('__')[0]+'__'+mesh.material.name;
    if(!buckets.has(key)) buckets.set(key,[]);
    buckets.get(key).push(mesh);
  }
  for(const [name,items] of buckets) {
    if(items.length<2) continue;
    const geometry=mergeGeometries(items.map(mesh=>{
      mesh.updateMatrix();
      return mesh.geometry.clone().applyMatrix4(mesh.matrix);
    }));
    if(!geometry) continue;
    const batch=new T.Mesh(geometry,items[0].material);
    batch.name=name;
    group.remove(...items);
    group.add(batch);
  }
}

async function loadStation(index) {
  if(stationCache.has(index)) return stationCache.get(index);
  const station=stations[index];
  const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js');
  const {mergeGeometries}=await import('three/addons/utils/BufferGeometryUtils.js');
  const loader = new GLTFLoader();
  const gltf = location.protocol==='file:'
    ? await loader.parseAsync(await localStationBytes(station),'')
    : await loader.loadAsync('./assets/'+station.asset+'.glb');
  // Keep the original mounting faces and individual silhouettes before batching.
  const boxes=new Map(), outlines=new Map();
  gltf.scene.updateMatrixWorld(true);
  for (const name of modules.flatMap(m=>m[3])) {
    const group = gltf.scene.getObjectByName(name);
    if (!group?.children.length) throw new Error('Missing assembly '+name);
    const pieces=group.children.map(node=>{
      const box=new T.Box3().setFromObject(node);
      boxes.set(node.userData.name || node.name,box);
      return box;
    });
    outlines.set(name,pieces);
    batchStation(group,mergeGeometries);
  }
  // Glass must remain individually addressable, including the eight arrises.
  const cached={scene:gltf.scene,boxes,outlines,station};
  stationCache.set(index,cached);
  return cached;
}

function studioFinishes(m,aoMap,station,s) {
  const [warm,sandstone,cream,porcelain]=station.clay;
  const [light,emissive,emissiveIntensity]=station.glow;
  const tint=(color,target)=>s.preset<0 ? new T.Color(color).lerp(new T.Color(target),.45) : color;
  const surface = (color,roughness,extra={}) => new T.MeshPhysicalMaterial({
    color,roughness,aoMap,aoMapIntensity:1.08,...extra
  });
  const clay = color => surface(color,.87,{bumpMap:grain,bumpScale:.0035,specularIntensity:.27});
  const alloy = (color,anisotropy,roughness,metalness=.86) => surface(color,roughness,{
    metalness,anisotropy,roughnessMap:brush,bumpMap:brush,bumpScale:.002
  });
  const glass = (color,roughness,thickness,transmission,extra={}) =>
    new T.MeshPhysicalMaterial({color,roughness,thickness,transmission,
      ior:1.46,clearcoat:.45,clearcoatRoughness:.19,specularIntensity:.55,...extra});
  Object.assign(m,{
    MAT_Clay_Warm:clay(tint(warm,s.palette[0])),
    MAT_Clay_Warm_Sandstone:clay(tint(sandstone,s.palette[0])),
    MAT_Clay_Cream:clay(tint(cream,s.palette[1])),
    MAT_Clay_Cream_Porcelain:clay(tint(porcelain,s.palette[1])),
    MAT_Brushed_Aluminum:alloy(...(station.aluminum ?? ['#D4D1CC',.51,.41])),
    MAT_Signal_Orange:surface(orange,.16,{clearcoat:1,clearcoatRoughness:.08}),
    MAT_Dark_Anodized:surface('#473E37',.39,{metalness:.58}),
    MAT_Dark_Anodized_Optic:surface('#142734',.135,{metalness:.48,clearcoat:.84,clearcoatRoughness:.16}),
    MAT_Frosted_Glass:glass(station.glass ?? '#CBD3D0',.36,.052,.46,{transparent:true,opacity:.87,depthWrite:false}),
    MAT_Frosted_Glass_Edge:glass(station.edge ?? '#A8B7B5',.21,.025,.23),
    MAT_Frosted_Glass_Clerestory:glass(light,.38,.18,.24,{emissive,emissiveIntensity}),
    ice:glass('#C7E6DF',.39,.29,.72),
    anodized:alloy('#BFC4C7',.8,.38),
    fired:clay('#C57B55'),
    lacquer:surface(orange,.16,{clearcoat:1,clearcoatRoughness:.08,emissive:orange,emissiveIntensity:.18})
  });
}

// Clone transforms and material bindings only. Geometry and the atlas belong to the cache.
function mountStation(gltf,root,parts,solids,m,s) {
  const model = gltf.scene.clone(true);
  const bounds = new T.Box3().setFromObject(model);
  const size = bounds.getSize(new T.Vector3());
  const scale = Math.min(4.45/size.x,4.45/size.z,4.34/size.y);
  model.scale.setScalar(scale);
  model.position.copy(bounds.getCenter(new T.Vector3())).multiplyScalar(-scale);
  model.position.y+=1.133;
  root.add(model);
  let tris=0, atlas;
  model.traverse(node=>{atlas ??= node.material?.aoMap});
  studioFinishes(m,atlas,gltf.station,s);
  model.updateMatrixWorld(true);
  const glass=model.getObjectByName('PART_Frosted_Glass');
  const assigned=[0,0,0];
  for(const node of [...glass.children]) {
    if(!node.isMesh) throw new Error('Unexpected glass node '+node.name);
    const box=new T.Box3().setFromObject(node);
    const i=node.name.includes('Clerestory') ? 0 : box.min.x>0 ? 1 : box.max.x<0 ? 2 : -1;
    if(i<0) throw new Error('Ambiguous glass mount '+node.name);
    parts[i].attach(node);
    assigned[i]++;
  }
  if(glass.children.length || assigned.join()!=='1,5,5') throw new Error('Incomplete glass assembly');
  for(const [i,group] of parts.entries()) {
    const boxes=group.children.map(mesh=>new T.Box3().setFromObject(mesh));
    for(const name of modules[i][3]) {
      group.attach(model.getObjectByName(name));
      for(const box of gltf.outlines.get(name)) boxes.push(box.clone().applyMatrix4(model.matrix));
    }
    group.userData.boxes=boxes;
    group.traverse(node=>{
      if (!node.isMesh) return;
      const key=node.material.name;
      const role=/^ROLE_([A-Za-z]+)__/.exec(node.name)?.[1].toLowerCase();
      const original=m[key];
      if (!original || !role) throw new Error('Unknown station mesh '+node.name+' / '+key);
      node.userData={original,role};
      node.material=original;
      node.castShadow=node.receiveShadow=!original.transmission;
      solids.push(node);
      tris+=(node.geometry.index?.count ?? node.geometry.attributes.position.count)/3;
    });
  }
  if(model.getObjectByProperty('isMesh',true)) throw new Error('Unassigned station geometry');
  root.remove(model);
  // The normalized model matrix maps original GLB sockets into root space.
  function socket(name,x,y,z) {
    const {min,max}=gltf.boxes.get(name);
    return new T.Vector3(x,y,z).multiply(max.clone().sub(min)).add(min).applyMatrix4(model.matrix);
  }
  const mounts=[
    [0,3,socket('ROLE_Body__Podium core',.03,0,.97)],
    [0,3,socket('ROLE_Body__Podium core',.96,0,.97)],
    [0,3,socket('ROLE_Body__Bridge return.003',.8,0,.06)],
    [1,3,socket('ROLE_Body__Comms pier',.89,0,.96)],
    [1,0,socket('ROLE_Trim__Bridge',0,1,.9)],
    [2,3,socket('ROLE_Trim__Generator shoe',.5,0,.85)],
    [2,0,socket('ROLE_Trim__Bulkhead union.002',.5,.5,0)]
  ];
  return {tris,mounts};
}


// The frame and procedural geometry are owned by this instance.
function buildSlice(s,gltf) {
  const root = new T.Group(), m = makeMaterials(s), rand = randomStream(s.value);
  const parts = createModules(root,gltf?.station), solids = [], labels = [], geometries = new Map();
  const vec = (x,y,z) => new T.Vector3(x,y,z);
  let tris = 0;
  function group(parent) {
    const part = new T.Group();
    parent.add(part);
    return part;
  }
  function cached(key,create) {
    if (!geometries.has(key)) geometries.set(key,create());
    return geometries.get(key);
  }
  function mesh(g,geo,mat,x,y,z,role='') {
    const node = new T.Mesh(geo,mat);
    node.position.set(x,y,z);
    g.add(node);
    if (mat!==m.ao && mat!==m.rim) {
      node.castShadow = node.receiveShadow = true;
      node.userData = {original:mat,role};
      solids.push(node);
      tris += (geo.index?.count ?? geo.attributes.position.count)/3;
    }
    return node;
  }
  function box(g,mat,x,y,z,w,h,d,r=0,role='') {
    const geo = cached(['b',w,h,d,r].join(),()=> r ? new RoundedBoxGeometry(w,h,d,r>.07?4:2,r) : new T.BoxGeometry(w,h,d));
    return mesh(g,geo,mat,x,y,z,role);
  }
  function cyl(g,mat,x,y,z,r,h,role='',rt=r,n=64) {
    return mesh(g,cached(['c',r,h,rt,n].join(),()=>new T.CylinderGeometry(rt,r,h,n)),mat,x,y,z,role);
  }
  function ball(g,mat,x,y,z,r,role='') {
    return mesh(g,cached('s'+r,()=>new T.SphereGeometry(r,36,24)),mat,x,y,z,role);
  }
  function rod(g,mat,a,b,r=.015) {
    const p=vec(...a), q=vec(...b), center=p.clone().lerp(q,.5);
    const obj=cyl(g,mat,...center.toArray(),r,p.distanceTo(q),'',r,10);
    obj.quaternion.setFromUnitVectors(vec(0,1,0),q.sub(p).normalize());
    return obj;
  }
  function hoop(g,mat,x,y,z,r,t,flat=true) {
    const obj = mesh(g,cached('t'+[r,t],()=>new T.TorusGeometry(r,t,10,72)),mat,x,y,z);
    if(flat) obj.rotation.x=Math.PI/2;
    return obj;
  }
  function lines(g,mat,coords) {
    const geo = new T.BufferGeometry().setFromPoints(coords.map(c=>vec(...c)));
    geometries.set(geo.uuid,geo);
    const line = new T.LineSegments(geo,mat);
    g.add(line);
  }
  function occlusion(g,x,y,z,w,d) {
    const plane=mesh(g,cached('ao'+[w,d],()=>new T.PlaneGeometry(w,d)),m.ao,x,y,z);
    plane.rotation.x=-Math.PI/2;
  }
  function label(g,text,x,y,z,w,h,bg,fg,side=0) {
    const map=texture(512,(ctx,n)=>{
      ctx.fillStyle=bg;
      ctx.fillRect(0,0,n,n);
      ctx.scale(1,w/h);
      ctx.fillStyle=fg;
      ctx.font='bold '+Math.floor(n*h/w*.63)+'px Consolas, monospace';
      ctx.textAlign='center';
      ctx.textBaseline='middle';
      ctx.fillText(text,n*.5,n*h/w*.53,n*.87);
    });
    map.colorSpace=T.SRGBColorSpace;
    const mat = new T.MeshStandardMaterial({map,roughness:.55});
    labels.push(mat);
    mesh(g,cached('l'+[w,h],()=>new T.PlaneGeometry(w,h)),mat,x,y,z).rotation.y=side;
  }
  const frame=group(root);
  // Clear calibration cage. Linework stays separate from the shaded specimen.
  const lo=gltf ? -1.102 : -.817, hi=gltf ? 3.368 : 3.083, L=gltf ? 2.37 : 2.444;
  const edges=[],glints=[],ticks=[];
  for(const a of [-1,1]) for(const b of [-1,1]){
    const px=a*L,pz=b*L;
    edges.push([px,lo,pz],[px,hi,pz]);
    glints.push([px+.012,lo,pz],[px+.012,hi,pz]);
    for(const y of [lo,hi]){
      const dy=y===lo?1:-1;
      for(const [dx,dz] of [[-a,0],[0,-b]]){
        box(frame,m.rim,px+dx*.172,y,pz+dz*.172,dx?.36:.035,.041,dz?.36:.035);
        ticks.push([px,y,pz],[px+dx*.195,y,pz+dz*.195]);
      }
      box(frame,m.rim,px,y+dy*.163,pz,.036,.342,.036);
      ticks.push([px,y,pz],[px,y+.192*dy,pz]);
    }
  }
  for(const y of [lo,hi]) for(const a of [-L,L]){
    edges.push([-L,y,a],[L,y,a],[a,y,-L],[a,y,L]);
    glints.push([-L,y+.012,a],[L,y+.012,a],[a,y+.012,-L],[a,y+.012,L]);
    box(frame,m.rim,0,y,a,2*L,.022,.022);
    box(frame,m.rim,a,y,0,.022,.022,2*L);
  }
  for(let j=-19;j<=19;j++){
    const h=j%5?.048:.111;
    ticks.push([j*.116,lo,L],[j*.116,lo,L-h],[L,hi,j*.116],[L-h,hi,j*.116]);
    if(Math.abs(j)<=15) ticks.push([-L,1.133+j*.113,L],[-L+h,1.133+j*.113,L]);
  }
  lines(frame,m.edge,edges);
  lines(frame,m.highlight,glints);
  lines(frame,m.scales,ticks);
  if (gltf) {
    try {
      const station=mountStation(gltf,root,parts,solids,m,s);
      tris=station.tris;
      return finish(station.mounts);
    } catch (error) {
      dispose();
      throw error;
    }
  }
  const tower=group(parts[0]), crown=group(parts[0]);
  const aerial=group(parts[1]), utility=group(parts[1]);
  const tanks=group(parts[2]), stairs=group(parts[2]);
  const foot=group(parts[3]), land=group(parts[3]);
  // Laminated badge, gasket, milled service plate and inset fasteners.
  box(foot,m.metal,0,-.665,0,4.43,.16,4.43,.075);
  box(foot,m.dark,0,-.552,0,4.49,.105,4.49,.05);
  box(land,m.soil,0,-.442,0,4.58,.14,4.58,.06,'terrain');
  box(land,m.sand,0,-.2,0,4.62,.43,4.62,.095,'terrain');
  box(land,m.ledge,0,.014,0,4.57,.085,4.57,.041,'terrain');
  box(land,m.dark,-.99,-.227,2.316,2.07,.292,.05,.026);
  label(land,'FORMA   /   '+s.id,-.98,-.23,2.344,1.68,.228,ink,chalk);
  for (const x of [-1.91,-.074]) rod(land,m.metal,[x,-.225,2.33],[x,-.225,2.352],.036);
  for(let i=0;i<9;i++) box(land,m.gasket,1.06+i*.094,-.225,2.31,.032,.145,.013);
  box(land,m.orange,.7,-.225,2.316,.25,.15,.02,.009);
  for(let i=0;i<3;i++) box(land,m.dark,2.31,-.22,1.53+i*.14,.016,.175,.049);
  label(land,s.seed,2.313,-.215,-1.15,1.21,.185,s.palette[0],ink,Math.PI/2);
  // Low, stepped terrain shelves. Their footprints follow the environment keyword.
  for(let j=0;j<3;j++){
    const w=4.31-j*.17;
    box(land,j===1?m.sand:m.ledge,0,.1+j*.093,-.62-j*.06,w,.11,2.99-j*.18,.054,'terrain');
  }
  const deck=.342;
  // Turned fasteners and a removable lacquered side latch.
  for(const dx of [-1,1]) for(const dz of [-1,1]) {
    const a=dx*2.103,b=dz*2.11;
    cyl(land,m.metal,a,.063,b,.057,.021,'trim',.057,16);
    box(land,m.dark,a,.075,b,.074,.005,.013).rotation.y=Math.PI*.25;
  }
  box(land,m.dark,2.308,-.203,.21,.054,.31,1.07,.025);
  box(land,m.orange,2.354,-.203,.21,.104,.197,.82,.037,'switch');
  for(let j=0;j<5;j++) box(land,m.orange,2.409,-.203,.07+j*.069,.018,.145,.018,.006);
  for(let j=0;j<6;j++) {
    const y=.077+j*.05;
    box(stairs,m.bone,-.57,y,1.62-j*.175,1.04,.082,.202,.012,'trim');
    box(stairs,m.soil,-.57,y-.029,1.724-j*.175,1.01,.018,.009);
  }
  for(const x of [-1.126,-.014]){
    for(const j of [0,5]) rod(stairs,m.metal,[x,.073+j*.05,1.62-j*.175],[x,.36+j*.05,1.62-j*.175],.016);
    rod(stairs,m.metal,[x,.34,1.69],[x,.63,.663],.018);
  }
  function antenna(g,x,b,z,h,large=false) {
    const wide=large?.072:.036;
    cyl(g,m.dark,x,b+.045,z,wide*2.3,.09);
    cyl(g,m.metal,x,b+h*.41,z,wide,h*.82,'',wide*.56,24);
    for(let j=0;j<3;j++) cyl(g,m.orange,x,b+h*(.23+j*.232),z,wide*(.98-j*.107),h*.105,'',wide*(.98-j*.107),24);
    cyl(g,m.dark,x,b+h*.91,z,.014,h*.18);
    ball(g,m.orange,x,b+h,z,.034);
    if (large) {
      for(let j=0;j<2;j++){
        const y=b+h*(.6+j*.14);
        rod(g,m.dark,[x-.24,y,z],[x+.24,y,z],.017);
        for(const dx of [-.22,.22]) rod(g,m.metal,[x+dx,y-.076,z],[x+dx,y+.16,z],.012);
      }
      for(const [dx,dz] of [[-.5,0],[.34,.37],[.25,-.46]])
        rod(g,m.metal,[x,b+h*.53,z],[x+dx,b,z+dz],.006);
    }
  }

  const x=-.57,z=-.315, height=1.32+(rand()-.5)*.14;
  occlusion(land,x,deck+.004,z,3.33,3.3);
  if(s.shape===0) {
    // Observatory drum with a ribbon window, shutter tracks and recessed telescope.
    cyl(tower,m.gasket,x,deck+.055,z,1.084,.105);
    cyl(tower,m.shell,x,deck+.42,z,1.06,.73,'body');
    cyl(tower,m.metal,x,deck+.785,z,1.083,.05,'trim');
    const band = height-.78;
    cyl(tower,m.window,x,(height+deck+.78)/2,z,1.022,height-deck-.78);
    for(let j=0;j<32;j++) {
      const angle=j*TAU/32;
      const px=x+Math.sin(angle)*1.026,pz=z+Math.cos(angle)*1.026;
      box(tower,m.metal,px,(height+deck+.78)/2,pz,.032,band-deck,.043).rotation.y=angle;
    }
    cyl(tower,m.orange,x,height,z,1.062,.048);
    cyl(tower,m.metal,x,height+.069,z,1.105,.099,'trim');
    cyl(tower,m.black,x,height+.143,z,1.024,.057);
    for(let j=0;j<56;j++) {
      const a=(j+1)*TAU/62;
      if(a<.47 || a>5.81) continue;
      box(tower,m.shell,x+Math.sin(a)*1.059,.745,z+Math.cos(a)*1.059,.029,.61,.022,0,'body').rotation.y=a;
    }
    box(tower,m.dark,x,.704,.72,.605,.731,.122,.052);
    box(tower,m.orange,x,.688,.794,.47,.64,.047,.022);
    box(tower,m.black,x,.77,.82,.303,.13,.017,.008);
    box(tower,m.metal,x+.14,.592,.824,.085,.023,.018);
    box(tower,m.light,x,1.07,.827,.7,.055,.25,.02);
    const base=height+.17;
    const roof = new T.Group();
    crown.add(roof);
    roof.position.set(x,base,z);
    roof.rotation.y=-.14+(rand()-.5)*.38;
    const hemisphere=(mat,r,start,end,role='')=>{
      const geo=new T.SphereGeometry(r,64,36,-Math.PI/2,Math.PI,start,end-start);
      geometries.set(geo.uuid,geo);
      const dome=mesh(roof,geo,mat,0,0,0,role);
      dome.rotation.z=-Math.PI/2;
    };
    hemisphere(m.dark,.942,0,Math.PI);
    const a=Math.acos(.203);
    for(const side of [0,1]) {
      hemisphere(m.top,1,side?Math.PI-a:0,side?Math.PI:a,'top');
      hemisphere(side?m.metal:m.orange,1.008,side?Math.PI-a: a-.056,side?Math.PI-a+.056:a,'trim');
      hemisphere(m.black,.981,side?Math.PI-a-.018:a,side?Math.PI-a:a+.018);
    }
    for (const sign of [-1,1]) {
      const shutter=new T.RingGeometry(.909,.979,72,1,0,Math.PI);
      geometries.set(shutter.uuid,shutter);
      const face=mesh(roof,shutter,m.dark,sign*.202,0,0);
      face.rotation.y=-sign*Math.PI/2;
    }
    const aim=.65;
    const point = length => [0,Math.sin(aim)*length,Math.cos(aim)*length];
    rod(roof,m.metal,point(.81),point(1.098),.172);
    rod(roof,m.orange,point(1.04),point(1.106),.18);
    rod(roof,m.black,point(1.106),point(1.132),.151);
    rod(roof,m.window,point(1.132),point(1.14),.11);
    hoop(roof,m.bone,0,.011,0,1.005,.035);
    antenna(aerial,1.38,deck,-1.23,2.41+rand()*.18,true);
  } else if (s.shape===1) {
    cyl(tower,m.metal,x,.47,z,1.1,.25,'trim');
    cyl(tower,m.dark,x,.627,z,1.015,.07);
    hoop(tower,m.cyan,x,.679,z,.87,.02);
    for(let j=0;j<7;j++){
      const a=j*TAU/6, px=x+(j?Math.sin(a)*.674:0), pz=z+(j?Math.cos(a)*.674:0);
      const h=j?.75+rand()*.78:1.84;
      cyl(tower,m.metal,px,.76,pz,.29,.195,'trim',.26,6);
      cyl(tower,m.shell,px,.86+h/2,pz,.255,h,'body',.25,6);
      cyl(crown,m.top,px,.996+h,pz,.25,.272,'top',.04,6);
      cyl(tower,j%2?m.orange:m.metal,px,.905,pz,.267,.055,'',.267,6);
    }
    for(let j=0;j<6;j++) {
      const point=(a,h)=>[x+Math.sin(a)*.68,h,z+Math.cos(a)*.68];
      const a=j*TAU/6;
      rod(tower,m.alloy,point(a,1.094),point(a+TAU/6,1.5),.019);
      rod(tower,m.alloy,point(a,1.5),point(a+TAU/6,1.094),.019);
      rod(tower,m.cyan,point(a,1.5),point(a+TAU/6,1.5),.019);
    }
    antenna(aerial,1.36,deck,-1.34,1.51,true);
  } else if(s.shape===2) {
    cyl(tower,m.bone,x,.504,z,1.01,.32,'body',.91);
    for(let j=0;j<4;j++) {
      const sign=j%2?1:-1, back=j<2?1:-1;
      const corner=(a,y,k=1)=>[x+sign*a*k,y,z+back*a];
      rod(tower,m.shell,corner(.595,.65),corner(.235,2.17),.077);
      rod(tower,m.metal,corner(.595,.65),corner(.235,2.17,-1),.036);
    }
    cyl(tower,m.dark,x,1.44,z,.634,.115);
    cyl(tower,m.orange,x,2.113,z,.671,.119,'switch');
    cyl(crown,m.window,x,2.31,z,.514,.285);
    cyl(crown,m.top,x,2.52,z,.61,.154,'top',.42);
    antenna(crown,x,2.58,z,.46);
    for(let j=0;j<2;j++) {
      const ring=hoop(aerial,j?m.orange:m.metal,x,1.67,z,1.23+j*.17,.029,false);
      ring.rotation.set(1.19,-.32+j*.23,j*.7);
    }
  } else {
    for(const dx of [-.54,.54]) box(tower,m.dark,x+dx,.611,z,.325,.55,1.65,.088);
    const body=cyl(tower,m.shell,x,1.363,z,.934,1.83,'body');
    body.rotation.x=Math.PI/2;
    for(const dz of [-.91,.91]){
      const cap=ball(tower,m.shell,x,1.363,z+dz,.926,'body');
      cap.scale.z=.377;
      hoop(tower,m.orange,x,1.363,z+dz,.93,.057,false);
    }
    hoop(tower,m.metal,x,1.363,z+1.205,.473,.093,false);
    ball(tower,m.window,x,1.363,z+1.228,.432).scale.z=.48;
    for(let j=0;j<12;j++) ball(tower,m.dark,x+.482*Math.cos(j*TAU/12),1.363+.482*Math.sin(j*TAU/12),z+1.288,.025);
    cyl(crown,m.dark,x,2.297,z,.51,.19);
    cyl(crown,m.top,x,2.455,z,.444,.199,'top',.383);
    antenna(aerial,1.41,deck,-1.44,1.5,true);
  }
  // Auxiliary equipment shares the same mounting points across all specimens.
  const u=1.283;
  occlusion(land,u,deck+.005,.073,2.14,1.96);
  box(utility,m.gasket,u,.402,.038,1.331,.12,1.24,.035);
  box(utility,m.bone,u,.781,.038,1.306,.699,1.192,.09,'body');
  box(utility,m.metal,u,1.142,.038,1.334,.08,1.21,.036,'trim');
  box(utility,m.dark,u,.829,.644,1.046,.331,.05,.024);
  for(let j=0;j<10;j++) box(utility,m.metal,.843+j*.098,.83,.676,.036,.256,.036);
  for(let j=0;j<5;j++) box(utility,m.gasket,1.936,.807,-.296+j*.142,.018,.379,.069);
  box(utility,m.black,u,1.185,.126,.83,.063,.51,.03);
  box(utility,m.orange,u,1.256,.126,.67,.153,.367,.057,'switch');
  box(utility,m.bone,u+.18,1.336,.126,.032,.012,.205,0,'indicator');
  for(let j=0;j<2;j++){
    const a=.817+j*.209;
    rod(utility,m.metal,[a,.69,-.43],[a,.69,-1.03],.061);
    rod(utility,m.metal,[a,.69,-1.03],[a,.315,-1.03],.061);
    ball(utility,m.metal,a,.69,-1.03,.062);
  }
  for(let j=0;j<2;j++){
    const px=-1.744+j*.418;
    cyl(tanks,m.metal,px,.389,1.211,.182,.64,'trim');
    ball(tanks,m.metal,px,.709,1.211,.182,'trim').scale.y=.542;
    cyl(tanks,m.orange,px,.572,1.211,.186,.073);
    cyl(tanks,m.dark,px,.836,1.211,.047,.095);
    occlusion(land,px,.059,1.211,.67,.69);
  }
  // Pipework and service rails attach to the upper deck.
  for(const px of [-1.9,-1.58,-1.26]) {
    rod(land,m.metal,[px,deck,-1.88],[px,.671,-1.88],.014);
  }
  rod(land,m.metal,[-1.91,.671,-1.88],[-1.22,.671,-1.88],.015);
  for(let j=0;j<3;j++){
    const px=-.49+j*.221;
    box(land,m.gasket,px,.426,-1.71,.134,.148,.33,.026);
    box(land,m.metal,px,.511,-1.71,.138,.034,.328,.016,'trim');
  }
  // An instrument array on the front terrace.
  const p=new T.Group();
  utility.add(p);
  p.position.set(1.19,.066,1.48);
  p.rotation.y=(rand()-.5)*.31;
  for(const dx of [-.434,.434]) box(p,m.dark,dx,.16,0,.073,.306,.137);
  const panel = new T.Group();
  p.add(panel);
  panel.position.y=.346;
  panel.rotation.x=.42;
  box(panel,m.metal,0,0,0,1.51,.084,.763,.028,'trim');
  for(let j=0;j<6;j++) for(let k=0;k<3;k++)
    box(panel,m.window,-.604+j*.241,.05,-.235+k*.235,.226,.021,.219,.005);
  for(let j=0;j<9;j++){
    const x=-1.851+j*.19;
    box(land,m.ledge,x,.079,1.958,.155,.047,.136,.023,'terrain');
  }
  for(let j=0;j<15;j++){
    const rx=rand(),rz=rand(),r=.04+rand()*.124;
    const geo=cached('stone',()=>new T.DodecahedronGeometry(1,0));
    const rock=mesh(land,geo,j%3?m.sand:m.ledge,j<8?-2+rx*.964:1.95+rx*.154,j<8?.341:.07,j<8?-1.94+rz*.513:.994+rz*1.053,'terrain');
    rock.scale.set(r*1.21,r*.91,r);
    rock.rotation.set(rx*3,rz,rx);
  }
  function dispose(){
    for(const g of geometries.values()) g.dispose();
    for(const mat of new Set(Object.values(m))) mat.dispose();
    for(const mat of labels){mat.map.dispose();mat.dispose()}
  }
  const radius=[1.084,1.1,1.01,.7][s.shape];
  return finish([
    [0,3,vec(x-radius*.72,deck,z+radius*.63)],
    [0,3,vec(x+radius*.72,deck,z+radius*.63)],
    [0,3,vec(x+radius*.72,deck,z-radius*.63)],
    [1,3,vec(u+.56,deck,.49)], [1,3,vec(u-.56,deck,-.49)],
    [2,3,vec(-1.744,.069,1.211)], [2,3,vec(-.12,.057,1.62)]
  ]);
  function finish(mounts) {
    root.updateMatrixWorld(true);
    for(const part of parts) {
      if(!part.userData.boxes) {
        const boxes=[];
        part.traverse(node=>{
          if(node.isMesh && node.material!==m.ao) boxes.push(new T.Box3().setFromObject(node));
        });
        part.userData.boxes=boxes;
      }
      const bounds=new T.Box3();
      for(const box of part.userData.boxes) bounds.union(box);
      part.userData.bounds=bounds;
    }
    const guideGroup=createGuides(root,mounts,geometries,m);
    return {root,parts,frame,guideGroup,solids,m,tris,dispose,station:!!gltf};
  }
}

// Each pair shares one assembled root-space point. The socket can be on
// the terrain or on the rising tower (bridge threshold and conduit union).
function createGuides(root,mounts,geometries,m) {
  const group=new T.Group();
  group.name='guideGroup';
  group.visible=false;
  root.add(group);
  const geometry=new T.BufferGeometry(), dot=new T.SphereGeometry(.023,10,8);
  geometries.set('guides',geometry);
  geometries.set('pin',dot);
  const positions=new T.BufferAttribute(new Float32Array(mounts.length*6),3);
  const distances=new T.BufferAttribute(new Float32Array(mounts.length*2),1);
  geometry.setAttribute('position',positions);
  geometry.setAttribute('lineDistance',distances);
  const style={transparent:true,depthWrite:false,toneMapped:false};
  m.dash=new T.LineDashedMaterial({...style,color:'#55544E',dashSize:.064,gapSize:.046});
  m.socket=new T.MeshBasicMaterial({...style,color:orange});
  m.pin=new T.MeshBasicMaterial({...style,color:ink});
  const lines=new T.LineSegments(geometry,m.dash);
  lines.frustumCulled=false;
  group.add(lines);
  group.userData.links=mounts.map(([part,host,point])=>{
    const socket=new T.Mesh(dot,m.socket), pin=new T.Mesh(dot,m.pin);
    group.add(socket,pin);
    return {part,host,point,socket,pin};
  });
  return group;
}
function updateGuides(f) {
  const {guideGroup,parts,m}=artwork;
  guideGroup.visible=f>.015;
  if(!guideGroup.visible) return;
  const fade=smooth(f);
  m.dash.opacity=.52*fade;
  m.socket.opacity=m.pin.opacity=.86*fade;
  const {position,lineDistance}=guideGroup.children[0].geometry.attributes;
  guideGroup.userData.links.forEach(({part,host,point,socket,pin},i)=>{
    const a=socket.position.copy(point).add(parts[host].position);
    const b=pin.position.copy(point).add(parts[part].position);
    position.setXYZ(2*i,a.x,a.y,a.z);
    position.setXYZ(2*i+1,b.x,b.y,b.z);
    lineDistance.setX(2*i+1,a.distanceTo(b));
  });
  position.needsUpdate=lineDistance.needsUpdate=true;
}

function setupCallouts() {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  callouts.replaceChildren(svg);
  artwork.tags=artwork.parts.map(({userData},i)=>{
    const {title,english,bounds,boxes}=userData;
    const label=document.createElement('div');
    label.className='callout';
    label.innerHTML='<b>'+pad(i+1)+'</b><span>'+title+'</span><small>'+english+'</small>';
    const leader=document.createElementNS(svg.namespaceURI,'path');
    svg.append(leader);
    callouts.append(label);
    const anchor=bounds.getCenter(new T.Vector3());
    if(i===0) anchor.y=bounds.max.y-.38;
    if(i===1) anchor.set(bounds.max.x-.28,bounds.max.y-.55,bounds.min.z+.65);
    if(i===2) anchor.x=bounds.min.x+.2;
    if(i===3) anchor.y=bounds.min.y;
    const pieces=[];
    for(const box of boxes) {
      const center=box.getCenter(new T.Vector3()), half=box.getSize(new T.Vector3()).multiplyScalar(.5);
      // Tile broad horizontal slabs so a rotated plinth leaves its corners free.
      const n=i===3 && half.x>1 && half.z>1 ? 5 : 1;
      half.x/=n;
      half.z/=n;
      for(let j=0;j<n;j++) for(let k=0;k<n;k++) {
        const offset=new T.Vector3((2*j+1-n)*half.x,0,(2*k+1-n)*half.z);
        pieces.push({center:offset.add(center),half});
      }
    }
    return {label,leader,anchor,pieces};
  });
}

// Project individual rigid pieces, not one large box enclosing all the
// negative space between the antenna, equipment, terrace and tower.
function projectParts(cam,w,h) {
  const clip=new T.Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);
  const matrix=new T.Matrix4(), p=new T.Vector3();
  const obstacles=[];
  const anchors=artwork.tags.map(({anchor,pieces},i)=>{
    matrix.multiplyMatrices(clip,artwork.parts[i].matrixWorld);
    const e=matrix.elements;
    for(const {center,half} of pieces) {
      p.copy(center).applyMatrix4(matrix);
      const x=(1+p.x)*w/2, y=(1-p.y)*h/2;
      const dx=(Math.abs(e[0])*half.x+Math.abs(e[4])*half.y+Math.abs(e[8])*half.z)*w/2;
      const dy=(Math.abs(e[1])*half.x+Math.abs(e[5])*half.y+Math.abs(e[9])*half.z)*h/2;
      obstacles.push({left:x-dx,right:x+dx,top:y-dy,bottom:y+dy});
    }
    p.copy(anchor).applyMatrix4(matrix);
    let x=(1+p.x)*w/2, y=(1-p.y)*h/2;
    // Attach the base tick to the visible lower edge, not the buried centre.
    if(i===3) {
      const sole=artwork.parts[i].userData.bounds;
      const corner=sole.min.clone();
      for(const axis of ['x','z']) {
        const k=axis==='x'?0:8;
        if(e[k+1]<0) corner[axis]=sole.max[axis];
      }
      p.copy(corner).applyMatrix4(matrix);
      x=(1+p.x)*w/2;
      y=(1-p.y)*h/2;
    }
    return {x,y};
  });
  return {anchors,obstacles};
}

// Search horizontal strips nearest each projected mount. Once placed,
// a tag becomes an obstacle for the remaining tags.
function placeTags(anchors,obstacles,sizes,area,keepClear=[]) {
  const {left,right,top,bottom}=area, gap=8;
  const result=[];
  for(const [i,{x,y}] of anchors.entries()) {
    const [w,h]=sizes[i];
    let best,score=Infinity;
    const ideal=clamp(y-h/2,top,bottom-h);
    const preferred=i===3 ? -1 : Math.abs(x-(left+right)/2)<30 ? (i===1 ? 1 : -1) : (x<(left+right)/2?-1:1);
    for(let step=0;step<=bottom-top;step+=4) {
      if(step*step>score) break;
      for(const dy of step ? [-step,step] : [0]) {
        const t=ideal+dy;
        if(t<top || t+h>bottom) continue;
        let l=right,r=left;
        for(const box of obstacles) {
          if(box.top>=t+h+gap || box.bottom<=t-gap) continue;
          l=Math.min(l,box.left-gap);
          r=Math.max(r,box.right+gap);
        }
        for(const side of [preferred,-preferred]) {
          let a=side<0 ? left : r, b=side<0 ? l-w : right-w;
          for(const box of keepClear) {
            if(box.top>=t+h+gap || box.bottom<=t-gap) continue;
            if(box.left+box.right<left+right) a=Math.max(a,box.right+gap);
            else b=Math.min(b,box.left-w-gap);
          }
          if(b<a) continue;
          const u=clamp(side<0 ? x-w-24 : x+24,a,b);
          const cost=(u+w/2-x)**2+dy*dy+(side===preferred ? 0 : 10000);
          if(cost<score) {
            score=cost;
            best={left:u,right:u+w,top:t,bottom:t+h};
          }
        }
      }
    }
    if(!best) return null;
    keepClear.push(best);
    result.push(best);
  }
  return result;
}

function updateCallouts(f) {
  callouts.style.opacity=smooth(clamp((f-.14)/.28,0,1));
  if(f<=.14) {
    view.style.clipPath='';
    return;
  }
  const w=view.clientWidth,h=view.clientHeight;
  const {anchors,obstacles}=projectParts(camera,w,h);
  const sizes=artwork.tags.map(({label})=>[label.offsetWidth,label.offsetHeight]);
  const area={left:w>540?54:14,right:w-14,top:$('#explode-bar').getBoundingClientRect().bottom
    -view.getBoundingClientRect().top+10,bottom:$('.caption').offsetTop-12};
  const axis=$('.axis');
  const reserved=[{left:axis.offsetLeft,right:w,top:axis.offsetTop,bottom:axis.offsetTop+axis.offsetHeight}];
  let layout=placeTags(anchors,obstacles,sizes,area,reserved);
  view.style.clipPath='';
  if(!layout) {
    // At macro zoom the object can fill the entire canvas. Reserve two
    // annotation strips outside the cropped detail rather than cover it.
    const band=Math.max(...sizes.map(s=>s[1]))+8;
    view.style.clipPath='inset('+(area.top+band)+'px 0 '+(h-area.bottom+band)+'px)';
    layout=sizes.map(([width,height],i)=>{
      const left=i===0 || i===2 ? area.left : area.right-width;
      const top=i<2 ? area.top : area.bottom-height;
      return {left,right:left+width,top,bottom:top+height};
    });
  }
  artwork.tags.forEach(({label,leader},i)=>{
    const {left,top}=layout[i], {x,y}=anchors[i];
    label.style.transform='translate('+left+'px,'+top+'px)';
    const [a,b,c,d]=leaderTick(layout[i],x,y);
    leader.setAttribute('d','M'+a+' '+b+'L'+c+' '+d);
  });
}

function leaderTick({left,right,top,bottom},x,y) {
  const a=clamp(x,left,right), b=clamp(y,top,bottom);
  const distance=Math.hypot(x-a,y-b);
  const scale=clamp(distance-3,0,36)/Math.max(1,distance);
  return [a,b,a+(x-a)*scale,b+(y-b)*scale];
}

async function install(next) {
  let fresh;
  const stationIndex=next.preset>=0 ? next.preset : next.shape;
  try {
    fresh=buildSlice(next,await loadStation(stationIndex));
  } catch (error) {
    stationCache.delete(stationIndex);
    console.warn('Unable to mount '+stations[stationIndex].asset+', using procedural slice.',error);
    fresh=buildSlice(next);
  }
  if (artwork) {
    scene.remove(artwork.root);
    artwork.dispose();
  }
  artwork = fresh;
  spec = next;
  setupCallouts();
  if (!ready && artwork.station) camera.position.set(...stationHome);
  scene.add(artwork.root);
  syncInfo();
  applyFinish();
}
function applyFinish() {
  const {m,solids}=artwork, on = i => spec.edits.has(i);
  for(const node of solids) {
    const {original,role}=node.userData;
    let mat=original;
    if(role==='top' && on(0)) mat=m.ice ?? m.cap;
    if(role==='indicator') node.position.y=on(1)?1.36:1.336;
    if(role==='switch') {
      if(artwork.station) {
        node.scale.setScalar(on(1)?1.56:1);
        if(on(1)) mat=m.lacquer;
      } else node.scale.set(on(1)?1.15:1,on(1)?1.32:1,on(1)?1.2:1);
    }
    if(role==='trim' && on(2)) mat=m.anodized ?? m.alloy;
    if(role==='body') {
      if(on(2)) mat=m.anodized ?? m.alloy;
      if(on(3)) mat=m.fired ?? m.warm;
    }
    if(role==='terrain' && on(3)) mat=m.fired ?? m.warm;
    node.material=mode===1?white:mode===2?wire:mat;
  }
  artwork.root.traverse(node => {if(node.material===m.ao) node.visible=mode!==2});
  dirty=true;
}
function setExplosion(value) {
  explosionTarget=clamp(value,0,1);
  scrubber.value=Math.round(explosionTarget*100);
  $('#explode-val').textContent=scrubber.value+'%';
  scrubber.style.setProperty('--fill',scrubber.value+'%');
  pressed(modes[3],explosionTarget>0);
  dirty=true;
}
scrubber.oninput=()=>setExplosion(scrubber.valueAsNumber/100);
function selectMode(i) {
  if(i===3) return setExplosion(explosionTarget>0 ? 0 : 1);
  if(i===0) setExplosion(0);
  mode=i;
  modes.slice(0,3).forEach((b,k)=>pressed(b,k===mode));
  applyFinish();
}
modes.forEach((b,i)=>b.onclick=()=>selectMode(i));
edits.forEach((button,i)=>button.onclick=()=>{
  const active=!spec.edits.has(i);
  if(active) {
    if(i===2||i===3) spec.edits.delete(5-i);
    spec.edits.add(i);
  } else spec.edits.delete(i);
  if(mode!==0) {
    mode=0;
    modes.slice(0,3).forEach((b,k)=>pressed(b,k===mode));
  }
  applyFinish();
  syncInfo();
  showToast((active?'已应用 · ':'已还原 · ')+button.textContent);
});

const home=[6.65,8.02,10.35], stationHome=[8,6.16,8], target=[0,1.15,0];
function resetView() {
  controls.update();
  reset={time:performance.now(),eye:camera.position.clone(),zoom:camera.zoom,turn:rotationTime};
  dirty=true;
}
$('#reset').onclick=resetView;
function setIdle(value) {
  idle=value;
  $('#idle').setAttribute('aria-checked',String(idle));
  dirty=true;
}
$('#idle').onclick=()=>setIdle(!idle);

function projection(cam,w,h) {
  const vertical = (h<550 ? 8.8 : 8.23)+clamp((740-h)/220,0,1)*smooth(clamp(explosion/.35,0,1));
  const half=Math.max(vertical/2,3.925*h/w)*distanceScale;
  cam.left=-half*w/h;
  cam.right=half*w/h;
  cam.top=half;
  cam.bottom=-half;
  cam.updateProjectionMatrix();
}
function resize() {
  const w=view.clientWidth,h=view.clientHeight;
  if(!w||!h) return;
  renderer.setSize(w,h);
  projection(camera,w,h);
  dirty=true;
}
// A neutral seamless sweep with luminous fabric panels. Only the prefiltered
// radiance map survives setup, so these surfaces never enter the live draw list.
function studioEnvironment() {
  const tent=new T.Scene();
  tent.background=new T.Color('#8E8C88');
  function surface(geometry,options) {
    const mesh=new T.Mesh(geometry,new T.MeshBasicMaterial({
      side:T.DoubleSide,toneMapped:false,...options
    }));
    tent.add(mesh);
    return mesh;
  }
  const sweep=[new T.Vector2(.001,-4)];
  for(let j=0;j<=12;j++) {
    const a=j*Math.PI/24;
    sweep.push(new T.Vector2(6+2*Math.sin(a),-2-2*Math.cos(a)));
  }
  sweep.push(new T.Vector2(8,7));
  surface(new T.LatheGeometry(sweep,64),{color:'#B7B1A9'});
  // Feathered edges are encoded as linear vertex radiance before PMREM.
  function panel(x,y,z,w,h,tint,power) {
    const geo=new T.PlaneGeometry(w,h,16,16), uv=geo.attributes.uv;
    const colors=[], color=new T.Color(tint);
    for(let i=0;i<uv.count;i++) {
      const u=Math.abs(2*uv.getX(i)-1), v=Math.abs(2*uv.getY(i)-1);
      const gain=power*(1-.78*Math.pow(u,6))*(1-.74*Math.pow(v,6));
      colors.push(color.r*gain,color.g*gain,color.b*gain);
    }
    geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    const card=surface(geo,{vertexColors:true});
    card.position.set(x,y,z);
    card.lookAt(0,0,0);
  }
  panel(-3.6,5,2.4,7.8,5.6,0xfff6eb,3.55);
  panel(5.8,1.2,2.6,4.1,5.8,0xe8f2ff,1.68);
  panel(-1.9,1.1,6,2.2,4.6,0xfff8f2,1.38);
  panel(1,3.2,-5.5,7.9,1.6,0xf5faff,3.9);
  const pmrem=new T.PMREMGenerator(renderer);
  const result=pmrem.fromScene(tent,.037,.1,30);
  tent.children.forEach(card=>{card.geometry.dispose();card.material.dispose()});
  pmrem.dispose();
  return result;
}

function contactPrint() {
  // A broad penumbra plus a tighter footprint under the recessed metal sole.
  const map=texture(256,(ctx,n)=>{
    const pixels=ctx.createImageData(n,n);
    for(let y=0;y<n;y++) for(let x=0;x<n;x++) {
      const dx=Math.max(Math.abs((x+.5)/n-.5)*8.4-1.68,0);
      const dz=Math.max(Math.abs((y+.5)/n-.5)*8.4-1.68,0);
      const d2=dx*dx+dz*dz;
      pixels.data.set([59,42,29,Math.round(255*(.29*Math.exp(-d2/.36)+.22*Math.exp(-d2/1.41)))],(y*n+x)*4);
    }
    ctx.putImageData(pixels,0,0);
  });
  map.colorSpace=T.SRGBColorSpace;
  return map;
}

function initStudio() {
  renderer=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=.89;
  renderer.domElement.setAttribute('aria-label','3D 材质徽章，拖动旋转，双指或滚轮缩放');
  view.append(renderer.domElement);
  scene=new T.Scene();
  camera=new T.OrthographicCamera(-5,5,4,-4,.1,100);
  camera.position.set(...home);
  controls=new OrbitControls(camera,renderer.domElement);
  controls.target.set(...target);
  controls.enableDamping=true;
  controls.dampingFactor=.088;
  controls.enablePan=false;
  controls.minPolarAngle=.12;
  controls.maxPolarAngle=Math.PI*.647;
  controls.minZoom=.56;
  controls.maxZoom=2.8;
  controls.rotateSpeed=.68;
  controls.addEventListener('start',()=>{reset=null;setIdle(false)});
  controls.addEventListener('change',()=>{dirty=true});
  controls.update();
  environment=studioEnvironment();
  scene.environment=environment.texture;
  scene.environmentIntensity=1.00;
  const key=new T.DirectionalLight(0xfff6eb,1.36);
  key.position.set(-4.2,8,3.85);
  key.castShadow=true;
  key.shadow.mapSize.set(2048,2048);
  Object.assign(key.shadow.camera,{left:-4.75,right:4.75,top:5.55,bottom:-4.1,near:.5,far:19});
  key.shadow.radius=5;
  key.shadow.normalBias=.008;
  key.shadow.bias=-.00016;
  key.shadow.camera.updateProjectionMatrix();
  const fill=new T.DirectionalLight(0xeff5ff,.61);
  fill.position.set(5.8,2.65,3.6);
  const rim=new T.DirectionalLight(0xe6f2ff,.72);
  rim.position.set(3.5,4.2,-5.8);
  scene.add(key,fill,rim);
  grain=surfaceTexture(false);
  brush=surfaceTexture(true);
  softSpot=texture(256,(c,n)=>{
    const grad=c.createRadialGradient(n/2,n/2,0,n/2,n/2,n/2);
    for(const [t,a] of [[0,.89],[.36,.69],[.68,.28],[1,0]]) grad.addColorStop(t,'rgba(50,35,19,'+a+')');
    c.fillStyle=grad;
    c.fillRect(0,0,n,n);
  });
  white=new T.MeshStandardMaterial({color:'#E5E3DC',roughness:.86});
  wire=new T.MeshBasicMaterial({color:'#23685E',wireframe:true,transparent:true,opacity:.58});
  shadow=new T.Group();
  const contact=new T.Mesh(new T.PlaneGeometry(8.4,8.4),new T.MeshBasicMaterial({map:contactPrint(),transparent:true,depthWrite:false,opacity:.88}));
  contact.rotation.x=-Math.PI/2;
  contact.position.set(.075,.01,-.035);
  const ground=new T.Mesh(new T.PlaneGeometry(24,24),new T.ShadowMaterial({opacity:.037,color:0x4b3930,depthWrite:false}));
  // Spread the existing PCF taps on the distant receiver only. Keep the
  // hardware and step shadows tight, with no extra pass or shadow map.
  ground.material.onBeforeCompile=shader=>{
    const mask=T.ShaderChunk.shadowmask_pars_fragment.replace(
      'directionalLight.shadowRadius,','directionalLight.shadowRadius * 9.0,');
    shader.fragmentShader=shader.fragmentShader.replace('#include <shadowmask_pars_fragment>',mask);
  };
  ground.rotation.x=-Math.PI/2;
  ground.receiveShadow=true;
  shadow.add(contact,ground);
  scene.add(shadow);
  shadow.position.y=-1.05;
  resize();
  new ResizeObserver(resize).observe(view);
  renderer.domElement.addEventListener('webglcontextlost',event=>{
    event.preventDefault();
    fail('WebGL 连接已中断，请重新加载 3D 实验室。');
  });
}
function drawAxes() {
  const q = camera.quaternion.clone().invert();
  const axes = [[1,0,0,'X',orange],[0,1,0,'Y',ink],[0,0,1,'Z','#727771']];
  let markup='';
  for(const [x,y,z,name,color] of axes) {
    const v=new T.Vector3(x,y,z).applyQuaternion(artwork.root.quaternion).applyQuaternion(q);
    markup+='<path stroke="'+color+'" d="M39 40l'+v.x*24+' '+(-v.y*24)+'"/>'+
      '<text x="'+(39+v.x*34)+'" y="'+(44-v.y*34)+'" font-size="11" text-anchor="middle" stroke="none" fill="'+color+'">'+name+'</text>';
  }
  $('#axes').innerHTML=markup+'<circle cx="39" cy="40" r="2.6" fill="#141413" stroke="none"/>';
}
function tick(now) {
  if(!ready) return;
  const dt=clamp((now-(lastTime||now))/1000,0,.07);
  lastTime=now;
  if(document.hidden) return;
  if(reset) {
    const t=reduced?1:smooth(clamp((now-reset.time)/510,0,1));
    camera.position.lerpVectors(reset.eye,new T.Vector3(...(artwork.station?stationHome:home)),t);
    camera.zoom=reset.zoom+(1-reset.zoom)*t;
    camera.updateProjectionMatrix();
    rotationTime=reset.turn*(1-t);
    if(t>=1) reset=null;
    dirty=true;
  } else if(idle) {
    rotationTime+=dt;
    dirty=true;
  }
  controls.update();
  if(explosion!==explosionTarget||reveal<1) {
    explosion+=(explosionTarget-explosion)*(1-Math.exp(-dt*17));
    if(reduced || Math.abs(explosionTarget-explosion)<.0005) explosion=explosionTarget;
    reveal=Math.min(1,reveal+dt*1.85);
    dirty=true;
  }
  if(!dirty) return;
  const f=explosion;
  distanceScale=1+.34*f;
  projection(camera,view.clientWidth,view.clientHeight);
  artwork.root.rotation.y=Math.sin(rotationTime*.205)*.288;
  artwork.root.position.y=Math.sin(rotationTime*1.08)*.049;
  const separation=Math.max(f,(1-smooth(reveal))*.65);
  positionModules(artwork,separation);
  updateGuides(f);
  if(artwork.station) {
    for(const mat of Object.values(artwork.m)) {
      if(mat.aoMap) mat.aoMapIntensity=1.08-.94*separation;
    }
  }
  const frameFade=1-smooth(clamp(separation/.18,0,1));
  artwork.frame.visible=frameFade>0;
  for(const key of ['rim','edge','highlight','scales']) {
    const material=artwork.m[key];
    material.userData.restOpacity ??= material.opacity;
    material.opacity=material.userData.restOpacity*frameFade;
  }
  shadow.rotation.y=artwork.root.rotation.y;
  shadow.position.y=(artwork.station?-1.35:-1.05)+artwork.parts[3].position.y;
  shadow.visible=camera.position.y>-.44;
  renderer.render(scene,camera);
  updateCallouts(f);
  drawAxes();
  dirty=false;
}

function positionModules({parts,station},f) {
  for(const part of parts) part.position.copy(part.userData.offset).multiplyScalar(f);
  // Withdraw the recessed unions past the jamb before they travel west.
  if(station) parts[2].position.z+=.05*clamp(Math.min(f/.012,(.34-f)/.18),0,1);
}

async function start() {
  updateAvailability();
  setIdle(idle);
  let loaded=false;
  const timeout=setTimeout(()=>{
    statusPanel.textContent='3D 组件加载较慢，请检查网络能否访问 unpkg.com。';
    const retry=document.createElement('button');
    retry.textContent='重新加载';
    retry.onclick=()=>location.reload();
    statusPanel.append(retry);
  },10000);
  try {
    [T,{OrbitControls},{RoundedBoxGeometry}]=await Promise.all([
      import('three'),import('three/addons/controls/OrbitControls.js'),
      import('three/addons/geometries/RoundedBoxGeometry.js')
    ]);
    loaded=true;
    initStudio();
    await install(describe(inputs.map(i=>i.value.trim())));
    pipeline(4);
    ready=true;
    tick(performance.now());
    statusPanel.hidden=true;
    updateAvailability();
    renderer.setAnimationLoop(tick);
  } catch(error) {
    fail(loaded?'无法启动 WebGL 2。请启用浏览器硬件加速，或使用支持 WebGL 2 的设备。':
      '无法加载 Three.js。请检查网络与 unpkg.com 访问权限，并使用支持导入映射的新版浏览器。',error);
  } finally {clearTimeout(timeout)}
}
start();

// Render the current pose at print resolution, independent of the live canvas size.
function composePoster() {
  const sheet=document.createElement('canvas');
  sheet.width=1200;
  sheet.height=1600;
  const ctx=sheet.getContext('2d');
  const sans='Inter, "Microsoft YaHei", "PingFang SC", Arial, sans-serif';
  const mono='"JetBrains Mono", Consolas, monospace';
  function rect(x,y,w,h,color) {
    ctx.fillStyle=color;
    ctx.fillRect(x,y,w,h);
  }
  function text(value,x,y,font,color=ink,align='left',max=1064) {
    ctx.fillStyle=color;
    ctx.font=font;
    ctx.textAlign=align;
    ctx.fillText(value,x,y,max);
  }
  rect(0,0,1200,1600,chalk);
  ctx.save();
  ctx.translate(64,57);
  ctx.scale(1.46,1.46);
  ctx.fillStyle=orange;
  ctx.fill(new Path2D($('#brand path').getAttribute('d')));
  ctx.restore();
  text('FORMA',128,102,'800 51px '+sans);
  text('构界 AI',337,100,'600 26px '+sans);
  text('1.0 PUBLIC BETA   /   2026',1134,94,'500 20px '+mono,ink,'right');
  rect(66,140,1068,2,ink);
  text('World Slice',61,254,'700 100px "Space Grotesk", '+sans);
  text(spec.id,1134,249,'600 36px '+mono,orange,'right');
  const wash=ctx.createRadialGradient(600,650,60,600,740,603);
  wash.addColorStop(0,'#EEEDE7');
  wash.addColorStop(.76,'#F0EFEA');
  wash.addColorStop(1,chalk);
  rect(0,270,1200,960,wash);
  for(const x of [77,1123]) for(const y of [322,1158]) {
    rect(x-10,y-1,20,2,'#97968E');
    rect(x-1,y-10,2,20,'#97968E');
  }
  const printCamera=camera.clone();
  printCamera.zoom=clamp(camera.zoom,.9,1);
  projection(printCamera,1200,960);
  const oldSize=renderer.getSize(new T.Vector2()),ratio=renderer.getPixelRatio();
  try {
    renderer.setDrawingBufferSize(1200,960,1);
    renderer.render(scene,printCamera);
    ctx.drawImage(renderer.domElement,0,270,1200,960);
    if(explosion>.15) {
      const {anchors,obstacles}=projectParts(printCamera,1200,960);
      const sizes=artwork.parts.map(({userData})=>{
        ctx.font='500 14px '+mono;
        return [Math.ceil(ctx.measureText(userData.english).width)+76,62];
      });
      const tags=placeTags(anchors,obstacles,sizes,{left:42,right:1158,top:76,bottom:858});
      if(tags) {
        ctx.save();
        ctx.translate(0,270);
        ctx.globalAlpha=smooth(clamp((explosion-.14)/.28,0,1));
        tags.forEach((tag,i)=>{
          const {left,top}=tag,{title,english}=artwork.parts[i].userData;
          const [a,b,c,d]=leaderTick(tag,anchors[i].x,anchors[i].y);
          ctx.beginPath();
          ctx.moveTo(a,b);
          ctx.lineTo(c,d);
          ctx.strokeStyle='#55544E';
          ctx.stroke();
          ctx.beginPath();
          ctx.roundRect(left,top,...sizes[i],12);
          ctx.fillStyle='rgba(244,243,239,.9)';
          ctx.fill();
          ctx.strokeStyle='rgba(20,20,19,.22)';
          ctx.stroke();
          text(pad(i+1),left+14,top+38,'600 22px '+mono,orange);
          text(title,left+56,top+27,'600 20px '+sans);
          text(english,left+56,top+48,'500 14px '+mono,'#55544E');
        });
        ctx.restore();
      }
    }
  } finally {
    renderer.setDrawingBufferSize(oldSize.x,oldSize.y,ratio);
    renderer.render(scene,camera);
  }
  text(spec.english,66,1218,'500 21px '+mono);
  text(spec.seed,1134,1218,'500 21px '+mono,ink,'right');
  text(spec.words.join('  ·  '),64,1303,'600 55px '+sans);
  rect(66,1340,1068,2,ink);
  text('STYLE DNA',66,1391,'600 22px '+mono);
  text('MATCH '+spec.match+'%',1134,1391,'600 22px '+mono,ink,'right');
  spec.activePalette.forEach((hex,i)=>{
    rect(66+270*i,1415,258,44,hex);
    text(hex,66+270*i,1493,'500 20px '+mono);
  });
  text('Craft Worlds, Not Rolls.',66,1552,'700 28px '+sans);
  text('PERSONAL CONCEPT PROPOSAL  /  NON-COMMERCIAL',1134,1550,'500 17px '+mono,ink,'right');
  return sheet;
}
$('#export').onclick=async()=>{
  if(!ready||busy) return;
  const button=$('#export');
  button.disabled=true;
  const filename='FORMA_WorldSlice_'+spec.seed+'.png';
  try {
    const sheet=composePoster();
    const blob=await new Promise(resolve=>sheet.toBlob(resolve,'image/png'));
    if(!blob) throw new Error('PNG encoding failed');
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;
    link.download=filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    showToast('海报已生成 · 1200 × 1600 PNG');
  } catch(error) {
    console.error(error);
    showToast('海报导出失败，请重置视角后重试');
  } finally {button.disabled=busy||!ready}
};
