import * as THREE from 'three';
import {glassKind,glassSettings,glassParameters,cameraUV,patchGlassFragment,glassStrength,glassSurfaceDepth,patchRearVertex,rearPassSize} from './glass-policy.js';

// Per MediaScene, so video and uniforms are not shared across unrelated viewers.
export class GlassOptics{
 constructor({playback=false,search=''}={}){
  this.playback=playback;this.settings=glassSettings(search);this.materials=new Set();this.cameraMaterials=new Map();this.rearEligibility=new Map();this.video=null;this.texture=null;this.error=null;this.ownedVideo=null;this.ownedStream=null;this.cameraMode='none';this.rearTarget=null;this.rearScene=null;this.rearMaterials=new Map();this.rearProxies=new Map();this.rearFailed=false;
  this.uniforms={artGlassCamera:{value:null},artGlassResolution:{value:new THREE.Vector2(1,1)},artGlassUV:{value:new THREE.Vector4(0,0,1,1)},artGlassVideoActive:{value:0},artGlassRefraction:{value:this.settings.refraction},artGlassFacet:{value:this.settings.facet},artGlassReflection:{value:this.settings.reflection},artGlassGloss:{value:this.settings.gloss},artGlassColor:{value:this.settings.color},artGlassPass:{value:0},artGlassRear:{value:null},artGlassRearActive:{value:0},artGlassRearStrength:{value:this.settings.rearStrength},artGlassRearResolution:{value:new THREE.Vector2(1,1)}};
 }
 enhance(root){
  if(!this.settings.enabled)return;
  root.traverse(obj=>{
   if(!obj.isMesh)return;
   for(const material of [].concat(obj.material||[])){
    const kind=glassKind(material);
    if(!kind||this.materials.has(material))continue;
    try{
     const params=glassParameters(material,kind,this.playback);
     material.envMap=window.ARARARTChromeFix.glassEnvironment();material.envMapIntensity=this.settings.reflection;
     this.materials.add(material);material.addEventListener('dispose',()=>{this.materials.delete(material);this.cameraMaterials.delete(material);this.rearEligibility.delete(material);this.rearMaterials.get(material)?.dispose();this.rearMaterials.delete(material);for(const [obj,proxy] of this.rearProxies){if([].concat(obj.material||[]).includes(material)){proxy.removeFromParent();this.rearProxies.delete(obj);}}});
     // For editor physical GLB: keep native transmission. AR playback uses the camera path.
     if(kind==='physical'&&!this.playback){material.needsUpdate=true;continue;}
     if(kind==='physical'&&this.playback){material.transmission=0;material.opacity=params.opacity;}
     material.transparent=true;material.depthWrite=false;
     this.cameraMaterials.set(material,params.opacity);const eligibility={value:0};this.rearEligibility.set(material,eligibility);
     const prior=material.onBeforeCompile,cache=material.customProgramCacheKey?.bind(material);
     material.onBeforeCompile=(shader,renderer)=>{
      prior?.call(material,shader,renderer);
      Object.assign(shader.uniforms,this.uniforms,{artGlassBaseAlpha:{value:params.opacity},artGlassIOR:{value:params.ior},artGlassRearEligible:eligibility});
      shader.fragmentShader=patchGlassFragment(shader.fragmentShader);
      if(shader.vertexShader)shader.vertexShader=patchRearVertex(shader.vertexShader);
     };
     material.customProgramCacheKey=()=>String(cache?.()||'')+'|ararart-glass-0176';
     material.needsUpdate=true;
    }catch(e){this.error=String(e);console.warn('[ARARART Glass] enhancement skipped',e);}
   }
  });
 }
 updateCamera(renderer,video,{mirrored=false,space=false}={}){
  this.uniforms.artGlassVideoActive.value=0;this.uniforms.artGlassRearActive.value=0;
  if(!this.playback||!this.settings.enabled||!this.materials.size||!video||video.readyState<2||!video.videoWidth||!video.videoHeight){this.syncSurfaceDepth();return;}
  try{
   const canvas=renderer.domElement,c=canvas.getBoundingClientRect(),v=space?c:video.getBoundingClientRect();
   const fit=space?'cover':getComputedStyle(video).objectFit;
   const uv=cameraUV(c,v,video.videoWidth,video.videoHeight,fit,mirrored,mirrored);
   if(!uv){this.syncSurfaceDepth();return;}
   if(this.video!==video||!this.texture){
    this.releaseTexture();
    const texture=new THREE.VideoTexture(video);
    // Sample raw camera RGB; convert to linear in the material fragment hook.
    texture.colorSpace=THREE.NoColorSpace;texture.generateMipmaps=false;
    this.texture=texture;this.video=video;this.uniforms.artGlassCamera.value=texture;
   }
   renderer.getDrawingBufferSize(this.uniforms.artGlassResolution.value);
   this.uniforms.artGlassUV.value.fromArray(uv);
   this.uniforms.artGlassVideoActive.value=1;this.cameraMode=space?'space':'video';this.syncSurfaceDepth();
  }catch(e){this.error=String(e);this.releaseCamera();}
 }
 // Use the engine-owned video when supplied by onAttach; otherwise borrow
 // its MediaStream, without opening another camera or stopping shared tracks.
 updateSpaceCamera(renderer,adapter){
  this.uniforms.artGlassVideoActive.value=0;this.uniforms.artGlassRearActive.value=0;
  if(!this.playback||!this.settings.enabled||!this.materials.size||!renderer?.getDrawingBufferSize){this.syncSurfaceDepth();return;}
  const engineVideo=adapter?.video;
  if(engineVideo?.readyState>=2&&engineVideo.videoWidth&&engineVideo.videoHeight){
   this.dropOwnedVideo();this.updateCamera(renderer,engineVideo,{space:true});return;
  }
  const stream=adapter?.stream;
  if(!stream){this.syncSurfaceDepth();return;}
  try{
   if(this.ownedStream!==stream){
    this.dropOwnedVideo();const video=document.createElement('video');
    video.muted=true;video.autoplay=true;video.playsInline=true;
    video.setAttribute('playsinline','');video.setAttribute('aria-hidden','true');
    video.style.cssText='position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.001;pointer-events:none;';
    document.body.append(video);video.srcObject=stream;this.ownedVideo=video;this.ownedStream=stream;
    Promise.resolve(video.play()).catch(e=>{if(this.ownedVideo===video)this.error=String(e);});
   }
   this.updateCamera(renderer,this.ownedVideo,{space:true});
  }catch(e){this.error=String(e);this.dropOwnedVideo();this.syncSurfaceDepth();}
 }
 syncSurfaceDepth(){
  const camera=this.uniforms.artGlassVideoActive.value===1;
  for(const [m,baseOpacity] of this.cameraMaterials){
   m.depthWrite=glassSurfaceDepth({camera,enabled:this.settings.surface,opacity:m.opacity,baseOpacity,depthTest:m.depthTest});this.rearEligibility.get(m).value=m.depthWrite?1:0;
  }
 }
 // Render an isolated scene of proxies, never mutate the engine-owned scene.
 // BackSide + reversed projected depth selects the rear external cut wall.
 // The source geometry and live morph weights are shared, not duplicated.
 prepareRear(renderer,root,camera){
  const u=this.uniforms;u.artGlassRearActive.value=0;
  if(!this.settings.rear||!this.settings.surface||!this.settings.rearStrength||!u.artGlassVideoActive.value||this.rearFailed||!renderer?.isWebGLRenderer||renderer.capabilities?.logarithmicDepthBuffer||!root||!camera)return;
  let saved=null;
  try{
   if(!this.rearScene)this.rearScene=new THREE.Scene();
   this.rearScene.clear();root.updateWorldMatrix(true,true);camera.updateWorldMatrix(true,false);
   root.traverseVisible(obj=>{
    if(!obj.isMesh||obj.isSkinnedMesh||obj.isInstancedMesh||!obj.geometry)return;
    const original=[].concat(obj.material||[]);
    if(!original.length||!original.every(m=>this.cameraMaterials.has(m)&&m.depthWrite&&m.visible!==false))return;
    const mats=original.map(m=>{
     let rear=this.rearMaterials.get(m);
     if(!rear){rear=m.clone();rear.onBeforeCompile=m.onBeforeCompile;rear.customProgramCacheKey=()=>m.customProgramCacheKey()+'|rear';
      rear.side=THREE.BackSide;rear.transparent=false;rear.depthWrite=true;rear.depthTest=true;rear.depthFunc=THREE.LessEqualDepth;rear.blending=THREE.NoBlending;rear.toneMapped=false;
      this.rearMaterials.set(m,rear);}
     rear.opacity=m.opacity;rear.clippingPlanes=m.clippingPlanes;rear.clipIntersection=m.clipIntersection;rear.color.copy(m.color);
     return rear;
    });
    let proxy=this.rearProxies.get(obj);
    if(!proxy){proxy=new THREE.Mesh(obj.geometry,mats[0]);proxy.matrixAutoUpdate=false;proxy.frustumCulled=false;this.rearProxies.set(obj,proxy);}
    proxy.material=Array.isArray(obj.material)?mats:mats[0];proxy.matrix.copy(obj.matrixWorld);proxy.matrixWorldNeedsUpdate=true;proxy.layers.mask=obj.layers.mask;
    if(obj.morphTargetInfluences){proxy.morphTargetInfluences=obj.morphTargetInfluences;proxy.morphTargetDictionary=obj.morphTargetDictionary;}
    this.rearScene.add(proxy);
   });
   if(!this.rearScene.children.length)return;
   const [w,h]=rearPassSize(u.artGlassResolution.value.x,u.artGlassResolution.value.y);
   if(!this.rearTarget){this.rearTarget=new THREE.WebGLRenderTarget(w,h,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,depthBuffer:true,stencilBuffer:false});this.rearTarget.texture.colorSpace=THREE.NoColorSpace;}
   else if(this.rearTarget.width!==w||this.rearTarget.height!==h)this.rearTarget.setSize(w,h);
   u.artGlassRearResolution.value.set(w,h);
   saved={target:renderer.getRenderTarget(),face:renderer.getActiveCubeFace?.()||0,level:renderer.getActiveMipmapLevel?.()||0,clear:renderer.getClearColor(new THREE.Color()).clone(),alpha:renderer.getClearAlpha(),auto:renderer.autoClear,xr:renderer.xr?.enabled};
   // Do not bind the texture being rendered to a sampler (WebGL feedback).
   u.artGlassRear.value=null;u.artGlassPass.value=1;
   if(renderer.xr)renderer.xr.enabled=false;
   renderer.autoClear=false;renderer.setRenderTarget(this.rearTarget);renderer.setClearColor(0,0);renderer.clear(true,true,false);
   renderer.render(this.rearScene,camera);
   u.artGlassRear.value=this.rearTarget.texture;u.artGlassRearActive.value=1;
  }catch(e){this.error=String(e);this.rearFailed=true;u.artGlassRearActive.value=0;console.warn('[ARARART Glass] rear pass disabled',e);}
  finally{
   u.artGlassPass.value=0;
   if(saved){renderer.setRenderTarget(saved.target,saved.face,saved.level);renderer.setClearColor(saved.clear,saved.alpha);renderer.autoClear=saved.auto;if(renderer.xr)renderer.xr.enabled=saved.xr;}
  }
 }
 releaseRear(){
  this.uniforms.artGlassRearActive.value=0;this.uniforms.artGlassRear.value=null;this.rearTarget?.dispose();this.rearTarget=null;
  this.rearScene?.clear();this.rearProxies.clear();for(const m of this.rearMaterials.values())m.dispose();this.rearMaterials.clear();this.rearFailed=false;
 }
 setRear(enabled){this.settings.rear=!!enabled;this.uniforms.artGlassRearActive.value=0;}
 setSurface(enabled){this.settings.surface=!!enabled;this.uniforms.artGlassRearActive.value=0;this.syncSurfaceDepth();}
 setStrength(name,value){
  if(name!=='refraction'&&name!=='facet'&&name!=='gloss'&&name!=='color'&&name!=='rearStrength')return;
  const next=glassStrength(name,value,this.settings[name]);this.settings[name]=next;
  this.uniforms[name==='refraction'?'artGlassRefraction':name==='facet'?'artGlassFacet':name==='color'?'artGlassColor':name==='rearStrength'?'artGlassRearStrength':'artGlassGloss'].value=next;
 }
 dropOwnedVideo(){
  const video=this.ownedVideo;if(!video)return;
  if(this.video===video)this.releaseTexture();
  video.pause();video.srcObject=null;video.remove();this.ownedVideo=null;this.ownedStream=null;
 }
 releaseTexture(){this.uniforms.artGlassRearActive.value=0;this.uniforms.artGlassVideoActive.value=0;this.uniforms.artGlassCamera.value=null;this.texture?.dispose();this.texture=null;this.video=null;this.cameraMode='none';this.syncSurfaceDepth();}
 releaseCamera(){this.releaseTexture();this.dropOwnedVideo();this.releaseRear();}
 status(){return {enabled:this.settings.enabled,materials:this.materials.size,camera:this.uniforms.artGlassVideoActive.value===1,cameraMode:this.uniforms.artGlassVideoActive.value===1?this.cameraMode:'none',refraction:this.settings.refraction,facet:this.settings.facet,reflection:this.settings.reflection,gloss:this.settings.gloss,color:this.settings.color,rear:this.settings.rear,rearStrength:this.settings.rearStrength,rearActive:this.uniforms.artGlassRearActive.value===1,rearFailed:this.rearFailed,surface:this.settings.surface,surfaceMaterials:[...this.cameraMaterials.keys()].filter(m=>m.depthWrite).length,error:this.error};}
}
