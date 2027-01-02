import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {glassKind,glassSettings,glassParameters,cameraUV,patchGlassFragment,glassStrength,glassSurfaceDepth,patchRearVertex,rearPassSize,glassTransmission} from '../studio/glass-policy.js';
test('glass classification is explicit, chrome/sprites and ordinary alpha ignored',()=>{
 const standard={isMeshStandardMaterial:true,metalness:0,opacity:.27};
 assert.equal(glassKind({...standard,name:'AR GLASS / Glass'}),'ar');
 assert.equal(glassKind({...standard,name:'Glass',isMeshPhysicalMaterial:true,transmission:.96}),'physical');
 for(const material of [standard,{...standard,name:'AR GLASS / Glass',metalness:1},{isMeshBasicMaterial:true,name:'AR GLASS / Glass'},null])assert.equal(glassKind(material),null);
});
test('query options are bounded and opt-out preserves original',()=>{
 assert.deepEqual(glassSettings(),{enabled:true,refraction:1.8,facet:1.7,reflection:1.45,gloss:1.9,surface:true,rear:true,rearStrength:.75,color:1});
 assert.deepEqual(glassSettings('?glass=off&glassRefraction=99&glassReflection=-2'),{enabled:false,refraction:3,facet:1.7,reflection:0,gloss:1.9,surface:true,rear:true,rearStrength:.75,color:1});
 assert.equal(glassSettings('?glassReflection=bad').reflection,1.45);
 assert.equal(glassSettings('?glassReflection=0').reflection,0);
 assert.equal(glassSettings('?glassGloss=0').gloss,0);assert.equal(glassSettings('?glassGloss=99').gloss,3);assert.equal(glassSettings('?glassGloss=bad').gloss,1.9);
});
test('camera mapping 1:1, crop, mirrored, CSS cover and contain; invalid layout fails closed',()=>{
 const c={left:0,top:0,width:400,height:600},v={left:-200,top:0,width:800,height:600};
 assert.deepEqual(cameraUV(c,c,400,600),[0,0,1,1]);
 assert.deepEqual(cameraUV(c,v,800,600),[.25,0,.5,1]);
 assert.deepEqual(cameraUV(c,v,800,600,'fill',true,true),[.25,0,.5,1]);
 assert.deepEqual(cameraUV(c,c,400,600,'fill',true,false),[1,0,-1,1]);
 assert.deepEqual(cameraUV(c,c,800,600,'cover'),[.25,0,.5,1]);
 assert.deepEqual(cameraUV(c,{...v,width:0},800,600),null);
});
test('physical playback falls back to alpha, editor retains original',()=>{
 const material={transmission:.96,opacity:1,ior:1.52,roughness:.055};
 assert(glassParameters(material,'physical',true).opacity<.3);
 assert.equal(glassParameters(material,'physical',false).opacity,1);
 assert.equal(glassParameters({opacity:.27},'ar',true).opacity,.27);
});
test('shader adds camera and reflection before output; retains native shader and mask hooks',()=>{
 const fragment='void main(){ vec3 outgoingLight;\n#include <opaque_fragment>\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}';
 const out=patchGlassFragment(fragment);
 assert(out.includes('artGlassVideoActive'));assert(out.includes('gl_FragCoord'));assert(out.includes('reflectedLight.indirectSpecular'));assert(out.includes('diffuseColor.a=artGlassPass>0.5?1.0:agFade'));assert(out.includes('refract(agIncident,agNormal'));assert(out.includes('cross(dFdx(vViewPosition),dFdy(vViewPosition))'));assert(out.includes('artGlassFacet'));
 assert(out.indexOf('outgoingLight=mix')<out.indexOf('#include <opaque_fragment>'));
 assert(out.includes('#include <tonemapping_fragment>'));assert(out.includes('#include <colorspace_fragment>'));
 assert.equal(patchGlassFragment('void main(){}'),'void main(){}');
});
test('integration: loaded GLB passes optics before apply/mixer, stop releases camera, animation remains native',()=>{
 const media=fs.readFileSync(new URL('../studio/media.js',import.meta.url),'utf8'),player=fs.readFileSync(new URL('../studio/player.js',import.meta.url),'utf8');
 assert(media.indexOf('this.glass?.enhance(data.scene)')>media.indexOf('this.loader.loadAsync'));
 assert(media.indexOf('this.glass?.enhance(data.scene)')<media.indexOf('new THREE.AnimationMixer(data.scene)'));
 assert(player.includes('media?.glass.releaseCamera()'));assert(player.includes('media.glass.updateSpaceCamera(mind.actualRenderer,mind.adapter)'));
 assert(player.indexOf('media.glass.updateCamera(mind.renderer')<player.indexOf('mind.renderer.render(mind.scene,mind.camera)'));
});
import vm from 'node:vm';
test('runtime camera lifecycle, animation/material isolation, shader hook chaining',()=>{
 class V {constructor(...v){this.fromArray(v);}fromArray(v){this.values=[...v];return this;}}
 class VideoTexture{constructor(video){this.video=video;}dispose(){this.disposed=true;}}
 const env={shared:true};
 const nodes=[];
 const document={body:{append(v){nodes.push(v);}},createElement(){return {readyState:4,videoWidth:800,videoHeight:600,style:{},setAttribute(){},play(){return Promise.resolve();},pause(){this.paused=true;},remove(){this.removed=true;}};}};
 const context={document,THREE:{Vector2:V,Vector4:V,VideoTexture,NoColorSpace:''},glassKind,glassSettings,glassParameters,cameraUV,patchGlassFragment,glassStrength,glassSurfaceDepth,patchRearVertex,rearPassSize,window:{ARARARTChromeFix:{glassEnvironment:()=>env}},getComputedStyle:()=>({objectFit:'cover'}),console};
 vm.createContext(context);
 const source=fs.readFileSync(new URL('../studio/glass-optics.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'').replace('export class GlassOptics','class GlassOptics');
 vm.runInContext(source+'\nglobalThis.Optics=GlassOptics;',context);
 const optics=new context.Optics({playback:true});
 const m={name:'AR GLASS / Glass',isMeshStandardMaterial:true,metalness:0,opacity:.27,roughness:.055,addEventListener(type,fn){this.dispose=fn;},onBeforeCompile(s){s.uniforms.prior={value:1};}};
 const plain={isMeshStandardMaterial:true,metalness:0,name:'ordinary'},mesh={isMesh:true,material:[m,plain],morphTargetInfluences:[.4,.2]};
 optics.enhance({traverse(fn){fn(mesh);}});
 assert.equal(m.envMap,env);assert.equal(m.depthWrite,false);assert.equal(plain.envMap,undefined);assert.deepEqual(mesh.morphTargetInfluences,[.4,.2]);
 const shader={uniforms:{},fragmentShader:'void main(){\n#include <opaque_fragment>\n}'};
 m.onBeforeCompile(shader);assert.equal(shader.uniforms.prior.value,1);assert(shader.fragmentShader.includes('artGlassCamera'));
 const rect={left:0,top:0,width:400,height:600},video={readyState:4,videoWidth:800,videoHeight:600,getBoundingClientRect:()=>rect};
 const renderer={domElement:{getBoundingClientRect:()=>rect},getDrawingBufferSize:v=>v.fromArray([800,1200])};
 optics.updateCamera(renderer,video);assert.equal(optics.status().camera,true);
 assert.equal(m.depthWrite,true);assert.equal(optics.status().surfaceMaterials,1);assert.equal(plain.depthWrite,undefined);
 optics.setSurface(false);assert.equal(m.depthWrite,false);optics.setSurface(true);assert.equal(m.depthWrite,true);
 m.opacity=.1;optics.updateCamera(renderer,video);assert.equal(m.depthWrite,false);
 m.opacity=.27;m.depthTest=false;optics.updateCamera(renderer,video);assert.equal(m.depthWrite,false);
 m.depthTest=true;optics.updateCamera(renderer,video);assert.equal(m.depthWrite,true);
 const texture=optics.texture;assert.deepEqual(optics.uniforms.artGlassUV.value.values,[.25,0,.5,1]);
 optics.updateCamera(renderer,video);assert.equal(optics.texture,texture);
 optics.releaseCamera();assert.equal(texture.disposed,true);assert.equal(optics.status().camera,false);assert.equal(m.depthWrite,false);
 optics.updateCamera(renderer,video);assert.notEqual(optics.texture,texture);assert.equal(optics.status().camera,true);
 optics.updateCamera(renderer,null);assert.equal(optics.status().camera,false);assert.equal(m.depthWrite,false);
 optics.setStrength('refraction',2.8);optics.setStrength('facet',2.5);
 assert.equal(optics.uniforms.artGlassRefraction.value,2.8);assert.equal(optics.uniforms.artGlassFacet.value,2.5);
 optics.setStrength('gloss',0);assert.equal(shader.uniforms.artGlassGloss.value,0);optics.setStrength('gloss',2.9);assert.equal(optics.status().gloss,2.9);assert.equal(shader.uniforms.artGlassGloss.value,2.9);assert.equal(optics.status().refraction,2.8);assert.equal(optics.status().facet,2.5);
 const engineVideo={readyState:4,videoWidth:800,videoHeight:600};
 optics.updateSpaceCamera(renderer,{video:engineVideo});assert.equal(optics.status().camera,true);assert.equal(optics.status().cameraMode,'space');assert.equal(optics.texture.video,engineVideo);assert.equal(m.depthWrite,true);optics.updateSpaceCamera(renderer,{});assert.equal(m.depthWrite,false);optics.updateSpaceCamera(renderer,{video:engineVideo});assert.equal(m.depthWrite,true);
 assert.deepEqual(optics.uniforms.artGlassUV.value.values,[.25,0,.5,1]);assert.equal(nodes.length,0);
 let stopped=0;const stream={getTracks:()=>[{stop(){stopped++;}}]};
 optics.updateSpaceCamera(renderer,{stream});assert.equal(nodes.length,1);assert.equal(optics.status().camera,true);assert.equal(optics.ownedVideo.srcObject,stream);
 const borrowed=optics.ownedVideo;optics.releaseCamera();assert.equal(borrowed.srcObject,null);assert.equal(borrowed.removed,true);assert.equal(stopped,0);
 optics.updateSpaceCamera(renderer,{stream});assert.equal(nodes.length,2);optics.updateSpaceCamera(renderer,{video:engineVideo,stream});assert.equal(optics.ownedVideo,null);
 assert.equal(optics.texture.video,engineVideo);optics.releaseCamera();assert.equal(stopped,0);
 m.dispose();assert.equal(optics.status().materials,0);
 const off=new context.Optics({playback:true,search:'?glass=off'});const untouched={name:'AR GLASS / Test',isMeshStandardMaterial:true,opacity:.5};off.enhance({traverse(fn){fn({isMesh:true,material:untouched});}});assert.equal(untouched.envMap,undefined);
});

test('glass controls and XR engine video bridge',()=>{
 const adapter=fs.readFileSync(new URL('../src/xr-adapter.js',import.meta.url),'utf8');
 const html=fs.readFileSync(new URL('../ar.html',import.meta.url),'utf8');
 assert(adapter.includes('onAttach: guard(({stream,video})'));
 assert(adapter.includes('this.video = video || this.video'));
 assert(html.includes('id="glass-refraction"'));assert(html.includes('id="glass-facet"'));assert(html.includes('PLAYER 0.17.6'));
 assert.equal(glassStrength('facet',9,1),3);assert.equal(glassStrength('refraction',-1,1),0);assert.equal(glassStrength('facet','bad',1.7),1.7);
});

test('facet gloss is independent and composited after refraction; panels follow morphed geometry and world rotation',()=>{
 const shader=patchGlassFragment('void main(){\n#include <opaque_fragment>\n}');
 assert(shader.includes('reflect(-agView,agFace)'));
 assert(shader.includes('reflect(-agView,agNormal)'));
 assert(shader.includes('*viewMatrix'));
 assert(shader.includes('agBend*0.17*artGlassRefraction+agDetail*artGlassFacet'));
 assert(shader.indexOf('if(artGlassGloss>0.0)')>shader.indexOf('diffuseColor.a=artGlassPass>0.5?1.0:agFade*mix'));
 assert(shader.indexOf('agGlossMask=')<shader.indexOf('#include <opaque_fragment>'));
 assert.equal(glassStrength('gloss',999,1.9),3);
 const html=fs.readFileSync(new URL('../ar.html',import.meta.url),'utf8');
 const player=fs.readFileSync(new URL('../studio/player.js',import.meta.url),'utf8');
 assert(html.includes('id="glass-gloss" min="0" max="300" step="10" value="190"'));
 assert(player.includes("['gloss','glass-gloss']"));
});

test('camera surface depth preserves near wall, not rear wall; legacy/fade/overlay unchanged',()=>{
 const eligible={camera:true,enabled:true,opacity:.27,baseOpacity:.27,depthTest:true};
 assert.equal(glassSurfaceDepth(eligible),true);
 for(const variant of [{camera:false},{enabled:false},{opacity:.15},{opacity:0},{depthTest:false}])assert.equal(glassSurfaceDepth({...eligible,...variant}),false);
 assert.equal(glassSettings('?glassSurface=legacy').surface,false);
 // Simulate depth test/write for front-facing polygons submitted in GLB index order.
 // Near outer surface is submitted before the far inner surface; no write lets the latter cover the former.
 function render(write){let depth=1,result=null;for(const hit of [{z:.2,name:'outer groove'},{z:.8,name:'inner smooth'}]){if(hit.z>depth)continue;result=hit.name;if(write)depth=hit.z;}return result;}
 assert.equal(render(glassSurfaceDepth(eligible)),'outer groove');
 assert.equal(render(glassSurfaceDepth({...eligible,enabled:false})),'inner smooth');
 const html=fs.readFileSync(new URL('../ar.html',import.meta.url),'utf8');
 assert(html.includes('id="glass-surface" checked'));assert(html.includes('id="glass-surface-status"'));
});

test('color transmission retains neutral glass and increases selective absorption without changing alpha',()=>{
 assert.deepEqual(glassTransmission([1,1,1],3),[1,1,1]);
 assert.deepEqual(glassTransmission([.02,.23,.85],0),[1,1,1]);
 const normal=glassTransmission([.02,.23,.85],1),strong=glassTransmission([.02,.23,.85],2);
 assert(normal[0]<normal[1]&&normal[1]<normal[2]);assert(strong.every((x,i)=>x<normal[i]));assert(normal.every(Number.isFinite));
 assert.equal(glassSettings('?glassColor=999').color,3);assert.equal(glassSettings('?glassRear=off').rear,false);
 assert.equal(glassStrength('rearStrength',3,.75),1);
 const shader=patchGlassFragment('void main(){\n#include <opaque_fragment>\n}');
 assert(shader.includes('agTransmission(diffuseColor.rgb,artGlassColor)'));assert(shader.includes('artGlassRearEligible>0.5'));
 assert(shader.includes('artGlassRearStrength*smoothstep'));assert(shader.includes('artGlassPass>0.5?1.0:agFade'));
});
test('rear pass reverses only projected depth; far back wall wins standard depth test',()=>{
 const vertex=patchRearVertex('void main(){\n#include <project_vertex>\n}');
 assert(vertex.includes('if(artGlassPass>0.5)gl_Position.z=-gl_Position.z'));
 const backFaces=[{z:-.5,name:'inner near'},{z:.7,name:'outer far'},{z:.4,name:'rim'}];
 assert.equal(backFaces.sort((a,b)=>-a.z+b.z)[0].name,'outer far');
 assert.deepEqual(rearPassSize(1200,1600),[720,960]);assert.deepEqual(rearPassSize(400,600),[300,450]);
 const source=fs.readFileSync(new URL('../studio/glass-optics.js',import.meta.url),'utf8');
 assert(source.includes('rear.side=THREE.BackSide'));assert(source.includes('proxy.morphTargetInfluences=obj.morphTargetInfluences'));
 assert(source.includes('u.artGlassRear.value=null;u.artGlassPass.value=1'));assert(source.includes('renderer.setRenderTarget(saved.target,saved.face,saved.level)'));
 const player=fs.readFileSync(new URL('../studio/player.js',import.meta.url),'utf8');
 assert(player.indexOf('media.glass.prepareRear(')<player.indexOf('mind.renderer.render(mind.scene,mind.camera)'));
});

test('rear pass proxy uses live animation and restores engine state even on failed render',()=>{
 class V {constructor(x,y){this.x=x;this.y=y;}set(x,y){this.x=x;this.y=y;return this;}}
 class Scene {constructor(){this.children=[];}clear(){this.children=[];}add(x){this.children.push(x);}}
 class Mesh {constructor(g,m){this.geometry=g;this.material=m;this.matrix={copy:v=>this.world=v};this.layers={mask:0};}}
 class Target {constructor(w,h){this.width=w;this.height=h;this.texture={};}dispose(){this.disposed=true;}}
 class Color {clone(){return this;}}
 const THREE={Vector2:V,Vector4:V,Scene,Mesh,WebGLRenderTarget:Target,Color,BackSide:1,LessEqualDepth:3,NoBlending:0};
 const context={THREE,glassSettings,glassStrength,rearPassSize,console:{warn(){}}};
 vm.createContext(context);
 vm.runInContext(fs.readFileSync(new URL('../studio/glass-optics.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'').replace('export class GlassOptics','class GlassOptics')+'\nglobalThis.Optics=GlassOptics;',context);
 const optics=new context.Optics({playback:true}),u=optics.uniforms;
 u.artGlassVideoActive.value=1;u.artGlassResolution.value.set(800,1200);
 const mat={depthWrite:true,opacity:.3,color:{},clone(){return {color:{copy(){}},dispose(){this.disposed=true;}};}};
 optics.cameraMaterials.set(mat,.3);
 const obj={isMesh:true,material:mat,geometry:{},matrixWorld:{pose:1},layers:{mask:1},morphTargetInfluences:[.4,.6]};
 const root={updateWorldMatrix(){},traverseVisible(fn){fn(obj);fn({isMesh:true,material:{},geometry:{}});}};
 const cam={updateWorldMatrix(){}},original={name:'original'},clear=new Color();
 const r={isWebGLRenderer:true,capabilities:{},xr:{enabled:true},autoClear:true,target:original,alpha:.6,clearColor:clear,
  getRenderTarget(){return this.target;},getClearColor(){return this.clearColor;},getClearAlpha(){return this.alpha;},setRenderTarget(x){this.target=x;},setClearColor(c,a){this.clearColor=c;this.alpha=a;},clear(){},
  render(scene){assert.equal(u.artGlassPass.value,1);assert.equal(u.artGlassRear.value,null);assert.equal(scene.children.length,1);assert.equal(scene.children[0].morphTargetInfluences,obj.morphTargetInfluences);assert.equal(scene.children[0].world,obj.matrixWorld);assert.equal(scene.children[0].material.side,1);}
 };
 optics.prepareRear(r,root,cam);
 assert.equal(u.artGlassRearActive.value,1);assert.equal(u.artGlassPass.value,0);assert.equal(r.target,original);assert.equal(r.alpha,.6);assert.equal(r.autoClear,true);assert.equal(r.xr.enabled,true);
 obj.morphTargetInfluences[0]=.9;optics.prepareRear(r,root,cam);assert.equal(optics.rearScene.children[0].morphTargetInfluences[0],.9);
 optics.setRear(false);optics.prepareRear(r,root,cam);assert.equal(u.artGlassRearActive.value,0);
 optics.setRear(true);r.render=()=>{throw Error('GPU fail');};optics.prepareRear(r,root,cam);
 assert.equal(optics.rearFailed,true);assert.equal(r.target,original);assert.equal(u.artGlassPass.value,0);assert.equal(u.artGlassRearActive.value,0);
 const target=optics.rearTarget;optics.releaseRear();assert.equal(target.disposed,true);assert.equal(optics.rearTarget,null);
});
